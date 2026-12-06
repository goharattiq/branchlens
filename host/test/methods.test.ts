import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHandlers, EMPTY_TREE, parseGitVersion, validateRef, versionAtLeast } from '../src/methods';
import { DIFF_FLAGS, HostError } from '../src/git';
import { loadConfig, saveConfig } from '../src/config';
import { fixtureEnv, GIT_TIMEOUT_MS, makeRepo, type TestRepo } from './fixture';
import type {
  BranchList,
  CompareSummary,
  FileChange,
  FileDiffResult,
  HostInfo,
  Repo,
  Worktree,
} from '../../shared/types';

type Handlers = ReturnType<typeof createHandlers>;

let repo: TestRepo;
let repoId: string;
let work: string; // scratch dir holding config + bare remote
let configFile: string;
let h: Handlers;

let c1 = '';
let c2 = '';
let f1 = '';
let f2 = '';
let d3 = '';
let merge = '';
let cleanMerge = '';
let bigSha = '';

const SPACE_FILE = 'dir with space/we[ird] ü.txt';

function rawGit(cwd: string, args: string[]): Buffer {
  return execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd, env: fixtureEnv(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HostError) return e.code;
    throw e;
  }
  throw new Error('expected rejection');
}

beforeAll(async () => {
  repo = await makeRepo();
  const { git, write, commit } = repo;
  work = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-methods-')));
  configFile = join(work, 'config.json');
  const realDir = realpathSync(repo.dir);
  repoId = join(realDir, '.git');
  saveConfig(configFile, { roots: [realDir], gitPath: 'git' });
  h = createHandlers({ configFile });

  // develop: c1, c2
  write('conflict.txt', 'a\n');
  write('a.txt', 'x\n');
  write('text.txt', 'hello\n');
  write('bin.dat', Buffer.from([0x00, 0x01, 0x02, 0x03]));
  c1 = commit('c1');
  write('a.txt', 'x\nc2\n');
  write(SPACE_FILE, 'spaced\n');
  write('a', 'plain\n'); // with 'a..develop' below: `<sha>:a..develop` parses as a range in `git show`
  write('a..develop', 'DOTDOT\n');
  c2 = commit('c2');

  // big diff material on its own branch
  git('checkout', '-q', '-b', 'big', 'develop');
  write('bigA.txt', 'ééééééé\n'.repeat(125_000));
  write('bigB.txt', 'xééééééé\n'.repeat(110_000));
  write('ctrl.txt', '"\t"\x01\n'.repeat(250_000)); // JSON-escapes to ~2.5x its size
  bigSha = commit('big');
  git('checkout', '-q', 'develop');

  // two branches that merge cleanly
  git('checkout', '-q', '-b', 'clean-a', 'develop');
  write('ca.txt', 'ca\n');
  commit('ca');
  git('checkout', '-q', '-b', 'clean-b', 'develop');
  write('cb.txt', 'cb\n');
  commit('cb');
  git('checkout', '-q', 'clean-a');
  git('merge', '-q', '--no-ff', '-m', 'clean merge', 'clean-b');
  cleanMerge = git('rev-parse', 'HEAD').trim();

  // feature branched from c1
  git('checkout', '-q', '-b', 'feature/TXT-1', c1);
  write('f1.txt', 'f1\n');
  write('conflict.txt', 'a\nfeat\n');
  f1 = commit('f1');
  write('f1.txt', 'f1\nmore\n');
  f2 = commit('f2');

  // develop moves on, then is merged into the feature with a hand-resolved conflict
  git('checkout', '-q', 'develop');
  write('dev.txt', 'd\n');
  write('conflict.txt', 'a\ndev\n');
  d3 = commit('d3');
  git('checkout', '-q', 'feature/TXT-1');
  try {
    git('merge', 'develop', '-m', 'merge develop');
  } catch {
    // expected conflict
  }
  write('conflict.txt', 'a\nresolved\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'merge develop');
  merge = git('rev-parse', 'HEAD').trim();
});

afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe('versions', () => {
  it('parses git --version output', () => {
    expect(parseGitVersion('git version 2.50.1 (Apple Git-155)')).toBe('2.50.1');
    expect(parseGitVersion('git version 2.36.0')).toBe('2.36.0');
    expect(parseGitVersion('weird')).toBe('0.0');
  });
  it('compares against 2.36', () => {
    expect(versionAtLeast('2.50.1', 2, 36)).toBe(true);
    expect(versionAtLeast('2.36.0', 2, 36)).toBe(true);
    expect(versionAtLeast('2.35.9', 2, 36)).toBe(false);
    expect(versionAtLeast('3.0.0', 2, 36)).toBe(true);
  });
  it('hostInfo reports the real git', async () => {
    const info = (await h.hostInfo({})) as HostInfo;
    const real = execFileSync('git', ['--version'], { timeout: GIT_TIMEOUT_MS, encoding: 'utf8' }).match(/(\d+\.\d+(?:\.\d+)?)/)![1];
    expect(info.version).toBe('0.1.0');
    expect(info.gitVersion).toBe(real);
    const [maj, min] = real.split('.').map(Number);
    expect(info.supportsRemergeDiff).toBe(maj > 2 || (maj === 2 && min >= 36));
    // The extension offers "Hide whitespace changes" only to a helper that says it honours it.
    expect(info.supportsIgnoreWhitespace).toBe(true);
    expect(info.supportsWorktrees).toBe(true);
    expect(info.supportsListDirs).toBe(true);
  });
});

describe('validateRef', () => {
  it('accepts branch names with slashes and remote refs, returning the SHA', async () => {
    expect(await validateRef('git', repo.dir, 'feature/TXT-1')).toBe(merge);
    repo.git('update-ref', 'refs/remotes/origin/feature/x', f1);
    expect(await validateRef('git', repo.dir, 'origin/feature/x')).toBe(f1);
  });
  it('accepts abbreviated and full SHAs and the empty tree', async () => {
    expect(await validateRef('git', repo.dir, c1.slice(0, 8))).toBe(c1);
    expect(await validateRef('git', repo.dir, c1)).toBe(c1);
    expect(await validateRef('git', repo.dir, EMPTY_TREE)).toBe(EMPTY_TREE);
  });
  it('rejects option-like, range, and unknown refs with BAD_REF', async () => {
    for (const bad of ['--output=/tmp/x', 'a..b', 'nope', '', 'a b', 'HEAD~1']) {
      expect(await code(validateRef('git', repo.dir, bad))).toBe('BAD_REF');
    }
    expect(await code(validateRef('git', repo.dir, 42 as unknown as string))).toBe('BAD_REF');
  });
});

describe('compareSummary', () => {
  it('lists the feature commits plus merge (newest first) and a three-dot file list', async () => {
    const r = (await h.compareSummary({ repo: repoId, base: 'develop', compare: 'feature/TXT-1' })) as CompareSummary;
    expect(r.commits.map((c) => c.subject)).toEqual(['merge develop', 'f2', 'f1']);
    expect(r.commits[0].isMerge).toBe(true);
    expect(r.commits[0].sha).toBe(merge);
    expect(r.files.map((f) => f.path).sort()).toEqual(['conflict.txt', 'f1.txt']);
    expect(r.files.some((f) => f.path === 'dev.txt')).toBe(false);
    expect(r.mergeBase).toBe(d3);
    expect(r.baseSha).toBe(d3);
    expect(r.compareSha).toBe(merge);
  });
  it('reports NO_MERGE_BASE for unrelated histories', async () => {
    const orphan = execFileSync('git', ['commit-tree', EMPTY_TREE, '-m', 'orphan'], {
      timeout: GIT_TIMEOUT_MS,
      cwd: repo.dir,
      encoding: 'utf8',
      env: { ...fixtureEnv(), GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@e' },
    }).trim();
    repo.git('branch', 'orphan', orphan);
    expect(await code(h.compareSummary({ repo: repoId, base: 'develop', compare: 'orphan' }))).toBe('NO_MERGE_BASE');
  });
  it('rejects bad refs and bad params', async () => {
    expect(await code(h.compareSummary({ repo: repoId, base: '--output=/tmp/x', compare: 'develop' }))).toBe('BAD_REF');
    expect(await code(h.compareSummary({ repo: repoId, base: 'develop' }))).toBe('BAD_PARAMS');
    expect(await code(h.compareSummary(null))).toBe('BAD_PARAMS');
  });
});

describe('fileDiff', () => {
  it('returns a unified diff for a modified file', async () => {
    const r = (await h.fileDiff({ repo: repoId, from: c1, to: c2, path: 'a.txt' })) as FileDiffResult;
    expect(r.kind).toBe('diff');
    if (r.kind !== 'diff') return;
    expect(r.text.startsWith('diff --git a/a.txt b/a.txt')).toBe(true);
    expect(r.text).toContain('+c2');
    expect(r.nextChunk).toBeNull();
  });
  it('handles paths with spaces, glob characters and unicode literally', async () => {
    const r = (await h.fileDiff({ repo: repoId, from: c1, to: c2, path: SPACE_FILE })) as FileDiffResult;
    expect(r.kind).toBe('diff');
    if (r.kind === 'diff') expect(r.text).toContain('+spaced');
    const c = (await h.fileContent({ repo: repoId, rev: c2, path: SPACE_FILE })) as { text: string };
    expect(c.text).toBe('spaced\n');
  });
  it('rejects unsafe paths with BAD_PARAMS', async () => {
    for (const path of ['', '/etc/passwd', 'a\0b', 5]) {
      expect(await code(h.fileDiff({ repo: repoId, from: c1, to: c2, path }))).toBe('BAD_PARAMS');
    }
    expect(await code(h.fileDiff({ repo: repoId, from: c1, to: c2, path: 'a.txt', oldPath: '/x' }))).toBe('BAD_PARAMS');
    expect(await code(h.fileDiff({ repo: repoId, from: c1, to: c2, path: 'a.txt', allowLarge: 'yes' }))).toBe('BAD_PARAMS');
    expect(await code(h.fileDiff({ repo: repoId, from: c1, to: c2, path: 'a.txt', chunk: -1 }))).toBe('BAD_PARAMS');
  });
  it('reports tooLarge without allowLarge, and chunks on UTF-8 boundaries with it', async () => {
    let sawBackoff = false;
    for (const path of ['bigA.txt', 'bigB.txt']) {
      const args = ['diff', '-M', '--unified=3', ...DIFF_FLAGS, c2, bigSha, '--', path];
      const expected = rawGit(repo.dir, args);
      expect(expected.length).toBeGreaterThan(1_000_000);

      const base = { repo: repoId, from: c2, to: bigSha, path };
      const tooLarge = (await h.fileDiff(base)) as FileDiffResult;
      expect(tooLarge).toEqual({ kind: 'tooLarge', bytes: expected.length });

      const pieces: string[] = [];
      let chunk: number | null = 0;
      while (chunk !== null) {
        const r = (await h.fileDiff({ ...base, allowLarge: true, chunk })) as FileDiffResult;
        if (r.kind !== 'diff') throw new Error('expected diff');
        expect(r.text).not.toContain('�');
        expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(512_000);
        if (r.nextChunk !== null && Buffer.byteLength(r.text) < 512_000) sawBackoff = true;
        pieces.push(r.text);
        chunk = r.nextChunk;
      }
      expect(pieces.length).toBeGreaterThan(1);
      expect(Buffer.from(pieces.join('')).equals(expected)).toBe(true);
      expect(await code(h.fileDiff({ ...base, allowLarge: true, chunk: pieces.length }))).toBe('BAD_PARAMS');
    }
    expect(sawBackoff).toBe(true);
  });
});

describe('fileDiff: ignoreWhitespace', () => {
  let from: string;
  let to: string;
  beforeAll(() => {
    const { git, write, commit } = repo;
    const was = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
    git('checkout', '-q', '-b', 'ws', 'develop');
    write('ws.js', 'function f() {\nreturn 1;\n}\n');
    from = commit('ws base');
    write('ws.js', 'function f() {\n    return 1;\n}\n');
    write('ws2.js', 'x\n');
    to = commit('ws reindent');
    git('checkout', '-q', was); // later suites expect the fixture's own checkout
  });
  // Other suites list every branch; the commits stay reachable by SHA for these tests.
  afterAll(() => { repo.git('branch', '-D', 'ws'); });

  it('shows whitespace changes by default and hides them with -w', async () => {
    const shown = (await h.fileDiff({ repo: repoId, from, to, path: 'ws.js' })) as FileDiffResult;
    expect(shown.kind === 'diff' && shown.text.includes('+    return 1;')).toBe(true);
    const hidden = (await h.fileDiff({ repo: repoId, from, to, path: 'ws.js', ignoreWhitespace: true })) as FileDiffResult;
    expect(hidden.kind === 'diff' && !hidden.text.includes('@@')).toBe(true);
  });

  it('caches the two answers separately', async () => {
    const a = (await h.fileDiff({ repo: repoId, from, to, path: 'ws.js', ignoreWhitespace: true })) as FileDiffResult;
    const b = (await h.fileDiff({ repo: repoId, from, to, path: 'ws.js' })) as FileDiffResult;
    expect(a.kind === 'diff' && b.kind === 'diff' && a.text !== b.text).toBe(true);
  });

  it('rejects a non-boolean flag', async () => {
    expect(await code(h.fileDiff({ repo: repoId, from, to, path: 'ws.js', ignoreWhitespace: 'yes' }))).toBe('BAD_PARAMS');
  });
});

describe('fileDiff framing limit', () => {
  it('keeps every framed chunk of a heavily escaped diff under 1,000,000 bytes', async () => {
    const expected = rawGit(repo.dir, ['diff', '-M', '--unified=3', ...DIFF_FLAGS, c2, bigSha, '--', 'ctrl.txt']);
    expect(expected.length).toBeGreaterThan(1_400_000);
    const base = { repo: repoId, from: c2, to: bigSha, path: 'ctrl.txt', allowLarge: true };

    const texts: string[] = [];
    const sizes: number[] = [];
    let chunk: number | null = 0;
    while (chunk !== null) {
      const r = (await h.fileDiff({ ...base, chunk })) as FileDiffResult;
      if (r.kind !== 'diff') throw new Error('expected diff');
      sizes.push(Buffer.byteLength(JSON.stringify({ id: Number.MAX_SAFE_INTEGER, result: r })));
      texts.push(r.text);
      chunk = r.nextChunk;
    }
    expect(Buffer.from(texts.join('')).equals(expected)).toBe(true);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1_000_000);
    expect(texts.some((t) => Buffer.byteLength(t) < 512_000 && t !== texts[texts.length - 1])).toBe(true); // halved
    // chunk n is stable: asking again returns the same slice
    const again = (await h.fileDiff({ ...base, chunk: 1 })) as { text: string };
    expect(again.text).toBe(texts[1]);
  });
});

describe('fileContent', () => {
  it('returns text for text files and binary:true for binary files', async () => {
    expect(await h.fileContent({ repo: repoId, rev: 'develop', path: 'text.txt' })).toEqual({ text: 'hello\n' });
    expect(await h.fileContent({ repo: repoId, rev: 'develop', path: 'bin.dat' })).toEqual({ binary: true });
  });
  it('reads paths containing ".." literally instead of parsing them as a range', async () => {
    expect(await h.fileContent({ repo: repoId, rev: c2, path: 'a..develop' })).toEqual({ text: 'DOTDOT\n' });
    expect(await h.fileContent({ repo: repoId, rev: c2, path: 'a' })).toEqual({ text: 'plain\n' });
  });
  it('reports tooLarge (not an error) for a file over the size limit', async () => {
    expect(await h.fileContent({ repo: repoId, rev: bigSha, path: 'bigA.txt' })).toEqual({ tooLarge: true });
  });
  it('fails for a missing file and rejects bad revs', async () => {
    expect(await code(h.fileContent({ repo: repoId, rev: 'develop', path: 'missing.txt' }))).toBe('GIT_FAILED');
    expect(await code(h.fileContent({ repo: repoId, rev: '--foo', path: 'text.txt' }))).toBe('BAD_REF');
  });
});

describe('commitRangeSummary', () => {
  it('summarises a single commit against its parent', async () => {
    const r = (await h.commitRangeSummary({ repo: repoId, fromCommit: f1, toCommit: f1 })) as {
      files: FileChange[];
      from: string;
      to: string;
    };
    expect(r.files.map((f) => f.path).sort()).toEqual(['conflict.txt', 'f1.txt']);
    expect(r.from).toBe(c1);
    expect(r.to).toBe(f1);
  });
  it('spans several commits', async () => {
    const r = (await h.commitRangeSummary({ repo: repoId, fromCommit: f1, toCommit: f2 })) as { files: FileChange[]; from: string };
    expect(r.from).toBe(c1);
    expect(r.files.map((f) => f.path).sort()).toEqual(['conflict.txt', 'f1.txt']);
  });
  it('uses the empty tree for a root commit, and fileDiff accepts it', async () => {
    const r = (await h.commitRangeSummary({ repo: repoId, fromCommit: c1, toCommit: c1 })) as { files: FileChange[]; from: string };
    expect(r.from).toBe(EMPTY_TREE);
    expect(r.files.map((f) => f.path).sort()).toEqual(['a.txt', 'bin.dat', 'conflict.txt', 'text.txt']);
    const d = (await h.fileDiff({ repo: repoId, from: r.from, to: c1, path: 'text.txt' })) as FileDiffResult;
    expect(d.kind).toBe('diff');
    if (d.kind === 'diff') expect(d.text).toContain('+hello');
  });
});

describe('commitRangeSummary: only straight first-parent chains', () => {
  let r2: TestRepo;
  let dir2: string;
  let h2: Handlers;
  const s: Record<string, string> = {};

  beforeAll(async () => {
    r2 = await makeRepo();
    dir2 = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-chain-')));
    saveConfig(join(dir2, 'config.json'), { roots: [realpathSync(r2.dir)], gitPath: 'git' });
    h2 = createHandlers({ configFile: join(dir2, 'config.json') });
    const { git, write, commit } = r2;
    write('b.txt', 'b\n');
    s.B = commit('B');
    git('branch', 'main');
    git('checkout', '-q', '-b', 'feature');
    write('f0.txt', 'f0\n');
    s.F0 = commit('F0');
    write('f1.txt', 'f1\n');
    s.F1 = commit('F1');
    git('checkout', '-q', 'develop');
    write('d1.txt', 'd1\n');
    s.D1 = commit('D1');
    write('d2.txt', 'd2\n');
    s.D2 = commit('D2');
    git('checkout', '-q', 'feature');
    git('merge', '-q', '--no-ff', '-m', 'M', 'develop');
    s.M = git('rev-parse', 'HEAD').trim();
    write('f3.txt', 'f3\n');
    s.F3 = commit('F3');
  });
  afterAll(() => {
    rmSync(r2.dir, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  });

  const id = () => join(realpathSync(r2.dir), '.git');
  const range = (from: string, to: string) => h2.commitRangeSummary({ repo: id(), fromCommit: s[from], toCommit: s[to] });

  it('topo order puts the merged-in commits next to the branch\'s own, with no merge row between D1 and F1', async () => {
    const sum = (await h2.compareSummary({ repo: id(), base: 'main', compare: 'feature' })) as CompareSummary;
    expect(sum.commits.map((c) => c.subject)).toEqual(['F3', 'M', 'D2', 'D1', 'F1', 'F0']);
  });

  it('rejects adjacent rows that are not parent and child (D1..F1) with BAD_PARAMS', async () => {
    expect(await code(range('D1', 'F1'))).toBe('BAD_PARAMS');
  });

  it('rejects a range whose history passes through a merge', async () => {
    expect(await code(range('F0', 'F3'))).toBe('BAD_PARAMS');
    expect(await code(range('D2', 'F3'))).toBe('BAD_PARAMS');
    expect(await code(range('B', 'F3'))).toBe('BAD_PARAMS'); // root commit as the oldest
    expect(await code(range('M', 'M'))).toBe('BAD_PARAMS'); // a merge on its own is shown via mergeCommitDiff
  });

  it('accepts straight chains, including from a root commit', async () => {
    const paths = async (from: string, to: string) =>
      ((await range(from, to)) as { files: FileChange[] }).files.map((f) => f.path).sort();
    expect(await paths('F0', 'F1')).toEqual(['f0.txt', 'f1.txt']);
    expect(await paths('D1', 'D2')).toEqual(['d1.txt', 'd2.txt']);
    expect(await paths('F3', 'F3')).toEqual(['f3.txt']);
    expect(await paths('B', 'F1')).toEqual(['b.txt', 'f0.txt', 'f1.txt']);
  });
});

describe('mergeCommitDiff', () => {
  it('shows only the manual conflict resolution', async () => {
    const r = (await h.mergeCommitDiff({ repo: repoId, commit: merge })) as { files: FileChange[] };
    expect(r.files.map((f) => f.path)).toEqual(['conflict.txt']);
  });
  it('returns the diff text for one file of the merge', async () => {
    const r = (await h.mergeCommitDiff({ repo: repoId, commit: merge, path: 'conflict.txt' })) as FileDiffResult;
    expect(r.kind).toBe('diff');
    if (r.kind === 'diff') {
      expect(r.text).toContain('conflict.txt');
      expect(r.text).toContain('resolved');
      expect(r.nextChunk).toBeNull();
    }
  });
  it('is empty for a clean merge', async () => {
    expect(await h.mergeCommitDiff({ repo: repoId, commit: cleanMerge })).toEqual({ files: [] });
  });
});

describe('mergeCommitDiff: a rename made while merging', () => {
  let r3: TestRepo;
  let dir3: string;
  let h3: Handlers;
  let mergeSha = '';

  beforeAll(async () => {
    r3 = await makeRepo();
    dir3 = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-mrename-')));
    saveConfig(join(dir3, 'config.json'), { roots: [realpathSync(r3.dir)], gitPath: 'git' });
    h3 = createHandlers({ configFile: join(dir3, 'config.json') });
    const { git, write, commit } = r3;
    write('old.txt', Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    commit('base');
    git('checkout', '-q', '-b', 'feature');
    write('f.txt', 'f\n');
    commit('f');
    git('checkout', '-q', 'develop');
    write('d.txt', 'd\n');
    commit('d');
    git('checkout', '-q', 'feature');
    git('merge', '-q', '--no-ff', '--no-commit', 'develop');
    git('mv', 'old.txt', 'new.txt');
    write('new.txt', Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\nadded while merging\n');
    mergeSha = commit('merge develop, renaming old.txt');
  });
  afterAll(() => {
    rmSync(r3.dir, { recursive: true, force: true });
    rmSync(dir3, { recursive: true, force: true });
  });

  it('lists it as a rename and diffs it as one when given oldPath', async () => {
    const repo3 = join(realpathSync(r3.dir), '.git');
    const list = (await h3.mergeCommitDiff({ repo: repo3, commit: mergeSha })) as { files: FileChange[] };
    expect(list.files.map((f) => [f.status, f.oldPath, f.path])).toEqual([['R', 'old.txt', 'new.txt']]);
    const r = (await h3.mergeCommitDiff({ repo: repo3, commit: mergeSha, path: 'new.txt', oldPath: 'old.txt' })) as FileDiffResult;
    expect(r.kind).toBe('diff');
    if (r.kind !== 'diff') return;
    expect(r.text).toContain('rename from old.txt');
    expect(r.text).toContain('+added while merging');
    expect(r.text).not.toContain('new file mode');
    expect(r.text).not.toContain('+line 1\n');
  });
});

describe('listBranches', () => {
  it('lists branches, the current branch, and a null originHead without a remote', async () => {
    const r = (await h.listBranches({ repo: repoId })) as BranchList;
    const names = r.branches.map((b) => b.name);
    expect(names).toContain('develop');
    expect(names).toContain('feature/TXT-1');
    expect(r.current).toBe('feature/TXT-1');
    expect(r.originHead).toBeNull();
  });
  it('reports origin/HEAD once a remote is fetched', async () => {
    const bare = join(work, 'bare.git');
    rawGit(work, ['clone', '-q', '--bare', repo.dir, bare]);
    repo.git('remote', 'add', 'origin', bare);
    repo.git('fetch', '-q', 'origin');
    repo.git('remote', 'set-head', 'origin', 'develop');
    const r = (await h.listBranches({ repo: repoId })) as BranchList;
    expect(r.originHead).toBe('origin/develop');
    expect(r.branches.some((b) => b.name === 'origin/develop' && b.kind === 'remote')).toBe(true);
    expect(r.branches.some((b) => b.name === 'origin/HEAD')).toBe(false);
  });
  it('tags only linked worktrees, not the main working copy', async () => {
    const wt = join(work, 'wt-linked');
    repo.git('worktree', 'add', '-q', '-b', 'wt-linked', wt, 'develop');
    try {
      const r = (await h.listBranches({ repo: repoId })) as BranchList;
      const byName = (n: string) => r.branches.find((b) => b.name === n)!;
      expect(byName('feature/TXT-1').worktreePath).toBeNull(); // checked out in the main working copy
      expect(byName('wt-linked').worktreePath).not.toBeNull();
      expect(realpathSync(byName('wt-linked').worktreePath!)).toBe(realpathSync(wt));
      expect(byName('develop').worktreePath).toBeNull();
    } finally {
      repo.git('worktree', 'remove', '--force', wt);
      repo.git('branch', '-q', '-D', 'wt-linked');
    }
  });
  it('reports current: null on a detached HEAD', async () => {
    repo.git('checkout', '-q', '--detach', 'HEAD');
    try {
      expect(((await h.listBranches({ repo: repoId })) as BranchList).current).toBeNull();
    } finally {
      repo.git('checkout', '-q', 'feature/TXT-1');
    }
  });
});

describe('listWorktrees', () => {
  let wtRepo: TestRepo;
  let wtWork: string;
  let wtRepoId: string;
  let wh: Handlers;
  let featurePath: string;
  let gonePath: string;
  let goneHead: string;
  let featureHead: string;
  const later = { ...fixtureEnv(), GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2030-01-01T00:00:00Z' };
  const inFeature = (...args: string[]): string =>
    execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: featurePath, encoding: 'utf8', env: later, stdio: ['ignore', 'pipe', 'pipe'] });

  beforeAll(async () => {
    wtRepo = await makeRepo();
    wtWork = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-wtlist-')));
    const realDir = realpathSync(wtRepo.dir);
    wtRepoId = join(realDir, '.git');
    const cfg = join(wtWork, 'config.json');
    saveConfig(cfg, { roots: [realDir], gitPath: 'git' });
    wh = createHandlers({ configFile: cfg });

    wtRepo.write('a.txt', 'a\n');
    wtRepo.write('b.txt', 'b\n');
    const base = wtRepo.commit('base');
    featurePath = join(wtWork, 'feature-wt');
    wtRepo.git('worktree', 'add', '-q', '-b', 'feature', featurePath, base);
    writeFileSync(join(featurePath, 'f1.txt'), '1\n');
    inFeature('add', '-A');
    inFeature('commit', '-q', '-m', 'f1');
    writeFileSync(join(featurePath, 'f2.txt'), '2\n');
    inFeature('add', '-A');
    inFeature('commit', '-q', '-m', 'f2');
    featureHead = inFeature('rev-parse', 'HEAD').trim();
    writeFileSync(join(featurePath, 'a.txt'), 'modified\n');
    gonePath = join(wtWork, 'gone-wt');
    wtRepo.git('worktree', 'add', '-q', '-b', 'gone', gonePath, base);
    goneHead = base;
    rmSync(gonePath, { recursive: true, force: true });
    // Sort fixtures: git lists these two before `feature-wt` (by folder name) although one is newer and one is unknown.
    const newestPath = join(wtWork, 'aaa-newest');
    wtRepo.git('worktree', 'add', '-q', '-b', 'newest', newestPath, base);
    writeFileSync(join(newestPath, 'n.txt'), 'n\n');
    execFileSync('git', ['add', '-A'], { timeout: GIT_TIMEOUT_MS, cwd: newestPath, env: later });
    execFileSync('git', ['commit', '-q', '-m', 'n'], { timeout: GIT_TIMEOUT_MS, cwd: newestPath, env: { ...later, GIT_COMMITTER_DATE: '2031-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2031-01-01T00:00:00Z' } });
    // Unborn branch (head null). `worktree add --orphan` needs git 2.42; this works on the 2.36 baseline.
    const unbornPath = join(wtWork, 'bbb-unborn');
    wtRepo.git('worktree', 'add', '-q', '--detach', unbornPath, base);
    execFileSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/unborn'], { timeout: GIT_TIMEOUT_MS, cwd: unbornPath, env: fixtureEnv() });
  });
  afterAll(() => {
    rmSync(wtRepo.dir, { recursive: true, force: true });
    rmSync(wtWork, { recursive: true, force: true });
  });

  const list = (params: object = {}) => wh.listWorktrees({ repo: wtRepoId, ...params }) as Promise<Worktree[]>;

  it('lists the main copy first, then by last commit time newest first, unknown times last', async () => {
    const wts = await list({ base: 'develop' });
    expect(wts).toHaveLength(5);
    expect(wts[0].isMain).toBe(true);
    expect(realpathSync(wts[0].path)).toBe(realpathSync(wtRepo.dir));
    expect(wts.slice(1).every((w) => !w.isMain)).toBe(true);
    // git lists linked worktrees by folder name: aaa-newest, bbb-unborn, feature-wt, gone-wt. Time order differs:
    // aaa-newest (2031), feature (2030), gone (base commit, older), then bbb-unborn (no commits: null time).
    expect(wts.map((w) => w.branch)).toEqual(['develop', 'newest', 'feature', 'gone', 'unborn']);
    expect(wts[4]).toMatchObject({ head: null, lastCommitTime: null, ahead: null, behind: null });
    const times = wts.slice(1, 4).map((w) => w.lastCommitTime!);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('reports ahead/behind, changed files and commit time for a linked worktree', async () => {
    const f = (await list({ base: 'develop' })).find((w) => w.branch === 'feature')!;
    expect(f).toMatchObject({
      isMain: false, head: featureHead, ahead: 2, behind: 0, changedFiles: 1,
      locked: false, lockReason: null, prunable: false, missing: false,
      lastCommitTime: Date.parse('2030-01-01T00:00:00Z') / 1000,
    });
    expect(realpathSync(f.path)).toBe(realpathSync(featurePath));
  });

  it('counts behind when the base has moved on', async () => {
    wtRepo.write('moved.txt', 'm\n');
    wtRepo.commit('develop moves');
    try {
      const f = (await list({ base: 'develop' })).find((w) => w.branch === 'feature')!;
      expect([f.ahead, f.behind]).toEqual([2, 1]);
    } finally {
      wtRepo.git('reset', '-q', '--hard', 'HEAD~1');
    }
  });

  it('marks a worktree whose folder was deleted as missing and prunable, without failing the call', async () => {
    expect(existsSync(gonePath)).toBe(false);
    const g = (await list({ base: 'develop' })).find((w) => w.branch === 'gone')!;
    expect(g).toMatchObject({ missing: true, prunable: true, changedFiles: null, head: goneHead, isMain: false });
    expect(g.lastCommitTime).toEqual(expect.any(Number));
  });

  it('gives null ahead/behind without a base', async () => {
    for (const w of await list()) {
      expect(w.ahead).toBeNull();
      expect(w.behind).toBeNull();
    }
    const f = (await list()).find((w) => w.branch === 'feature')!;
    expect(f.changedFiles).toBe(1);
  });

  it('rejects a bad base with BAD_REF', async () => {
    expect(await code(list({ base: 'no-such-branch' }))).toBe('BAD_REF');
    expect(await code(list({ base: '--output=x' }))).toBe('BAD_REF');
  });

  it('gives null ahead/behind when the histories are unrelated', async () => {
    const orphan = join(wtWork, 'orphan-wt');
    wtRepo.git('worktree', 'add', '-q', '--detach', orphan, 'develop');
    const run = (...args: string[]) => execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: orphan, env: fixtureEnv(), stdio: 'ignore' });
    try {
      run('checkout', '-q', '--orphan', 'unrelated');
      run('rm', '-rfq', '.');
      writeFileSync(join(orphan, 'o.txt'), 'o\n');
      run('add', '-A');
      run('commit', '-q', '-m', 'orphan root');
      const o = (await list({ base: 'develop' })).find((w) => w.branch === 'unrelated')!;
      expect(o.head).toMatch(/^[0-9a-f]{40}$/);
      expect(o.lastCommitTime).toEqual(expect.any(Number));
      expect(o.ahead).toBeNull();
      expect(o.behind).toBeNull();
      expect(o.changedFiles).toBe(0);
    } finally {
      wtRepo.git('worktree', 'remove', '--force', orphan);
      wtRepo.git('branch', '-q', '-D', 'unrelated');
    }
  });

  it('shows a detached worktree with no branch', async () => {
    const det = join(wtWork, 'detached-wt');
    wtRepo.git('worktree', 'add', '-q', '--detach', det, 'develop');
    try {
      const d = (await list({ base: 'develop' })).find((w) => realpathSync(w.path) === realpathSync(det))!;
      expect(d).toMatchObject({ branch: null, ahead: 0, behind: 0, changedFiles: 0 });
      expect(d.head).toMatch(/^[0-9a-f]{40}$/);
    } finally {
      wtRepo.git('worktree', 'remove', '--force', det);
    }
  });

  it('rejects a missing repo parameter', async () => {
    expect(await code(wh.listWorktrees({}))).toBe('BAD_PARAMS');
  });
});

describe('compareSummary: worktree', () => {
  const ZERO = '0'.repeat(40);
  let wRepo: TestRepo;
  let wWork: string;
  let wRepoId: string;
  let wh: Handlers;
  let wt: string; // linked worktree on `feature`
  let det: string; // detached worktree at the feature commit
  let featureSha: string;
  let sum: CompareSummary;
  const inWt = (...args: string[]): string =>
    execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: wt, encoding: 'utf8', env: fixtureEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const onDisk = (rel: string, text: string | Buffer) => {
    mkdirSync(dirname(join(wt, rel)), { recursive: true });
    writeFileSync(join(wt, rel), text);
  };
  const byPath = (s: CompareSummary) => new Map(s.files.map((f) => [f.path, f]));
  const call = (params: object) => wh.compareSummary({ repo: wRepoId, base: 'develop', ...params });

  beforeAll(async () => {
    wRepo = await makeRepo();
    wWork = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-wtsum-')));
    const realDir = realpathSync(wRepo.dir);
    wRepoId = join(realDir, '.git');
    const cfg = join(wWork, 'config.json');
    saveConfig(cfg, { roots: [realDir], gitPath: 'git' });
    wh = createHandlers({ configFile: cfg });

    for (const f of ['a-kept.txt', 'edit-branch.txt', 'gone.txt', 'rev.txt', 'stat.txt', 'untouched.txt']) {
      wRepo.write(f, `${f}\n`);
    }
    const base = wRepo.commit('base');
    wt = join(wWork, 'feature-wt');
    wRepo.git('worktree', 'add', '-q', '-b', 'feature', wt, base);
    for (const f of ['a-kept.txt', 'edit-branch.txt', 'gone.txt', 'rev.txt']) onDisk(f, `${f}\nbranch\n`);
    onDisk('added.txt', 'added\n');
    inWt('add', '-A');
    inWt('commit', '-q', '-m', 'feature work');
    featureSha = inWt('rev-parse', 'HEAD').trim();
    det = join(wWork, 'detached-wt');
    wRepo.git('worktree', 'add', '-q', '--detach', det, featureSha);

    // Stat-only changes (same bytes, future mtime); `a-kept.txt` sorts before the real edits.
    const future = new Date(Date.now() + 120_000);
    utimesSync(join(wt, 'a-kept.txt'), future, future);
    utimesSync(join(wt, 'stat.txt'), future, future);
    onDisk('edit-branch.txt', 'edit-branch.txt\nbranch\ndisk\n'); // committed on branch, edited again
    onDisk('untouched.txt', 'untouched.txt\ndisk\n'); // branch didn't touch it
    onDisk('rev.txt', 'rev.txt\n'); // back to merge-base content
    rmSync(join(wt, 'gone.txt')); // branch changed it, deleted on disk
    rmSync(join(wt, 'added.txt')); // branch added it, deleted on disk
    onDisk(SPACE_FILE, 'spaced\nline'); // no trailing newline: 2 lines
    onDisk('big.log', 'x'.repeat(99) + '\n'.repeat(1) + 'y'.repeat(1_000_000)); // text, over TOO_LARGE_BYTES
    onDisk('blob.bin', Buffer.from([0x61, 0x00, 0x62, 0x0a]));
    onDisk('empty.txt', '');
    symlinkSync('/etc/hosts', join(wt, 'outside-link'));
    mkdirSync(join(wt, 'nested'));
    execFileSync('git', ['init', '-q'], { timeout: GIT_TIMEOUT_MS, cwd: join(wt, 'nested'), env: fixtureEnv() });
    writeFileSync(join(wt, 'nested', 'n.txt'), 'n\n');

    sum = (await call({ compare: 'feature', worktreePath: wt })) as CompareSummary;
  });
  afterAll(() => {
    rmSync(wRepo.dir, { recursive: true, force: true });
    rmSync(wWork, { recursive: true, force: true });
  });

  it('echoes the real worktree path and keeps the committed commits list', async () => {
    const committed = (await call({ compare: 'feature' })) as CompareSummary;
    expect('worktreePath' in committed).toBe(false);
    expect(sum.worktreePath).toBe(realpathSync(wt));
    expect(sum.commits).toEqual(committed.commits);
    expect([sum.mergeBase, sum.baseSha, sum.compareSha]).toEqual([committed.mergeBase, committed.baseSha, committed.compareSha]);
  });

  it('lists exactly the committed, uncommitted, reverted and untracked files', () => {
    expect(sum.files.map((f) => f.path).sort()).toEqual([
      SPACE_FILE, 'a-kept.txt', 'added.txt', 'big.log', 'blob.bin', 'edit-branch.txt', 'empty.txt', 'gone.txt',
      'outside-link', 'rev.txt', 'untouched.txt',
    ].sort());
  });

  it('marks edits on top of the branch, and edits to files the branch did not touch, as modified', () => {
    const f = byPath(sum);
    expect(f.get('edit-branch.txt')).toMatchObject({ status: 'M', additions: 2, deletions: 0, uncommitted: 'modified' });
    expect(f.get('untouched.txt')).toMatchObject({ status: 'M', additions: 1, deletions: 0, uncommitted: 'modified' });
    expect(f.get('edit-branch.txt')!.oldBlob).toBe(wRepo.git('rev-parse', 'develop:edit-branch.txt').trim());
  });

  it('gives on-disk files their git hash-object blob', () => {
    const f = byPath(sum);
    for (const p of ['edit-branch.txt', 'untouched.txt', SPACE_FILE, 'big.log', 'blob.bin', 'empty.txt']) {
      expect(f.get(p)!.newBlob).toBe(inWt('hash-object', '--no-filters', '--', p).trim());
    }
  });

  it('lists a file whose uncommitted edit undoes the branch change as reverted, counted from the uncommitted diff', () => {
    expect(byPath(sum).get('rev.txt')).toEqual({
      path: 'rev.txt', oldPath: null, status: 'M', additions: 0, deletions: 1, uncommitted: 'reverted',
      oldBlob: inWt('rev-parse', 'feature:rev.txt').trim(), newBlob: inWt('hash-object', '--no-filters', 'rev.txt').trim(),
    });
  });

  it('keeps deleted-on-disk files with an all-zero newBlob', () => {
    const f = byPath(sum);
    expect(f.get('gone.txt')).toMatchObject({ status: 'D', deletions: 1, newBlob: ZERO, uncommitted: 'modified' });
    expect(f.get('added.txt')).toMatchObject({ status: 'D', deletions: 1, newBlob: ZERO, uncommitted: 'reverted' });
  });

  it('ignores stat-only changes (same bytes, newer mtime)', () => {
    const f = byPath(sum);
    expect(f.has('stat.txt')).toBe(false);
    const kept = f.get('a-kept.txt')!;
    expect(kept).toMatchObject({ status: 'M', additions: 1, deletions: 0 });
    expect('uncommitted' in kept).toBe(false);
    expect(kept.newBlob).toBe(inWt('rev-parse', 'feature:a-kept.txt').trim());
  });

  it('lists untracked files literally as added, with line counts or null for binary and too-large files', () => {
    const f = byPath(sum);
    const untracked = { status: 'A', oldPath: null, oldBlob: ZERO, deletions: 0, uncommitted: 'untracked' };
    expect(f.get(SPACE_FILE)).toMatchObject({ ...untracked, path: SPACE_FILE, additions: 2 });
    expect(f.get('empty.txt')).toMatchObject({ ...untracked, additions: 0 });
    expect(f.get('blob.bin')).toMatchObject({ ...untracked, additions: null });
    expect(f.get('big.log')).toMatchObject({ ...untracked, additions: null });
  });

  it('hashes an untracked symlink as its link text, never reading the target', () => {
    const link = byPath(sum).get('outside-link')!;
    const linkBlob = execFileSync('git', ['hash-object', '--stdin'], { timeout: GIT_TIMEOUT_MS, input: '/etc/hosts', encoding: 'utf8' }).trim();
    expect(link).toMatchObject({ status: 'A', uncommitted: 'untracked', additions: 1, deletions: 0, newBlob: linkBlob });
  });

  it('diffs and reads a symlink pointing outside as its link text, never the target', async () => {
    const wt2 = { repo: wRepoId, worktreePath: wt, compare: 'feature' };
    const d = (await wh.fileDiff({ ...wt2, from: featureSha, to: 'WORKTREE', path: 'outside-link', untracked: true })) as FileDiffResult;
    if (d.kind !== 'diff') throw new Error('expected diff');
    expect(d.text).toContain('new file mode 120000');
    expect(d.text.split('\n').filter((l) => /^[+-](?![+-])/.test(l))).toEqual(['+/etc/hosts']);
    expect(await wh.fileContent({ ...wt2, rev: 'WORKTREE', path: 'outside-link' })).toEqual({ text: '/etc/hosts' });
  });

  it('accepts a detached worktree compared by its full sha', async () => {
    writeFileSync(join(det, 'untouched.txt'), 'untouched.txt\ndetached\n');
    const d = (await call({ compare: featureSha, worktreePath: det })) as CompareSummary;
    expect(d.worktreePath).toBe(realpathSync(det));
    expect(byPath(d).get('untouched.txt')).toMatchObject({ uncommitted: 'modified', additions: 1 });
    expect(byPath(d).get('rev.txt')).not.toHaveProperty('uncommitted');
  });

  it('survives files vanishing between listing and hashing: untracked ones drop out, tracked ones read as deleted', async () => {
    const raceWt = join(wWork, 'race-wt');
    wRepo.git('worktree', 'add', '-q', '--detach', raceWt, featureSha);
    writeFileSync(join(raceWt, 'rev.txt'), 'rev.txt\nbranch\nedited\n');
    writeFileSync(join(raceWt, 'race-new.txt'), 'n\n');
    const script = join(wWork, 'racing-git.sh');
    const victims = ['rev.txt', 'race-new.txt'].map((f) => `'${join(raceWt, f)}'`).join(' ');
    writeFileSync(script, `#!/bin/sh\nfor a; do [ "$a" = hash-object ] && rm -f ${victims}; done\nexec git "$@"\n`);
    chmodSync(script, 0o755);
    const cfg = join(wWork, 'racing-config.json');
    saveConfig(cfg, { roots: [realpathSync(wRepo.dir)], gitPath: script });
    const racing = createHandlers({ configFile: cfg });
    const r = (await racing.compareSummary({ repo: wRepoId, base: 'develop', compare: featureSha, worktreePath: raceWt })) as CompareSummary;
    const f = byPath(r);
    expect(f.has('race-new.txt')).toBe(false);
    expect(f.get('rev.txt')).toMatchObject({ uncommitted: 'modified', newBlob: ZERO });
  });

  it('lists an unreadable untracked file with null additions and an all-zero newBlob instead of failing', async () => {
    const permWt = join(wWork, 'perm-wt');
    wRepo.git('worktree', 'add', '-q', '--detach', permWt, featureSha);
    writeFileSync(join(permWt, 'locked.txt'), 'secret\n');
    writeFileSync(join(permWt, 'ok.txt'), 'ok\n');
    chmodSync(join(permWt, 'locked.txt'), 0o000);
    try {
      const f = byPath((await call({ compare: featureSha, worktreePath: permWt })) as CompareSummary);
      expect(f.get('locked.txt')).toMatchObject({ status: 'A', uncommitted: 'untracked', additions: null, newBlob: ZERO });
      expect(f.get('ok.txt')).toMatchObject({ uncommitted: 'untracked', additions: 1 });
      expect(f.get('ok.txt')!.newBlob).not.toBe(ZERO);
    } finally {
      chmodSync(join(permWt, 'locked.txt'), 0o644);
    }
  });

  it('refuses more than 3,000 uncommitted + untracked files with GIT_FAILED, before hashing or reading any', async () => {
    const manyWt = join(wWork, 'many-wt');
    wRepo.git('worktree', 'add', '-q', '--detach', manyWt, featureSha);
    writeFileSync(join(manyWt, 'rev.txt'), 'rev.txt\nbranch\nedited\n'); // 1 tracked edit
    mkdirSync(join(manyWt, 'node_modules'));
    for (let i = 0; i < 2999; i++) writeFileSync(join(manyWt, 'node_modules', `f${i}.js`), `${i}\n`);
    const log = join(wWork, 'many-git.log');
    const script = join(wWork, 'logging-git.sh');
    writeFileSync(script, `#!/bin/sh\necho "$*" >> '${log}'\nexec git "$@"\n`);
    chmodSync(script, 0o755);
    const cfg = join(wWork, 'logging-config.json');
    saveConfig(cfg, { roots: [realpathSync(wRepo.dir)], gitPath: script });
    const logging = createHandlers({ configFile: cfg });
    const params = { repo: wRepoId, base: 'develop', compare: featureSha, worktreePath: manyWt };
    // 1 + 2,999 = 3,000: still included.
    const ok = (await logging.compareSummary(params)) as CompareSummary;
    expect(ok.files.filter((f) => f.uncommitted === 'untracked')).toHaveLength(2999);
    // One more is too many.
    writeFileSync(join(manyWt, 'node_modules', 'one-more.js'), 'x\n');
    rmSync(log, { force: true });
    const err = await logging.compareSummary(params).catch((e) => e);
    expect(err).toBeInstanceOf(HostError);
    expect(err.code).toBe('GIT_FAILED');
    expect(err.message).toBe('3001 changed files in the worktree: too many to include (check .gitignore)');
    expect(readFileSync(log, 'utf8')).not.toContain('hash-object');
  }, 60_000);

  it('keeps committed submodule pointer changes (gitlinks), untagged, when uncommitted changes are included', async () => {
    const subRepo = await makeRepo();
    try {
      const realDir = realpathSync(subRepo.dir);
      const cfg = join(wWork, 'sub-config.json');
      saveConfig(cfg, { roots: [realDir], gitPath: 'git' });
      const sh = createHandlers({ configFile: cfg });
      subRepo.write('a.txt', 'a\n');
      const base = subRepo.commit('base');
      // A gitlink needs no real submodule: point it at any commit, then bump it on the branch.
      subRepo.git('update-index', '--add', '--cacheinfo', `160000,${base},sub`);
      subRepo.git('commit', '-q', '-m', 'add sub');
      const subWt = join(wWork, 'gitlink-wt');
      subRepo.git('worktree', 'add', '-q', '-b', 'bump', subWt, 'develop');
      const inSub = (...args: string[]) =>
        execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: subWt, encoding: 'utf8', env: fixtureEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      const other = inSub('commit-tree', EMPTY_TREE, '-m', 'other').trim();
      inSub('update-index', '--cacheinfo', `160000,${other},sub`);
      inSub('commit', '-q', '-m', 'bump sub');
      writeFileSync(join(subWt, 'a.txt'), 'a\nedited\n');
      const params = { repo: join(realDir, '.git'), base: 'develop', compare: 'bump' };
      const committed = (await sh.compareSummary(params)) as CompareSummary;
      const withWt = (await sh.compareSummary({ ...params, worktreePath: subWt })) as CompareSummary;
      const sub = committed.files.find((f) => f.path === 'sub')!;
      expect(sub).toMatchObject({ status: 'M', oldBlob: base, newBlob: other });
      expect(byPath(withWt).get('sub')).toEqual(sub);
      expect(byPath(withWt).get('a.txt')).toMatchObject({ uncommitted: 'modified' });
    } finally {
      rmSync(subRepo.dir, { recursive: true, force: true });
    }
  });

  it('rejects a worktree compared by a sha it has since committed past (BAD_PARAMS)', async () => {
    const movedWt = join(wWork, 'moved-wt');
    wRepo.git('worktree', 'add', '-q', '-b', 'moving', movedWt, featureSha);
    const params = { repo: wRepoId, worktreePath: movedWt, compare: featureSha };
    writeFileSync(join(movedWt, 'rev.txt'), 'rev.txt\nbranch\nlater\n');
    expect(await wh.fileContent({ ...params, rev: 'WORKTREE', path: 'rev.txt' })).toEqual({ text: 'rev.txt\nbranch\nlater\n' });
    execFileSync('git', ['commit', '-q', '-am', 'later'], { timeout: GIT_TIMEOUT_MS, cwd: movedWt, env: fixtureEnv(), stdio: 'ignore' });
    expect(await code(wh.fileContent({ ...params, rev: 'WORKTREE', path: 'rev.txt' }))).toBe('BAD_PARAMS');
    expect(await code(wh.fileDiff({ ...params, from: featureSha, to: 'WORKTREE', path: 'rev.txt' }))).toBe('BAD_PARAMS');
  });

  it('rejects a worktree that does not have the compare ref checked out, or is not a worktree', async () => {
    expect(await code(call({ compare: 'feature', worktreePath: wRepo.dir }))).toBe('BAD_PARAMS'); // HEAD is develop
    expect(await code(call({ compare: 'feature', worktreePath: '/tmp' }))).toBe('BAD_PARAMS');
    expect(await code(call({ compare: 'feature', worktreePath: 'relative/wt' }))).toBe('BAD_PARAMS');
    expect(await code(call({ compare: 'feature', worktreePath: 42 }))).toBe('BAD_PARAMS');
  });
});

describe('worktree files', () => {
  let wRepo: TestRepo;
  let wWork: string;
  let wRepoId: string;
  let wh: Handlers;
  let wt: string; // linked worktree on `feature`
  let baseSha: string; // the merge base with develop
  let featureSha: string;
  const SPACE_QUOTED = '"b/dir with space/we[ird] \\303\\274.txt"'; // how git writes SPACE_FILE in a header
  const SECRET = 'TOP-SECRET-BYTES'; // content of files outside the worktree: must never be returned
  /** Untracked files whose patch must match `git diff --no-index` byte for byte. */
  const PARITY: Array<[string, string | Buffer]> = [
    ['plain.txt', 'one\ntwo\n'],
    ['one.txt', 'single\n'],
    ['nonl.txt', 'a\nb'],
    ['empty.txt', ''],
    ['run.sh', '#!/bin/sh\necho hi\n'],
    ['bin2.dat', Buffer.from([0x61, 0x00, 0x62, 0x0a])],
    ['q"t\\b\tx.txt', 'quoted\n'],
    ['sp ace.txt', 'space\n'],
    [SPACE_FILE, 'spaced\n'],
  ];
  const onDisk = (rel: string, text: string | Buffer) => {
    mkdirSync(dirname(join(wt, rel)), { recursive: true });
    writeFileSync(join(wt, rel), text);
  };
  const inWt = (...args: string[]): string =>
    execFileSync('git', args, { timeout: GIT_TIMEOUT_MS, cwd: wt, encoding: 'utf8', env: fixtureEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const diff = (params: object) => wh.fileDiff({ repo: wRepoId, from: baseSha, to: 'WORKTREE', worktreePath: wt, compare: 'feature', ...params });
  const content = (params: object) => wh.fileContent({ repo: wRepoId, rev: 'WORKTREE', worktreePath: wt, compare: 'feature', ...params });
  const text = async (params: object): Promise<string> => {
    const r = (await diff(params)) as FileDiffResult;
    if (r.kind !== 'diff') throw new Error(`expected a diff, got ${JSON.stringify(r)}`);
    return r.text;
  };
  /** Every chunk of an allowLarge diff, joined. */
  const wholeDiff = async (params: object): Promise<string> => {
    const pieces: string[] = [];
    for (let chunk: number | null = 0; chunk !== null; ) {
      const r = (await diff({ ...params, allowLarge: true, chunk })) as FileDiffResult;
      if (r.kind !== 'diff') throw new Error('expected diff');
      pieces.push(r.text);
      chunk = r.nextChunk;
    }
    return pieces.join('');
  };

  beforeAll(async () => {
    wRepo = await makeRepo();
    wWork = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-wtfiles-')));
    const realDir = realpathSync(wRepo.dir);
    wRepoId = join(realDir, '.git');
    const cfg = join(wWork, 'config.json');
    saveConfig(cfg, { roots: [realDir], gitPath: 'git' });
    wh = createHandlers({ configFile: cfg });

    for (const f of ['mod.txt', 'gone.txt', 'old.txt', 'big.txt']) wRepo.write(f, `${f}\n`);
    symlinkSync('mod.txt', join(wRepo.dir, 'tlink')); // tracked symlink, repointed outside on disk below
    baseSha = wRepo.commit('base');
    wt = join(wWork, 'feature-wt');
    wRepo.git('worktree', 'add', '-q', '-b', 'feature', wt, baseSha);
    onDisk('mod.txt', 'mod.txt\ncommitted\n');
    onDisk('gone.txt', 'gone.txt\ncommitted\n');
    inWt('mv', 'old.txt', 'renamed.txt');
    inWt('add', '-A');
    inWt('commit', '-q', '-m', 'feature work');
    featureSha = inWt('rev-parse', 'HEAD').trim();

    onDisk('mod.txt', 'mod.txt\ncommitted\nuncommitted\n');
    rmSync(join(wt, 'gone.txt'));
    onDisk(SPACE_FILE, 'spaced\n');
    onDisk('bin.dat', Buffer.from([0x61, 0x00, 0x62]));
    onDisk('huge.txt', 'h'.repeat(950_000) + '\n');
    onDisk('adir/inner.txt', 'inner\n');
    writeFileSync(join(wWork, 'secret.txt'), `${SECRET}\n`); // outside the worktree
    writeFileSync(join(wWork, 'x'), `${SECRET}\n`); // `../x` from the worktree
    mkdirSync(join(wWork, 'outside-dir'));
    writeFileSync(join(wWork, 'outside-dir', 'f.txt'), `${SECRET}\n`);
    writeFileSync(join(wWork, 'outside-dir', 'null'), `${SECRET}\n`); // what `diff --no-index /dev/null outdir` would read
    for (const [rel, data] of PARITY) onDisk(rel, data);
    chmodSync(join(wt, 'run.sh'), 0o755);
    symlinkSync(join(wWork, 'secret.txt'), join(wt, 'out'));
    symlinkSync('mod.txt', join(wt, 'in-link'));
    symlinkSync('nowhere.txt', join(wt, 'dangling'));
    symlinkSync(join(wWork, 'outside-dir'), join(wt, 'outdir')); // a folder pointing outside
    rmSync(join(wt, 'tlink'));
    symlinkSync(join(wWork, 'secret.txt'), join(wt, 'tlink'));
    onDisk('.gitignore', '.env\n'); // untracked itself, so listed
    onDisk('.env', `${SECRET}\n`); // ignored: never part of the working copy as git sees it
    onDisk('.github/ci.yml', 'ci\n');
    wRepo.write('.env', `${SECRET}\n`); // the main copy (develop): its .git is a real folder
    wRepo.write('.gitignore', '.env\n');
  });
  afterAll(() => {
    rmSync(wRepo.dir, { recursive: true, force: true });
    rmSync(wWork, { recursive: true, force: true });
  });

  describe('fileDiff: worktree', () => {
    it('diffs a tracked file from the merge base (committed + uncommitted) or from compareSha (uncommitted only)', async () => {
      const all = await text({ path: 'mod.txt' });
      expect(all.startsWith('diff --git a/mod.txt b/mod.txt')).toBe(true);
      expect(all).toContain('+committed\n');
      expect(all).toContain('+uncommitted\n');
      const mine = await text({ from: featureSha, path: 'mod.txt' });
      expect(mine).toContain('+uncommitted\n');
      expect(mine).not.toContain('+committed\n');
    });

    it('diffs an untracked file as a whole-file add, with the same header a tracked add would have', async () => {
      const t = await text({ path: SPACE_FILE, untracked: true });
      const a = SPACE_QUOTED.replace('"b/', '"a/');
      expect(t.startsWith(`diff --git ${a} ${SPACE_QUOTED}\nnew file mode 100644\n`)).toBe(true);
      expect(t).toContain(`--- /dev/null\n+++ ${SPACE_QUOTED}`);
      expect(t).toContain('@@ -0,0 +1 @@\n+spaced\n');
    });

    it('diffs an untracked symlink as its link text', async () => {
      const t = await text({ path: 'in-link', untracked: true });
      expect(t).toContain('new file mode 120000');
      expect(t).toContain('+++ b/in-link\n@@ -0,0 +1 @@\n+mod.txt\n');
    });

    it('diffs symlinks pointing outside or nowhere as their link text, never the target (tracked and untracked)', async () => {
      const added = (t: string) => t.split('\n').filter((l) => /^[+-](?![+-])/.test(l));
      const out = await text({ path: 'out', untracked: true });
      expect(added(out)).toEqual([`+${join(wWork, 'secret.txt')}`]);
      expect(await text({ path: 'dangling', untracked: true })).toContain('new file mode 120000');
      expect(added(await text({ path: 'dangling', untracked: true }))).toEqual(['+nowhere.txt']);
      const tracked = await text({ from: featureSha, path: 'tlink' });
      expect(added(tracked)).toEqual(['-mod.txt', `+${join(wWork, 'secret.txt')}`]);
      for (const t of [out, tracked]) expect(t).not.toContain(SECRET);
    });

    it('matches git diff --no-index byte for byte for untracked files', async () => {
      const ref = join(wWork, 'parity-ref'); // a separate repo outside the worktree under test
      mkdirSync(ref);
      rawGit(ref, ['init', '-q']);
      for (const [rel, data] of PARITY) {
        mkdirSync(dirname(join(ref, rel)), { recursive: true });
        writeFileSync(join(ref, rel), data);
      }
      chmodSync(join(ref, 'run.sh'), 0o755);
      for (const [rel] of PARITY) {
        const r = spawnSync('git', ['diff', '--no-index', '--unified=3', ...DIFF_FLAGS, '--', '/dev/null', rel], { timeout: GIT_TIMEOUT_MS, cwd: ref, env: fixtureEnv() });
        expect(r.status).toBe(1);
        expect(await text({ path: rel, untracked: true })).toBe(r.stdout.toString('utf8'));
      }
    }, 60_000); // many handler calls: slow on a loaded machine

    it('diffs an untracked symlink to an outside folder as its link text, never reading through it', async () => {
      const t = await text({ path: 'outdir', untracked: true });
      expect(t).toContain('new file mode 120000');
      expect(t.split('\n').filter((l) => /^[+-](?![+-])/.test(l))).toEqual([`+${join(wWork, 'outside-dir')}`]);
      expect(t).not.toContain(SECRET);
      expect(await content({ path: 'outdir' })).toEqual({ text: join(wWork, 'outside-dir') });
    });

    it('rejects empty and . segments and a trailing slash', async () => {
      for (const path of ['.', 'adir/', 'outdir/', 'adir//inner.txt', './mod.txt', 'adir/./inner.txt']) {
        expect(await code(diff({ path }))).toBe('BAD_PARAMS');
        expect(await code(diff({ path, untracked: true }))).toBe('BAD_PARAMS');
        expect(await code(content({ path }))).toBe('BAD_PARAMS');
      }
    }, 60_000); // many handler calls: slow on a loaded machine

    it('shows a tracked file deleted on disk as deleted', async () => {
      const t = await text({ from: featureSha, path: 'gone.txt' });
      expect(t).toContain('deleted file mode 100644');
      expect(t).toContain('-gone.txt\n-committed\n');
    });

    it('pairs a committed rename through oldPath, which is not on disk', async () => {
      const t = await text({ path: 'renamed.txt', oldPath: 'old.txt' });
      expect(t).toContain('rename from old.txt\nrename to renamed.txt');
    });

    // Each runs ~1 MB diffs: slow on a loaded machine.
    it.each([
      ['tracked', { path: 'big.txt' }],
      ['untracked', { path: 'huge.txt', untracked: true }],
    ])('re-reads a large %s diff after the file is edited on disk', async (_kind, params) => {
      if (params.path === 'big.txt') onDisk('big.txt', 'b'.repeat(950_000) + '\n');
      const first = (await diff(params)) as FileDiffResult;
      expect(first.kind).toBe('tooLarge'); // so the diff is held in the large-diff cache
      expect(await wholeDiff(params)).not.toContain('+edited again');
      writeFileSync(join(wt, params.path), `${'z'.repeat(950_000)}\nedited again\n`);
      expect(await wholeDiff(params)).toContain('+edited again');
    }, 60_000);

    it('requires worktreePath and compare with WORKTREE, and a worktree that has compare checked out', async () => {
      const base = { repo: wRepoId, from: baseSha, to: 'WORKTREE', path: 'mod.txt' };
      expect(await code(wh.fileDiff({ ...base, compare: 'feature' }))).toBe('BAD_PARAMS');
      expect(await code(wh.fileDiff({ ...base, worktreePath: wt }))).toBe('BAD_PARAMS');
      expect(await code(wh.fileDiff({ ...base, worktreePath: wt, compare: 'develop' }))).toBe('BAD_PARAMS');
      expect(await code(wh.fileDiff({ ...base, worktreePath: wt, compare: 'feature', from: '--foo' }))).toBe('BAD_REF');
    });

    it('rejects paths outside the worktree, and untracked: true for paths git does not list as untracked', async () => {
      for (const untracked of [false, true]) {
        for (const path of ['../x', 'outdir/f.txt', 'adir/../../x']) {
          expect(await code(diff({ path, untracked }))).toBe('BAD_PARAMS');
        }
      }
      expect(await code(diff({ path: 'mod.txt', oldPath: '../x' }))).toBe('BAD_PARAMS');
      expect(await code(diff({ path: 'mod.txt', untracked: true }))).toBe('BAD_PARAMS'); // tracked
      expect(await code(diff({ path: 'adir', untracked: true }))).toBe('BAD_PARAMS'); // a directory, not a listed file
    });
  });

  it('refuses .git paths (any case) and ignored files for fileContent and fileDiff, in a linked worktree and the main copy', async () => {
    const copies = [
      { worktreePath: wt, compare: 'feature', from: baseSha },
      { worktreePath: wRepo.dir, compare: 'develop', from: baseSha },
    ];
    for (const { worktreePath, compare, from } of copies) {
      const w = { repo: wRepoId, worktreePath, compare };
      for (const path of ['.git/config', '.GIT/config', '.git', '.env']) {
        expect(await code(wh.fileContent({ ...w, rev: 'WORKTREE', path })), `${worktreePath} content ${path}`).toBe('BAD_PARAMS');
        for (const untracked of [false, true]) {
          const d = wh.fileDiff({ ...w, from, to: 'WORKTREE', path, untracked });
          expect(await code(d), `${worktreePath} diff ${path} untracked=${untracked}`).toBe('BAD_PARAMS');
        }
      }
      expect(await code(wh.fileDiff({ ...w, from, to: 'WORKTREE', path: 'mod.txt', oldPath: '.git/config' }))).toBe('BAD_PARAMS');
    }
  }, 60_000); // many handler calls: slow on a loaded machine

  describe('fileContent: worktree', () => {
    it('returns the on-disk text, read literally', async () => {
      expect(await content({ path: 'mod.txt' })).toEqual({ text: 'mod.txt\ncommitted\nuncommitted\n' });
      expect(await content({ path: SPACE_FILE })).toEqual({ text: 'spaced\n' });
    });

    it('applies the binary and size rules', async () => {
      expect(await content({ path: 'bin.dat' })).toEqual({ binary: true });
      expect(await content({ path: 'huge.txt' })).toEqual({ tooLarge: true });
    });

    it('returns a symlink inside the worktree as its link text, never reading through it', async () => {
      expect(await content({ path: 'in-link' })).toEqual({ text: 'mod.txt' });
    });

    it('returns a symlink pointing outside or nowhere as its link text, never reading the target', async () => {
      expect(await content({ path: 'out' })).toEqual({ text: join(wWork, 'secret.txt') });
      expect(await content({ path: 'tlink' })).toEqual({ text: join(wWork, 'secret.txt') });
      expect(await content({ path: 'dangling' })).toEqual({ text: 'nowhere.txt' });
    });

    it('rejects a path through a folder pointing outside, .. escapes and absolute paths', async () => {
      for (const path of ['outdir/f.txt', '../x', 'adir/../../x', join(wWork, 'secret.txt')]) {
        expect(await code(content({ path }))).toBe('BAD_PARAMS');
      }
    });

    it('fails (not BAD_PARAMS) for a file missing on disk or a directory', async () => {
      expect(await code(content({ path: 'gone.txt' }))).toBe('GIT_FAILED');
      expect(await code(content({ path: 'adir' }))).toBe('GIT_FAILED');
    });

    it('reads .gitignore and .github files, which only start with .git', async () => {
      expect(await content({ path: '.gitignore' })).toEqual({ text: '.env\n' });
      expect(await content({ path: '.github/ci.yml' })).toEqual({ text: 'ci\n' });
    });

    it('requires worktreePath and compare with WORKTREE', async () => {
      const base = { repo: wRepoId, rev: 'WORKTREE', path: 'mod.txt' };
      expect(await code(wh.fileContent({ ...base, compare: 'feature' }))).toBe('BAD_PARAMS');
      expect(await code(wh.fileContent({ ...base, worktreePath: wt }))).toBe('BAD_PARAMS');
      expect(await code(wh.fileContent({ ...base, worktreePath: wt, compare: 'develop' }))).toBe('BAD_PARAMS');
    });
  });
});

describe('fetch', () => {
  it('fetches from the remote', async () => {
    expect(await h.fetch({ repo: repoId })).toEqual({ ok: true });
  });
});

describe('roots and discovery', () => {
  let cfgFile: string;
  let dirA: string;
  beforeAll(() => {
    cfgFile = join(work, 'roots', 'config.json');
    dirA = join(work, 'rootA');
    mkdirSync(dirA, { recursive: true });
    writeFileSync(join(work, 'afile'), 'x');
  });
  it('adds, dedupes, persists and removes roots', async () => {
    const hh = createHandlers({ configFile: cfgFile });
    expect(await hh.getRoots({})).toEqual([]);
    expect(await hh.addRoot({ path: dirA })).toEqual([dirA]);
    expect(await hh.addRoot({ path: dirA })).toEqual([dirA]);
    expect(await hh.addRoot({ path: join(dirA, '..', 'rootA') })).toEqual([dirA]);
    expect(loadConfig(cfgFile).roots).toEqual([dirA]);
    expect(await hh.removeRoot({ path: dirA })).toEqual([]);
    expect(loadConfig(cfgFile).roots).toEqual([]);
  });
  it('rejects relative paths, files and missing dirs with BAD_PARAMS', async () => {
    const hh = createHandlers({ configFile: cfgFile });
    for (const path of ['relative/dir', join(work, 'afile'), join(work, 'nope'), '', 7]) {
      expect(await code(hh.addRoot({ path }))).toBe('BAD_PARAMS');
    }
    expect(await code(hh.removeRoot({}))).toBe('BAD_PARAMS');
  });
  it('discovers the fixture repo', async () => {
    const repos = (await h.discoverRepos({})) as Repo[];
    expect(repos.map((r) => r.id)).toContain(repoId);
  });
});

describe('repo errors', () => {
  it('maps a removed repo to REPO_NOT_FOUND for every repo method', async () => {
    const gone = mkdtempSync(join(tmpdir(), 'lbr-gone-'));
    const goneReal = realpathSync(gone);
    const cfg = join(work, 'gone-config.json');
    saveConfig(cfg, { roots: [goneReal], gitPath: 'git' });
    const hh = createHandlers({ configFile: cfg });
    const id = join(goneReal, 'r', '.git');
    mkdirSync(id, { recursive: true });
    rmSync(gone, { recursive: true, force: true });
    const calls: Array<[string, unknown]> = [
      ['listBranches', { repo: id }],
      ['compareSummary', { repo: id, base: 'a', compare: 'b' }],
      ['fileDiff', { repo: id, from: 'a', to: 'b', path: 'p' }],
      ['fileContent', { repo: id, rev: 'a', path: 'p' }],
      ['commitRangeSummary', { repo: id, fromCommit: 'a', toCommit: 'b' }],
      ['mergeCommitDiff', { repo: id, commit: 'a' }],
      ['fetch', { repo: id }],
    ];
    for (const [name, params] of calls) {
      expect(await code((hh as Record<string, (p: unknown) => Promise<unknown>>)[name](params)), name).toBe('REPO_NOT_FOUND');
    }
  });
  it('rejects a repo outside the roots with NOT_IN_ROOTS', async () => {
    const cfg = join(work, 'other-config.json');
    saveConfig(cfg, { roots: [work], gitPath: 'git' });
    const hh = createHandlers({ configFile: cfg });
    expect(await code(hh.listBranches({ repo: repoId }))).toBe('NOT_IN_ROOTS');
    expect(await code(hh.listBranches({ repo: 5 }))).toBe('BAD_PARAMS');
  });
});
