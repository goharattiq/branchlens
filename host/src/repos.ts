import { existsSync, readdirSync, realpathSync, type Dirent } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Repo } from '../../shared/types';
import { expandHome, isInsideRoots, resolveRoot, type HostConfig } from './config';
import { HostError, runGit } from './git';

const MAX_DEPTH = 4;
const SKIP_DIRS = new Set(['node_modules', '.venv', 'venv', 'dist', 'build', '.cache', '.git']);

interface Found {
  dir: string; // realpath of the working directory
  root: string; // realpath of the root it was found under
}

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * Remote URLs (`remote.<name>.url`) for one repo, in git's order. `--get-regexp` exits non-zero when a
 * repo has no remote at all, which is ordinary, so a failure here yields no remotes rather than
 * hiding the repo.
 */
async function readRemotes(gitPath: string, cwd: string): Promise<string[]> {
  try {
    const out = await runGit({ gitPath, cwd, args: ['config', '--get-regexp', '^remote\\..*\\.url$'] });
    return out.stdout
      .toString('utf8')
      .split('\n')
      .map((line) => line.slice(line.indexOf(' ') + 1).trim())
      .filter((url, i, all) => url !== '' && all.indexOf(url) === i);
  } catch {
    return [];
  }
}

function readDirents(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // unreadable directory: skip it
  }
}

/**
 * Collects working dirs whose `.git` is a directory. A `.git` file marks a linked worktree or submodule
 * checkout: not a repo of its own, and (like a repo) never descended into.
 */
function walk(dir: string, root: string, depth: number, out: Found[]): void {
  const entries = readDirents(dir);
  const dotGit = entries.find((e) => e.name === '.git');
  if (dotGit) {
    if (dotGit.isDirectory()) out.push({ dir, root });
    return;
  }
  if (depth >= MAX_DEPTH) return;
  for (const e of entries) {
    if (e.isDirectory() && !SKIP_DIRS.has(e.name)) walk(join(dir, e.name), root, depth + 1, out);
  }
}

/** Finds repos beneath each configured root. Worktrees are folded into their repo; submodules are not listed. */
export async function discoverRepos(cfg: HostConfig): Promise<Repo[]> {
  const found: Found[] = [];
  const seenDirs = new Set<string>();
  for (const configured of cfg.roots) {
    const root = resolveRoot(configured);
    if (root === null) continue;
    const here: Found[] = [];
    walk(root, root, 0, here);
    for (const f of here) {
      if (!seenDirs.has(f.dir)) {
        seenDirs.add(f.dir);
        found.push(f);
      }
    }
  }

  const described = await Promise.all(
    found.map(async ({ dir, root }): Promise<Repo | null> => {
      try {
        const common = await runGit({
          gitPath: cfg.gitPath,
          cwd: dir,
          args: ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        });
        const id = realpathSync(common.stdout.toString('utf8').trim());
        const wt = await runGit({ gitPath: cfg.gitPath, cwd: dir, args: ['worktree', 'list', '--porcelain'] });
        const worktrees = wt.stdout
          .toString('utf8')
          .split('\n')
          .filter((l) => l.startsWith('worktree '))
          .map((l) => l.slice('worktree '.length))
          .map((p) => tryRealpath(p) ?? p)
          .filter((p) => p !== dir);
        const remotes = await readRemotes(cfg.gitPath, dir);
        const rel = relative(root, dir);
        const displayName = (rel === '' ? basename(root) : rel).split(sep).join('/');
        return { id, path: dir, root, displayName, worktrees, remotes };
      } catch {
        return null; // one unreadable repo (e.g. git refuses it) must not hide the others
      }
    }),
  );

  const seenIds = new Set<string>();
  const repos: Repo[] = [];
  for (const r of described) {
    if (r && !seenIds.has(r.id)) {
      seenIds.add(r.id);
      repos.push(r);
    }
  }
  return repos.sort((x, y) => (x.displayName < y.displayName ? -1 : x.displayName > y.displayName ? 1 : 0));
}

/** Validates a repo id (the realpath of its git common dir) and returns it with its working directory. */
export async function resolveRepo(cfg: HostConfig, repoId: string): Promise<{ id: string; path: string }> {
  const real = isAbsolute(repoId) ? tryRealpath(repoId) : null;
  if (real === null) throw new HostError('REPO_NOT_FOUND', `Repository not found: ${repoId}`);
  if (!isInsideRoots(real, cfg.roots.map(expandHome))) {
    throw new HostError('NOT_IN_ROOTS', `Repository is outside the configured roots: ${repoId}`);
  }
  if (basename(real) !== '.git' || !existsSync(join(real, 'HEAD'))) {
    throw new HostError('REPO_NOT_FOUND', `Not a git directory: ${repoId}`);
  }
  return { id: real, path: dirname(real) };
}
