import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync, realpathSync, type Stats } from 'node:fs';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { HostError, runGit } from './git';
import { parseWorktreeList } from './parse';

const HASH_BATCH = 500;

/**
 * `-c` args that keep repo-configured tools off for a git call that reads the working tree:
 * `-c core.fsmonitor=false`, plus every filter driver from `git config --get-regexp '^filter\.'` neutralised with
 * `-c filter.<name>.clean= -c filter.<name>.smudge= -c filter.<name>.process= -c filter.<name>.required=false`.
 * `<name>` is the key minus the `filter.` prefix and the last `.segment` (names may contain dots).
 * Run with `cwd` = the worktree the call will read, so per-worktree config is included.
 */
export async function noRepoToolsArgs(gitPath: string, cwd: string): Promise<string[]> {
  const { stdout } = await runGit({
    gitPath,
    cwd,
    args: ['config', '-z', '--name-only', '--get-regexp', '^filter\\.'],
    okExitCodes: [1], // no filter keys configured
  });
  const names = new Set<string>();
  for (const key of stdout.toString('utf8').split('\0')) {
    const rest = key.slice('filter.'.length);
    const dot = rest.lastIndexOf('.');
    // dot === 0 is `[filter ""]` (empty name, selected by `filter=`): it must be neutralised too.
    if (!key.startsWith('filter.') || dot < 0) continue;
    const name = rest.slice(0, dot);
    // `-c` splits at the first '=', so a name containing one can't be overridden: refuse rather than run it.
    if (name.includes('=')) throw new HostError('GIT_FAILED', `cannot neutralise filter driver "${name}"`);
    names.add(name);
  }
  const args = ['-c', 'core.fsmonitor=false'];
  for (const name of names) {
    args.push(
      '-c', `filter.${name}.clean=`,
      '-c', `filter.${name}.smudge=`,
      '-c', `filter.${name}.process=`,
      '-c', `filter.${name}.required=false`,
    );
  }
  return args;
}

/**
 * Real path of the worktree, if `worktreePath` (by realpath) is in `git worktree list` for the repo at `repoPath`
 * and its HEAD equals `compareSha`; else throws HostError('BAD_PARAMS').
 */
export async function resolveWorktree(
  gitPath: string,
  repoPath: string,
  worktreePath: string,
  compareSha: string,
): Promise<string> {
  const bad = (why: string) => new HostError('BAD_PARAMS', `worktreePath ${why}: ${worktreePath}`);
  if (!isAbsolute(worktreePath)) throw bad('is not absolute');
  let target: string;
  try {
    target = realpathSync(worktreePath);
  } catch {
    throw bad('does not exist');
  }
  const { stdout } = await runGit({ gitPath, cwd: repoPath, args: ['worktree', 'list', '--porcelain'] });
  for (const entry of parseWorktreeList(stdout.toString('utf8'))) {
    if (entry.bare || entry.prunable) continue;
    let real: string;
    try {
      real = realpathSync(entry.path);
    } catch {
      continue;
    }
    if (real !== target) continue;
    if (entry.head !== compareSha) throw bad('does not have the compare ref checked out');
    return real;
  }
  throw bad('is not a worktree of this repo');
}

/**
 * `git diff` against the working tree refreshes the index's stat info even with GIT_OPTIONAL_LOCKS=0 /
 * `--no-optional-locks` (seen on git 2.54); this config stops it. Side effect: stat-only-dirty files then appear in
 * `--raw` output with an all-zero new blob and no `--numstat` line, so callers must drop entries whose on-disk hash
 * equals the stored blob.
 */
export const NO_INDEX_REFRESH_ARGS: readonly string[] = ['-c', 'diff.autoRefreshIndex=false'];

/** Prefix for every git call that reads a working tree: noRepoToolsArgs + NO_INDEX_REFRESH_ARGS. */
export async function workingTreeArgs(gitPath: string, cwd: string): Promise<string[]> {
  return [...(await noRepoToolsArgs(gitPath, cwd)), ...NO_INDEX_REFRESH_ARGS];
}

/** Number of entries in `git status --porcelain=v1 -z --untracked-files=all`, run with workingTreeArgs. */
export async function countChanges(gitPath: string, worktree: string): Promise<number> {
  const tools = await workingTreeArgs(gitPath, worktree);
  const { stdout } = await runGit({
    gitPath,
    cwd: worktree,
    args: [...tools, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all'],
  });
  const tokens = stdout.toString('utf8').split('\0');
  let count = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '') continue;
    count++;
    // Renames/copies are "XY new\0old\0": the old path is part of the same entry.
    if (/^[RC]|^.[RC]/.test(t)) i++;
  }
  return count;
}

/**
 * On-disk blob id per path, in order, as git would store it. Never writes to the object store.
 * - Symlinks are never followed: they hash as git stores them, a blob of the link text (`readlink`), computed here
 *   with the repo's object format (`git hash-object` would hash the target's bytes, possibly outside the worktree).
 * - Other paths must resolve inside the worktree (else HostError('BAD_PARAMS')) and use
 *   `git hash-object --no-filters -- <paths…>` in batches of 500. Never `-w`.
 * Large files are still hashed (git streams them); callers skip line counting.
 */
export async function hashOnDisk(gitPath: string, worktree: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const shas: string[] = new Array(paths.length);
  const fileIdx: number[] = [];
  const linkIdx: number[] = [];
  paths.forEach((p, i) => {
    const st = pathInWorktree(worktree, p);
    if (st === null) throw new HostError('BAD_PARAMS', `path is not a file inside the worktree: ${p}`);
    (st.isSymbolicLink() ? linkIdx : fileIdx).push(i);
  });

  if (linkIdx.length > 0) {
    const algo = await objectFormat(gitPath, worktree);
    for (const i of linkIdx) {
      const target = readlinkSync(join(worktree, paths[i]), { encoding: 'buffer' });
      shas[i] = createHash(algo).update(`blob ${target.length}\0`).update(target).digest('hex');
    }
  }

  if (fileIdx.length > 0) {
    const tools = await workingTreeArgs(gitPath, worktree);
    for (let b = 0; b < fileIdx.length; b += HASH_BATCH) {
      const batch = fileIdx.slice(b, b + HASH_BATCH);
      const { stdout } = await runGit({
        gitPath,
        cwd: worktree,
        args: [...tools, 'hash-object', '--no-filters', '--', ...batch.map((i) => paths[i])],
      });
      const out = stdout.toString('utf8').split('\n').filter((l) => l !== '');
      if (out.length !== batch.length) {
        throw new HostError('GIT_FAILED', `git hash-object: expected ${batch.length} ids, got ${out.length}`);
      }
      batch.forEach((i, k) => (shas[i] = out[k]));
    }
  }
  return shas;
}

/**
 * Containment for a worktree-relative path as git sees it, where a symlink is a file (its link text) and is never
 * followed: throws HostError('BAD_PARAMS') unless `rel` is relative, has no empty, `.`, `..` or `.git` (any case: the
 * repo's own files are never part of a working copy) segment, and its parent folder
 * resolves (realpath) inside the worktree. The leaf itself is only lstat'ed, so a symlink pointing outside or
 * nowhere passes. A missing path (a deleted file, a rename's old side) passes when its nearest existing ancestor is
 * inside. Returns the leaf's lstat, or null when it is missing.
 */
export function pathInWorktree(worktree: string, rel: string): Stats | null {
  const bad = () => new HostError('BAD_PARAMS', `path is not inside the worktree: ${rel}`);
  // git resolves an absolute path itself, not under the worktree. Empty and `.` segments (`a//b`, `./a`, a trailing
  // `/`, `.` alone) are refused too: git never lists them, and `dir/` would make lstat follow a link to a folder.
  if (isAbsolute(rel) || rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..' || seg.toLowerCase() === '.git')) {
    throw bad();
  }
  let st: Stats | null = null;
  try {
    st = lstatSync(join(worktree, rel));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new HostError('GIT_FAILED', `cannot stat ${rel}: ${(e as Error).message}`);
  }
  let parent = dirname(rel);
  while (parent !== '.' && !existsNoFollow(join(worktree, parent))) parent = dirname(parent);
  if (!insideWorktree(worktree, parent)) throw bad();
  return st;
}

function existsNoFollow(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** True when `rel` exists under `worktree` as a file or symlink (lstat: links are not followed). */
function presentOnDisk(worktree: string, rel: string): boolean {
  try {
    const st = lstatSync(join(worktree, rel));
    return st.isFile() || st.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * hashOnDisk for paths that may vanish while the call runs (a worktree being edited): a path that is missing, or no
 * longer a file or symlink, gives null instead of failing the call. If hashing fails and a path has vanished since it
 * was checked, it retries once without it. Other failures, such as a path escaping the worktree, still throw.
 */
export async function hashOnDiskIfPresent(gitPath: string, worktree: string, paths: string[]): Promise<Array<string | null>> {
  for (let attempt = 0; ; attempt++) {
    const present = paths.filter((p) => presentOnDisk(worktree, p));
    try {
      const shas = await hashOnDisk(gitPath, worktree, present);
      const byPath = new Map(present.map((p, i) => [p, shas[i]]));
      return paths.map((p) => byPath.get(p) ?? null);
    } catch (e) {
      const vanished = present.some((p) => !presentOnDisk(worktree, p));
      if (attempt === 0 && vanished) continue;
      if (e instanceof HostError) throw e;
      throw new HostError('GIT_FAILED', `cannot hash worktree files: ${(e as Error).message}`);
    }
  }
}

/** The repo's object hash (`sha1` or `sha256`), as a node:crypto algorithm name. */
export async function objectFormat(gitPath: string, cwd: string): Promise<'sha1' | 'sha256'> {
  const { stdout } = await runGit({ gitPath, cwd, args: ['rev-parse', '--show-object-format'] });
  const format = stdout.toString('utf8').trim();
  if (format !== 'sha1' && format !== 'sha256') throw new HostError('GIT_FAILED', `unknown object format: ${format}`);
  return format;
}

/** True when realpath(join(worktree, rel)) stays inside realpath(worktree). False if either can't be resolved. */
export function insideWorktree(worktree: string, rel: string): boolean {
  try {
    const root = realpathSync(worktree);
    const real = realpathSync(join(worktree, rel));
    return real === root || real.startsWith(root.endsWith(sep) ? root : root + sep);
  } catch {
    return false;
  }
}
