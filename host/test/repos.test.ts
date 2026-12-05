import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { discoverRepos, resolveRepo } from '../src/repos';
import { HostError } from '../src/git';
import { fixtureEnv, GIT_TIMEOUT_MS } from './fixture';

let top: string; // realpath'd temp dir holding root + outside
let root: string;
let outside: string;
let wt1: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd, encoding: 'utf8', env: fixtureEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test User');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'f.txt'), 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
}

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-repos-')));
  root = join(top, 'root');
  outside = join(top, 'outside');
  initRepo(join(root, 'a'));
  initRepo(join(root, 'group', 'b'));
  initRepo(join(root, 'deep', '1', '2', '3', '4', 'c'));
  initRepo(join(root, 'x', 'node_modules', 'd'));
  initRepo(outside);

  wt1 = join(root, 'a', '.claude', 'worktrees', 'wt1');
  git(join(root, 'a'), 'worktree', 'add', '-q', '-b', 'wt-branch', wt1);

  // submodule inside group/b (needs a source repo; file transport is blocked by default)
  const subSrc = join(top, 'subsrc');
  initRepo(subSrc);
  git(join(root, 'group', 'b'), '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'sub');
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

describe('discoverRepos', () => {
  it('finds exactly the repos within depth 4, skipping node_modules, worktrees and submodules', async () => {
    const repos = await discoverRepos({ roots: [root], gitPath: 'git' });
    expect(repos.map((r) => r.displayName)).toEqual(['a', 'group/b']);
    const [a, b] = repos;
    expect(a.path).toBe(join(root, 'a'));
    expect(b.path).toBe(join(root, 'group', 'b'));
    expect(a.root).toBe(root);
    expect(b.root).toBe(root);
  });

  it('uses the realpath of the git common dir as id and folds worktrees into their repo', async () => {
    const [a, b] = await discoverRepos({ roots: [root], gitPath: 'git' });
    expect(a.id).toBe(realpathSync(join(root, 'a', '.git')));
    expect(a.worktrees).toEqual([realpathSync(wt1)]);
    expect(b.worktrees).toEqual([]);
  });

  it('does not walk into a linked worktree that sits beside its repo (a .git file marks a leaf)', async () => {
    const root2 = join(top, 'root2');
    initRepo(join(root2, 'app'));
    const sibling = join(root2, 'app-wt');
    git(join(root2, 'app'), 'worktree', 'add', '-q', '-b', 'wt-sibling', sibling);
    // Anything below the worktree (here a nested checkout, as a repo's own folder would hold) is not scanned.
    initRepo(join(sibling, 'vendor', 'lib'));
    const repos = await discoverRepos({ roots: [root2], gitPath: 'git' });
    expect(repos.map((r) => r.displayName)).toEqual(['app']);
    expect(repos[0].worktrees).toEqual([realpathSync(sibling)]);
  });

  it('lists each repo\'s remote URLs, and none for a repo without remotes', async () => {
    const root3 = join(top, 'root3');
    initRepo(join(root3, 'with'));
    initRepo(join(root3, 'without'));
    git(join(root3, 'with'), 'remote', 'add', 'origin', 'git@github.com:acme/with.git');
    git(join(root3, 'with'), 'remote', 'add', 'upstream', 'https://github.com/up/with');
    const repos = await discoverRepos({ roots: [root3], gitPath: 'git' });
    expect(repos.map((r) => [r.displayName, r.remotes])).toEqual([
      ['with', ['git@github.com:acme/with.git', 'https://github.com/up/with']],
      ['without', []],
    ]);
  });

  it('skips roots that do not exist', async () => {
    const repos = await discoverRepos({ roots: [join(top, 'gone'), root], gitPath: 'git' });
    expect(repos.map((r) => r.displayName)).toEqual(['a', 'group/b']);
    expect(await discoverRepos({ roots: [join(top, 'gone')], gitPath: 'git' })).toEqual([]);
    expect(await discoverRepos({ roots: [], gitPath: 'git' })).toEqual([]);
  });

  it('fails closed on empty or relative roots, even when the cwd contains repos', async () => {
    const prev = process.cwd();
    process.chdir(root);
    try {
      for (const roots of [[''], ['.'], ['a'], ['group/b']]) {
        expect(await discoverRepos({ roots, gitPath: 'git' })).toEqual([]);
      }
      const repos = await discoverRepos({ roots: ['', '.', root], gitPath: 'git' });
      expect(repos.map((r) => r.displayName)).toEqual(['a', 'group/b']);
    } finally {
      process.chdir(prev);
    }
  });

  it('reports a repo once when it is reachable from nested roots (first root wins)', async () => {
    const repos = await discoverRepos({ roots: [root, join(root, 'group')], gitPath: 'git' });
    expect(repos.map((r) => `${r.displayName}@${r.root}`)).toEqual([`a@${root}`, `group/b@${root}`]);
  });

  it('treats a root that is itself a repo as a repo named after its directory', async () => {
    const repos = await discoverRepos({ roots: [join(root, 'a')], gitPath: 'git' });
    expect(repos.map((r) => r.displayName)).toEqual(['a']);
    expect(repos[0].path).toBe(join(root, 'a'));
  });
});

describe('resolveRepo', () => {
  it('resolves a discovered id to the working directory', async () => {
    const cfg = { roots: [root], gitPath: 'git' };
    const [a] = await discoverRepos(cfg);
    expect(await resolveRepo(cfg, a.id)).toEqual({ id: a.id, path: realpathSync(join(root, 'a')) });
  });

  it('rejects an id outside the roots with NOT_IN_ROOTS', async () => {
    const err = await resolveRepo({ roots: [root], gitPath: 'git' }, join(outside, '.git')).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('NOT_IN_ROOTS');
  });

  it('rejects a path inside roots that is not a git dir with REPO_NOT_FOUND', async () => {
    const err = await resolveRepo({ roots: [root], gitPath: 'git' }, join(root, 'group')).catch((e) => e);
    expect(err.code).toBe('REPO_NOT_FOUND');
  });

  it('rejects a linked-worktree git dir, which is not a repo id', async () => {
    const err = await resolveRepo({ roots: [root], gitPath: 'git' }, join(root, 'a', '.git', 'worktrees', 'wt1')).catch((e) => e);
    expect(err.code).toBe('REPO_NOT_FOUND');
  });

  it('rejects every id when roots are empty or relative', async () => {
    const cwdPrev = process.cwd();
    process.chdir(root);
    try {
      for (const roots of [[''], ['.']]) {
        const err = await resolveRepo({ roots, gitPath: 'git' }, join(root, 'a', '.git')).catch((e) => e);
        expect(err.code).toBe('NOT_IN_ROOTS');
      }
    } finally {
      process.chdir(cwdPrev);
    }
  });

  it('rejects relative ids', async () => {
    const err = await resolveRepo({ roots: [root], gitPath: 'git' }, '.git').catch((e) => e);
    expect(err.code).toBe('REPO_NOT_FOUND');
  });

  it('rejects with REPO_NOT_FOUND after the repo is deleted', async () => {
    const cfg = { roots: [root], gitPath: 'git' };
    const gone = join(root, 'tmp-gone');
    initRepo(gone);
    const [id] = (await discoverRepos(cfg)).filter((r) => r.displayName === 'tmp-gone').map((r) => r.id);
    expect(dirname(id)).toBe(realpathSync(gone));
    rmSync(gone, { recursive: true, force: true });
    const err = await resolveRepo(cfg, id).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('REPO_NOT_FOUND');
  });
});
