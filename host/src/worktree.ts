import { realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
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
    if (!key.startsWith('filter.') || dot <= 0) continue;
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
 * `git hash-object --no-filters -- <paths…>` (batches of 500), one sha per path, in order. Never `-w`, so nothing
 * is written to the object store. Large files are still hashed (git streams them); callers skip line counting.
 */
export async function hashOnDisk(gitPath: string, worktree: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const tools = await workingTreeArgs(gitPath, worktree);
  const shas: string[] = [];
  for (let i = 0; i < paths.length; i += HASH_BATCH) {
    const batch = paths.slice(i, i + HASH_BATCH);
    const { stdout } = await runGit({
      gitPath,
      cwd: worktree,
      args: [...tools, 'hash-object', '--no-filters', '--', ...batch],
    });
    const out = stdout.toString('utf8').split('\n').filter((l) => l !== '');
    if (out.length !== batch.length) {
      throw new HostError('GIT_FAILED', `git hash-object: expected ${batch.length} ids, got ${out.length}`);
    }
    shas.push(...out);
  }
  return shas;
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
