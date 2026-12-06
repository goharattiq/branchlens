import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DIFF_FLAGS, HostError, runGit } from '../src/git';
import {
  countChanges, hashOnDisk, hashOnDiskIfPresent, insideWorktree, NO_INDEX_REFRESH_ARGS, noRepoToolsArgs, pathInWorktree, resolveWorktree,
  workingTreeArgs,
} from '../src/worktree';
import { createHandlers, untrackedAdditions } from '../src/methods';
import { saveConfig } from '../src/config';
import { fixtureEnv, GIT_TIMEOUT_MS, makeRepo, type TestRepo } from './fixture';
import type { CompareSummary } from '../../shared/types';

const cleanups: string[] = [];
afterAll(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
});

async function repoWithCleanup(): Promise<TestRepo> {
  const repo = await makeRepo();
  cleanups.push(repo.dir);
  return repo;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lbr-wt-'));
  cleanups.push(dir);
  return dir;
}

/** Fixture git in an arbitrary directory (e.g. a linked worktree), ignoring the user's config. */
function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: fixtureEnv() });
}

/** Adds a linked worktree on a new branch at `sha` and returns its (non-realpath'd) path. */
function addWorktree(repo: TestRepo, branch: string, sha: string): string {
  const wt = join(tempDir(), 'wt');
  repo.git('worktree', 'add', '-q', '-b', branch, wt, sha);
  return wt;
}

async function rejectsBadParams(p: Promise<unknown>): Promise<void> {
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(HostError);
  expect(err.code).toBe('BAD_PARAMS');
}

describe('resolveWorktree', () => {
  let repo: TestRepo;
  let c1: string;
  let c2: string;
  let wt: string;
  beforeAll(async () => {
    repo = await repoWithCleanup();
    repo.write('a.txt', 'one\n');
    c1 = repo.commit('c1');
    wt = addWorktree(repo, 'feature', c1);
    repo.write('a.txt', 'two\n');
    c2 = repo.commit('c2');
  });

  it('accepts a linked worktree whose HEAD is the compare sha and returns its real path', async () => {
    expect(await resolveWorktree('git', repo.dir, wt, c1)).toBe(realpathSync(wt));
  });

  it('accepts a symlinked alias of a listed worktree', async () => {
    const alias = join(tempDir(), 'alias');
    symlinkSync(wt, alias);
    expect(await resolveWorktree('git', repo.dir, alias, c1)).toBe(realpathSync(wt));
  });

  it('accepts the main copy', async () => {
    expect(await resolveWorktree('git', repo.dir, repo.dir, c2)).toBe(realpathSync(repo.dir));
  });

  it('rejects paths that are not in the worktree list', async () => {
    await rejectsBadParams(resolveWorktree('git', repo.dir, dirname(repo.dir), c2));
    await rejectsBadParams(resolveWorktree('git', repo.dir, '/tmp', c2));
    await rejectsBadParams(resolveWorktree('git', repo.dir, join(repo.dir, 'nope'), c2));
  });

  it('rejects a listed worktree whose HEAD is not the compare sha', async () => {
    await rejectsBadParams(resolveWorktree('git', repo.dir, wt, c2));
    await rejectsBadParams(resolveWorktree('git', repo.dir, repo.dir, c1));
  });
});

describe('countChanges', () => {
  it('is 0 for a clean worktree', async () => {
    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.commit('init');
    expect(await countChanges('git', repo.dir)).toBe(0);
  });

  it('counts modified, staged-new and untracked files', async () => {
    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.write('b.txt', 'b\n');
    repo.commit('init');
    repo.write('a.txt', 'changed\n');
    repo.write('new.txt', 'new\n');
    repo.git('add', 'new.txt');
    repo.write('dir/untracked file.txt', 'u\n');
    expect(await countChanges('git', repo.dir)).toBe(3);
  });

  it('counts a staged rename as one entry', async () => {
    const repo = await repoWithCleanup();
    repo.write('old.txt', 'same content that is long enough to be detected as a rename\n');
    repo.commit('init');
    repo.git('mv', 'old.txt', 'renamed.txt');
    expect(await countChanges('git', repo.dir)).toBe(1);
  });
});

describe('hashOnDisk', () => {
  it('matches git hash-object and writes nothing to the object store', async () => {
    const repo = await repoWithCleanup();
    repo.commit('init');
    const paths = ['plain.txt', 'with space.txt', '-dash.txt', 'glob[*]?.txt', 'ünï.txt', 'd/nested.txt'];
    paths.forEach((p, i) => repo.write(p, `never committed ${i} ${Date.now()}\n`));
    const shas = await hashOnDisk('git', repo.dir, paths);
    const expected = paths.map((p) => repo.git('hash-object', '--no-filters', '--', p).trim());
    expect(shas).toEqual(expected);
    for (const sha of shas) {
      expect(() => repo.git('cat-file', '-e', sha)).toThrow();
    }
  });

  it('hashes more than one batch, in order', async () => {
    const repo = await repoWithCleanup();
    repo.commit('init');
    const paths = Array.from({ length: 1203 }, (_, i) => `f/${i}.txt`);
    paths.forEach((p, i) => repo.write(p, `${i}\n`));
    const shas = await hashOnDisk('git', repo.dir, paths);
    expect(shas).toHaveLength(paths.length);
    for (const i of [0, 499, 500, 1000, 1202]) {
      expect(shas[i]).toBe(repo.git('hash-object', '--no-filters', paths[i]).trim());
    }
  });

  it('hashes symlinks as git stores them (link text), never reading the target', async () => {
    const repo = await repoWithCleanup();
    const outside = join(tempDir(), 'secret.txt');
    writeFileSync(outside, 'outside the worktree\n');
    repo.write('t.txt', 'target\n');
    symlinkSync('t.txt', join(repo.dir, 'in-link'));
    symlinkSync('/etc/hosts', join(repo.dir, 'etc-link'));
    symlinkSync(outside, join(repo.dir, 'secret-link'));
    repo.commit('links');
    chmodSync(outside, 0o000); // reading it would fail
    try {
      const paths = ['t.txt', 'in-link', 'etc-link', 'secret-link'];
      const stored = paths.map((p) => repo.git('ls-tree', 'HEAD', '--', p).split(/\s+/)[2]);
      expect(await hashOnDisk('git', repo.dir, paths)).toEqual(stored);
    } finally {
      chmodSync(outside, 0o644);
    }
  });

  it('hashes symlinks with the repo object format (sha256)', async () => {
    const dir = tempDir();
    gitIn(dir, 'init', '-q', '--object-format=sha256', '-b', 'main');
    gitIn(dir, 'config', 'user.name', 'T');
    gitIn(dir, 'config', 'user.email', 't@example.com');
    symlinkSync('/etc/hosts', join(dir, 'etc-link'));
    writeFileSync(join(dir, 'f.txt'), 'f\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'init');
    const stored = ['etc-link', 'f.txt'].map((p) => gitIn(dir, 'ls-tree', 'HEAD', '--', p).split(/\s+/)[2]);
    expect(stored[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashOnDisk('git', dir, ['etc-link', 'f.txt'])).toEqual(stored);
  });

  it('refuses a path that resolves outside the worktree through a symlinked directory', async () => {
    const repo = await repoWithCleanup();
    repo.commit('init');
    symlinkSync('/etc', join(repo.dir, 'etc-dir'));
    await rejectsBadParams(hashOnDisk('git', repo.dir, ['etc-dir/hosts']));
    const outDir = tempDir();
    symlinkSync('/etc/hosts', join(outDir, 'link'));
    symlinkSync(outDir, join(repo.dir, 'out-dir'));
    await rejectsBadParams(hashOnDisk('git', repo.dir, ['out-dir/link']));
    await rejectsBadParams(hashOnDisk('git', repo.dir, ['../x']));
  });

  it('refuses an absolute path, even one that also exists under the worktree', async () => {
    const repo = await repoWithCleanup();
    repo.commit('init');
    const outside = join(tempDir(), 'secret.txt');
    writeFileSync(outside, 'outside\n');
    repo.write(outside, 'decoy inside\n'); // join(worktree, outside) exists, so a join-based check alone passes
    await rejectsBadParams(hashOnDisk('git', repo.dir, [outside]));
  });

  it('returns [] for no paths', async () => {
    const repo = await repoWithCleanup();
    expect(await hashOnDisk('git', repo.dir, [])).toEqual([]);
  });
});

/** A git wrapper that deletes `victims` just before running `git hash-object`: a file vanishing mid-call. */
function racingGit(victims: string[]): string {
  const script = join(tempDir(), 'racing-git.sh');
  const rm = victims.map((v) => `'${v}'`).join(' ');
  writeFileSync(script, `#!/bin/sh\nfor a; do [ "$a" = hash-object ] && rm -f ${rm}; done\nexec git "$@"\n`);
  chmodSync(script, 0o755);
  return script;
}

describe('hashOnDiskIfPresent', () => {
  it('gives null for missing paths and non-files, and the hash-object blob for the rest', async () => {
    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.commit('init');
    mkdirSync(join(repo.dir, 'dir'));
    const shas = await hashOnDiskIfPresent('git', repo.dir, ['missing.txt', 'a.txt', 'dir']);
    expect(shas).toEqual([null, repo.git('hash-object', '--no-filters', 'a.txt').trim(), null]);
  });

  it('gives null for a file deleted while git hash-object runs, instead of failing', async () => {
    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.write('gone.txt', 'g\n');
    repo.commit('init');
    const expected = repo.git('hash-object', '--no-filters', 'a.txt').trim();
    const shas = await hashOnDiskIfPresent(racingGit([join(repo.dir, 'gone.txt')]), repo.dir, ['a.txt', 'gone.txt']);
    expect(shas).toEqual([expected, null]);
  });

  it('still refuses a path that escapes the worktree', async () => {
    const repo = await repoWithCleanup();
    repo.commit('init');
    const outside = tempDir();
    writeFileSync(join(outside, 'secret.txt'), 's\n');
    symlinkSync(outside, join(repo.dir, 'out'));
    await rejectsBadParams(hashOnDiskIfPresent('git', repo.dir, ['out/secret.txt']));
  });
});

describe('untrackedAdditions', () => {
  it('reports a file that vanished or was swapped after it was listed as gone (undefined), never throwing', async () => {
    const dir = tempDir();
    const file = join(dir, 'f.txt');
    const listed = () => {
      writeFileSync(file, 'a\nb\n');
      return lstatSync(file);
    };
    expect(untrackedAdditions(file, listed())).toBe(2);
    let st = listed();
    rmSync(file);
    expect(untrackedAdditions(file, st)).toBeUndefined(); // deleted
    st = listed();
    rmSync(file);
    symlinkSync('/etc/hosts', file);
    expect(untrackedAdditions(file, st)).toBeUndefined(); // swapped for a symlink: not followed
    rmSync(file);
    st = listed();
    rmSync(file);
    mkdirSync(file);
    expect(untrackedAdditions(file, st)).toBeUndefined(); // swapped for a directory
  });
});

describe('insideWorktree', () => {
  let root: string;
  beforeAll(() => {
    root = tempDir();
    execFileSync('mkdir', ['-p', join(root, 'a')]);
    writeFileSync(join(root, 'a', 'b.txt'), 'x');
    symlinkSync('/etc', join(root, 'link'));
  });

  it('accepts a file inside the worktree', () => {
    expect(insideWorktree(root, 'a/b.txt')).toBe(true);
  });

  it('rejects .. escapes', () => {
    expect(insideWorktree(root, '../x')).toBe(false);
  });

  it('rejects a path through a symlink pointing outside', () => {
    expect(insideWorktree(root, 'link/hosts')).toBe(false);
  });

  it('rejects a sibling directory that shares the worktree path as a prefix', () => {
    const evil = `${root}-evil`;
    cleanups.push(evil);
    execFileSync('mkdir', ['-p', evil]);
    writeFileSync(join(evil, 'x.txt'), 'x');
    symlinkSync(join(evil, 'x.txt'), join(root, 'to-evil'));
    expect(insideWorktree(root, 'to-evil')).toBe(false);
    expect(insideWorktree(root, `../${basename(evil)}/x.txt`)).toBe(false);
  });

  it('rejects a path that does not exist', () => {
    expect(insideWorktree(root, 'a/missing.txt')).toBe(false);
  });
});

describe('pathInWorktree', () => {
  let root: string;
  beforeAll(() => {
    root = tempDir();
    mkdirSync(join(root, 'a'));
    writeFileSync(join(root, 'a', 'b.txt'), 'x');
    symlinkSync('/etc/hosts', join(root, 'a', 'out-link'));
    symlinkSync('nowhere', join(root, 'dangling'));
    symlinkSync('/etc', join(root, 'etc-dir'));
    symlinkSync('missing-dir', join(root, 'dangling-dir'));
  });
  const code = (rel: string): string => {
    try {
      pathInWorktree(root, rel);
      return 'ok';
    } catch (e) {
      return (e as HostError).code;
    }
  };

  it('lstats the leaf: a file, or a symlink pointing outside or nowhere, is inside', () => {
    expect(pathInWorktree(root, 'a/b.txt')!.isFile()).toBe(true);
    expect(pathInWorktree(root, 'a/out-link')!.isSymbolicLink()).toBe(true);
    expect(pathInWorktree(root, 'dangling')!.isSymbolicLink()).toBe(true);
  });

  it('gives null for a missing path whose nearest existing folder is inside', () => {
    expect(pathInWorktree(root, 'a/missing.txt')).toBeNull();
    expect(pathInWorktree(root, 'gone-dir/deeper/x.txt')).toBeNull();
  });

  it('refuses a parent folder resolving outside, dangling folder links, .. and absolute paths', () => {
    for (const rel of ['etc-dir/hosts', 'etc-dir/missing', 'dangling-dir/x', '../x', 'a/../../x', '/etc/hosts']) {
      expect(code(rel)).toBe('BAD_PARAMS');
    }
  });

  it('refuses empty and . segments and a trailing slash (which would make lstat follow a folder link)', () => {
    for (const rel of ['', '.', 'a/', 'etc-dir/', 'a//b.txt', './a/b.txt', 'a/./b.txt']) {
      expect(code(rel)).toBe('BAD_PARAMS');
    }
  });

  it('refuses any .git segment, in any case, but not names that only start with .git', () => {
    for (const rel of ['.git', '.git/config', '.GIT/config', '.Git/HEAD', 'a/.git', 'a/.git/config']) {
      expect(code(rel)).toBe('BAD_PARAMS');
    }
    for (const rel of ['.gitignore', '.github/x.yml', 'a/.gitattributes', 'x.git']) expect(code(rel)).toBe('ok');
  });
});

describe('workingTreeArgs', () => {
  it('is noRepoToolsArgs plus the index-refresh override', async () => {
    const repo = await repoWithCleanup();
    repo.git('config', 'filter.x.clean', 'cat');
    expect(await workingTreeArgs('git', repo.dir)).toEqual([...(await noRepoToolsArgs('git', repo.dir)), ...NO_INDEX_REFRESH_ARGS]);
    expect(NO_INDEX_REFRESH_ARGS).toEqual(['-c', 'diff.autoRefreshIndex=false']);
  });
});

describe('noRepoToolsArgs', () => {
  // These read git's real config, so keep the machine's own (e.g. a CI runner's system-wide git-lfs
  // filter) out of it; each test sets exactly the config it is about.
  beforeEach(() => {
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('neutralises a filter configured outside the repo (a global git-lfs install)', async () => {
    const repo = await repoWithCleanup();
    const global = join(tempDir(), 'gitconfig');
    writeFileSync(global, '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\trequired = true\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', global);
    expect(await noRepoToolsArgs('git', repo.dir)).toEqual([
      '-c', 'core.fsmonitor=false',
      '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false',
    ]);
  });

  it('is only the fsmonitor override when no filters are configured', async () => {
    const repo = await repoWithCleanup();
    expect(await noRepoToolsArgs('git', repo.dir)).toEqual(['-c', 'core.fsmonitor=false']);
  });

  it('neutralises every configured filter, including names with dots', async () => {
    const repo = await repoWithCleanup();
    repo.git('config', 'filter.my.lfs.clean', 'git-lfs clean -- %f');
    repo.git('config', 'filter.my.lfs.required', 'true');
    repo.git('config', 'filter.crypt.smudge', 'git-crypt smudge');
    repo.git('config', 'filter..clean', 'cat'); // `[filter ""]`: a driver with an empty name
    expect(await noRepoToolsArgs('git', repo.dir)).toEqual([
      '-c', 'core.fsmonitor=false',
      '-c', 'filter.my.lfs.clean=', '-c', 'filter.my.lfs.smudge=', '-c', 'filter.my.lfs.process=',
      '-c', 'filter.my.lfs.required=false',
      '-c', 'filter.crypt.clean=', '-c', 'filter.crypt.smudge=', '-c', 'filter.crypt.process=',
      '-c', 'filter.crypt.required=false',
      '-c', 'filter..clean=', '-c', 'filter..smudge=', '-c', 'filter..process=', '-c', 'filter..required=false',
    ]);
  });
});

/** Working-tree diff as Task 5 will run it; a stand-in until compareSummary/fileDiff take worktreePath. */
async function workingTreeDiff(cwd: string, sha: string): Promise<void> {
  const tools = await workingTreeArgs('git', cwd);
  await runGit({
    gitPath: 'git', cwd,
    args: [...tools, 'diff', ...DIFF_FLAGS, '--ignore-submodules=all', '--raw', '--numstat', '-M', '-z', '--no-abbrev', sha],
  });
  await runGit({ gitPath: 'git', cwd, args: [...tools, 'diff', ...DIFF_FLAGS, '--ignore-submodules=all', sha, '--', 'a.txt'] });
}

describe('read-only guarantees', () => {
  it('leaves every index file byte-identical (main copy and linked worktree)', async () => {
    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.write('b.txt', 'b\n');
    const sha = repo.commit('init');
    const wt = addWorktree(repo, 'feature', sha);

    const copies = [repo.dir, wt];
    const future = new Date(Date.now() + 60_000);
    for (const cwd of copies) {
      utimesSync(join(cwd, 'a.txt'), future, future); // stat change, same bytes
      writeFileSync(join(cwd, 'untracked.txt'), 'u\n');
    }
    const indexPaths = copies.map((cwd) => resolve(cwd, gitIn(cwd, 'rev-parse', '--git-path', 'index').trim()));
    expect(new Set(indexPaths).size).toBe(2);
    const before = indexPaths.map((p) => readFileSync(p));

    const configFile = join(tempDir(), 'config.json');
    saveConfig(configFile, { roots: [realpathSync(repo.dir)], gitPath: 'git' });
    const handlers = createHandlers({ configFile });
    const repoId = join(realpathSync(repo.dir), '.git');
    const actions: Array<(cwd: string) => Promise<unknown>> = [
      () => handlers.listWorktrees({ repo: repoId, base: 'develop' }),
      (cwd) => countChanges('git', cwd),
      (cwd) => hashOnDisk('git', cwd, ['a.txt', 'b.txt', 'untracked.txt']),
      (cwd) => workingTreeDiff(cwd, sha),
      async (cwd) => {
        const compare = cwd === repo.dir ? 'develop' : 'feature';
        const sum = await handlers.compareSummary({ repo: repoId, base: 'develop', compare, worktreePath: cwd });
        expect((sum as CompareSummary).files.map((f) => f.path)).toEqual(['untracked.txt']); // a.txt is stat-only
      },
      async (cwd) => {
        const compare = cwd === repo.dir ? 'develop' : 'feature';
        const wtParams = { repo: repoId, worktreePath: cwd, compare };
        await handlers.fileDiff({ ...wtParams, from: sha, to: 'WORKTREE', path: 'a.txt' });
        await handlers.fileDiff({ ...wtParams, from: sha, to: 'WORKTREE', path: 'untracked.txt', untracked: true });
        expect(await handlers.fileContent({ ...wtParams, rev: 'WORKTREE', path: 'a.txt' })).toEqual({ text: 'a\n' });
        expect(await handlers.fileContent({ ...wtParams, rev: 'WORKTREE', path: 'untracked.txt' })).toEqual({ text: 'u\n' });
      },
    ];
    for (const cwd of copies) {
      for (const action of actions) await action(cwd);
    }

    indexPaths.forEach((p, i) => expect(readFileSync(p).equals(before[i])).toBe(true));
  }, 60_000); // many sequential git runs: slow on a loaded machine

  it('never runs repo-configured filters, fsmonitor hooks, or submodule filters', async () => {
    const markerDir = tempDir();
    const marker = join(markerDir, 'marker');
    const touchCmd = `sh -c 'touch "${marker}"; cat'`;
    const future = (n: number) => new Date(Date.now() + n * 60_000);
    const status = (args: string[]) => runGit({ gitPath: 'git', cwd: repo.dir, args: [...args, 'status', '--porcelain'] });
    const fired = (): boolean => {
      const hit = existsSync(marker);
      rmSync(marker, { force: true });
      return hit;
    };

    const sub = await repoWithCleanup();
    sub.write('s.txt', 's\n');
    sub.commit('sub init');

    const repo = await repoWithCleanup();
    repo.write('a.txt', 'a\n');
    repo.write('b.txt', 'a\n');
    repo.commit('init');
    repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'sub');
    repo.commit('add submodule');

    const hook = join(markerDir, 'fsmonitor.sh');
    writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\nexit 1\n`);
    chmodSync(hook, 0o755);
    repo.git('config', 'filter.mark.clean', touchCmd);
    repo.git('config', 'filter.mark.smudge', touchCmd);
    repo.git('config', 'filter.mark.required', 'true');
    repo.git('config', 'core.fsmonitor', hook);
    repo.git('config', 'filter..clean', touchCmd); // `[filter ""]`, selected by `filter=` (empty value)
    repo.git('config', 'filter..required', 'true');
    repo.write('.gitattributes', '* filter=mark\nb.txt filter=\n');
    const sha = repo.commit('filters on');

    // The submodule's own config defines a filter the parent's config knows nothing about.
    const subDir = join(repo.dir, 'sub');
    gitIn(subDir, 'config', 'filter.submark.clean', touchCmd);
    gitIn(subDir, 'config', 'filter.submark.required', 'true');
    writeFileSync(join(subDir, '.gitattributes'), '* filter=submark\n');

    // Same-size edits / stat-only changes, so git must read (and clean-filter) content to compare.
    const armSub = (n: number) => utimesSync(join(subDir, 's.txt'), future(n), future(n));
    repo.write('a.txt', 'b\n');
    repo.write('b.txt', 'b\n');
    repo.write('u.txt', 'u\n'); // untracked, matched by `* filter=mark`
    armSub(1);
    rmSync(marker, { force: true });

    // Controls: each mechanism really fires without its specific defence, so a pass below means something.
    const tools = await noRepoToolsArgs('git', repo.dir);
    const filtersOnly = tools.slice(2); // drop `-c core.fsmonitor=false`
    expect(tools.slice(0, 2)).toEqual(['-c', 'core.fsmonitor=false']);
    await runGit({ gitPath: 'git', cwd: repo.dir, args: ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '--ignore-submodules=all'] });
    expect(fired()).toBe(true); // the parent's clean filters
    const markOnly = ['-c', 'filter.mark.clean=', '-c', 'filter.mark.process=', '-c', 'filter.mark.required=false'];
    await runGit({ gitPath: 'git', cwd: repo.dir, args: ['-c', 'core.fsmonitor=false', ...markOnly, 'status', '--porcelain', '--ignore-submodules=all'] });
    expect(fired()).toBe(true); // the empty-name driver on its own
    await runGit({ gitPath: 'git', cwd: repo.dir, args: [...filtersOnly, 'status', '--porcelain', '--ignore-submodules=all'] });
    expect(fired()).toBe(true); // the fsmonitor hook
    armSub(2);
    await status(tools);
    expect(fired()).toBe(true); // recursing into the submodule runs its own filter
    armSub(3);
    const noIndex = ['diff', '--no-index', ...DIFF_FLAGS, '--', '/dev/null', 'u.txt'];
    await runGit({ gitPath: 'git', cwd: repo.dir, args: ['-c', 'core.fsmonitor=false', ...noIndex], okExitCodes: [1] });
    expect(fired()).toBe(true); // `diff --no-index` clean-filters the on-disk file too

    const configFile = join(markerDir, 'config.json');
    saveConfig(configFile, { roots: [realpathSync(repo.dir)], gitPath: 'git' });
    const handlers = createHandlers({ configFile });
    const repoId = join(realpathSync(repo.dir), '.git');
    const wtParams = { repo: repoId, worktreePath: repo.dir, compare: 'develop' };
    const actions: Array<() => Promise<unknown>> = [
      () => handlers.listWorktrees({ repo: repoId, base: 'develop' }),
      () => countChanges('git', repo.dir),
      () => hashOnDisk('git', repo.dir, ['a.txt', 'b.txt', '.gitattributes']),
      () => workingTreeDiff(repo.dir, sha),
      () => handlers.compareSummary({ repo: repoId, base: 'develop', compare: 'develop', worktreePath: repo.dir }),
      () => handlers.fileDiff({ ...wtParams, from: sha, to: 'WORKTREE', path: 'a.txt' }),
      () => handlers.fileDiff({ ...wtParams, from: sha, to: 'WORKTREE', path: 'u.txt', untracked: true }),
      () => handlers.fileContent({ ...wtParams, rev: 'WORKTREE', path: 'a.txt' }),
      () => handlers.fileContent({ ...wtParams, rev: 'WORKTREE', path: 'u.txt' }),
    ];
    for (const action of actions) {
      await action();
      expect(fired()).toBe(false);
    }
    expect(await countChanges('git', repo.dir)).toBe(3);
  }, 60_000); // many sequential git runs: slow on a loaded machine
});
