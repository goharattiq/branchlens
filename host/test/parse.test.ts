import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { DIFF_FLAGS } from '../src/git';
import {
  FOR_EACH_REF_FORMAT, LOG_FORMAT, parseLog, parseRawNumstat, parseRawNumstatByPath, parseRefs, parseWorktreeList,
} from '../src/parse';
import { GIT_TIMEOUT_MS, makeRepo, type TestRepo } from './fixture';

const ZERO = '0'.repeat(40);
const HEX40 = /^[0-9a-f]{40}$/;

const repos: TestRepo[] = [];
async function fixture(): Promise<TestRepo> {
  const repo = await makeRepo();
  repos.push(repo);
  return repo;
}
afterEach(() => {
  for (const r of repos.splice(0)) rmSync(r.dir, { recursive: true, force: true });
});

function rawDiff(repo: TestRepo, from: string, to: string): Buffer {
  return execFileSync(
    'git',
    ['diff', '--raw', '--numstat', '-M', '-z', '--no-abbrev', ...DIFF_FLAGS, `${from}..${to}`],
    { cwd: repo.dir, timeout: GIT_TIMEOUT_MS },
  );
}

describe('parseRawNumstat', () => {
  it('parses a modified file with counts and 40-hex blobs', async () => {
    const r = await fixture();
    r.write('a.txt', 'one\ntwo\nthree\n');
    const c1 = r.commit('add a');
    r.write('a.txt', 'one\nTWO\nthree\nfour\n');
    const c2 = r.commit('edit a');

    const files = parseRawNumstat(rawDiff(r, c1, c2));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ status: 'M', path: 'a.txt', oldPath: null, additions: 2, deletions: 1 });
    expect(files[0].oldBlob).toMatch(HEX40);
    expect(files[0].newBlob).toMatch(HEX40);
  });

  it('parses a rename with one changed line', async () => {
    const r = await fixture();
    r.write('old.txt', 'a\nb\nc\nd\ne\nf\n');
    const c1 = r.commit('add old');
    r.git('mv', 'old.txt', 'new.txt');
    r.write('new.txt', 'a\nb\nc\nd\ne\nF\n');
    const c2 = r.commit('rename');

    const files = parseRawNumstat(rawDiff(r, c1, c2));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ status: 'R', path: 'new.txt', oldPath: 'old.txt', additions: 1, deletions: 1 });
  });

  it('reports null counts for binary files', async () => {
    const r = await fixture();
    r.write('keep.txt', 'x\n');
    const c1 = r.commit('base');
    r.write('bin.dat', Buffer.from([0x00, 0xff]));
    const c2 = r.commit('add binary');

    const files = parseRawNumstat(rawDiff(r, c1, c2));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ status: 'A', path: 'bin.dat', additions: null, deletions: null });
  });

  it('marks a deleted file with an all-zero new blob', async () => {
    const r = await fixture();
    r.write('gone.txt', 'bye\n');
    const c1 = r.commit('add');
    r.git('rm', '-q', 'gone.txt');
    const c2 = r.commit('remove');

    const files = parseRawNumstat(rawDiff(r, c1, c2));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ status: 'D', path: 'gone.txt', oldPath: null, additions: 0, deletions: 1 });
    expect(files[0].newBlob).toBe(ZERO);
    expect(files[0].oldBlob).toMatch(HEX40);
  });

  it('keeps added-file old blob all zeros', async () => {
    const r = await fixture();
    r.write('keep.txt', 'x\n');
    const c1 = r.commit('base');
    r.write('b.txt', 'new\n');
    const c2 = r.commit('add b');

    const [file] = parseRawNumstat(rawDiff(r, c1, c2));
    expect(file.oldBlob).toBe(ZERO);
    expect(file.newBlob).toMatch(HEX40);
  });

  it('returns paths with spaces, unicode and quotes verbatim (no git quoting)', async () => {
    const r = await fixture();
    r.write('keep.txt', 'x\n');
    const c1 = r.commit('base');
    const tricky = 'dir with space/ünï "q".txt';
    r.write(tricky, 'hello\n');
    const c2 = r.commit('add tricky');

    const files = parseRawNumstat(rawDiff(r, c1, c2));
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe(tricky);
  });

  it('joins numstat to raw records across a mixed change set', async () => {
    const r = await fixture();
    r.write('m.txt', '1\n2\n');
    r.write('r-old.txt', 'a\nb\nc\nd\ne\nf\n');
    r.write('d.txt', 'x\n');
    const c1 = r.commit('base');
    r.write('m.txt', '1\n2\n3\n');
    r.git('mv', 'r-old.txt', 'r-new.txt');
    r.git('rm', '-q', 'd.txt');
    r.write('z/added.txt', 'a\nb\n');
    const c2 = r.commit('mixed');

    const byPath = Object.fromEntries(parseRawNumstat(rawDiff(r, c1, c2)).map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(['d.txt', 'm.txt', 'r-new.txt', 'z/added.txt']);
    expect(byPath['m.txt']).toMatchObject({ status: 'M', additions: 1, deletions: 0 });
    expect(byPath['r-new.txt']).toMatchObject({ status: 'R', oldPath: 'r-old.txt', additions: 0, deletions: 0 });
    expect(byPath['d.txt']).toMatchObject({ status: 'D', additions: 0, deletions: 1 });
    expect(byPath['z/added.txt']).toMatchObject({ status: 'A', additions: 2, deletions: 0 });
  });

  it('returns an empty list for empty output', () => {
    expect(parseRawNumstat(Buffer.alloc(0))).toEqual([]);
  });
});

describe('parseRawNumstatByPath', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);

  it('pairs numstat with raw records by path, flagging raw records that have no numstat line', () => {
    // Stat-only-dirty `a.txt` (zero new blob, no numstat line) sorts first: positional pairing would misalign.
    const z = Buffer.from([
      `:100644 100644 ${A} ${ZERO} M`, 'a.txt',
      `:100644 100644 ${A} ${ZERO} M`, 'b c.txt',
      `:100644 100644 ${A} ${B} R090`, 'old.txt', 'new.txt',
      `:100644 000000 ${A} ${ZERO} D`, 'gone.txt',
      '3\t1\tb c.txt',
      '1\t1\t', 'old.txt', 'new.txt',
      '0\t2\tgone.txt',
      '',
    ].join('\0'));
    expect(parseRawNumstatByPath(z)).toEqual([
      { file: { path: 'a.txt', oldPath: null, status: 'M', additions: 0, deletions: 0, oldBlob: A, newBlob: ZERO }, hasNumstat: false },
      { file: { path: 'b c.txt', oldPath: null, status: 'M', additions: 3, deletions: 1, oldBlob: A, newBlob: ZERO }, hasNumstat: true },
      { file: { path: 'new.txt', oldPath: 'old.txt', status: 'R', additions: 1, deletions: 1, oldBlob: A, newBlob: B }, hasNumstat: true },
      { file: { path: 'gone.txt', oldPath: null, status: 'D', additions: 0, deletions: 2, oldBlob: A, newBlob: ZERO }, hasNumstat: true },
    ]);
  });

  it('keeps null counts for binary numstat lines', () => {
    const z = Buffer.from([`:100644 100644 ${A} ${B} M`, 'bin.dat', '-\t-\tbin.dat', ''].join('\0'));
    expect(parseRawNumstatByPath(z)).toEqual([
      { file: { path: 'bin.dat', oldPath: null, status: 'M', additions: null, deletions: null, oldBlob: A, newBlob: B }, hasNumstat: true },
    ]);
  });

  it('returns an empty list for empty output', () => {
    expect(parseRawNumstatByPath(Buffer.alloc(0))).toEqual([]);
  });
});

describe('parseLog', () => {
  it('parses commits with multi-line bodies and detects merges', async () => {
    const r = await fixture();
    r.write('a.txt', '1\n');
    r.commit('root');
    r.git('checkout', '-q', '-b', 'side');
    r.write('side.txt', 's\n');
    r.commit('side work');
    r.git('checkout', '-q', 'develop');
    r.write('dev.txt', 'd\n');
    r.commit('dev work\n\nbody line one\nbody line two');
    r.git('merge', '--no-ff', '-q', '-m', 'Merge side', 'side');

    const out = r.git('log', '--topo-order', `--format=${LOG_FORMAT}`, 'develop');
    const commits = parseLog(out);
    expect(commits.map((c) => c.subject).sort()).toEqual(['Merge side', 'dev work', 'root', 'side work']);
    expect(commits[0].subject).toBe('Merge side');

    const merge = commits.find((c) => c.subject === 'Merge side')!;
    expect(merge.isMerge).toBe(true);
    expect(merge.parents).toHaveLength(2);
    expect(merge.parents.every((p) => HEX40.test(p))).toBe(true);

    const dev = commits.find((c) => c.subject === 'dev work')!;
    expect(dev.isMerge).toBe(false);
    expect(dev.parents).toHaveLength(1);
    expect(dev.body).toBe('body line one\nbody line two');
    expect(dev.authorName).toBe('Test User');
    expect(dev.sha).toMatch(HEX40);
    expect(dev.authorTime).toBeGreaterThan(1_600_000_000);

    const root = commits.find((c) => c.subject === 'root')!;
    expect(root.parents).toEqual([]);
    expect(root.body).toBe('');
  });

  it('returns an empty list for empty output', () => {
    expect(parseLog('')).toEqual([]);
  });
});

describe('parseRefs', () => {
  it('maps heads to local and remotes to remote, dropping remote HEAD', () => {
    const out = [
      ['refs/heads/feature/TXT-1', '1700000000', '/work/tree'],
      ['refs/remotes/origin/HEAD', '1700000001', ''],
      ['refs/remotes/origin/develop', '1700000002', ''],
    ]
      .map((f) => f.join('\0'))
      .join('\n');

    expect(parseRefs(out + '\n')).toEqual([
      { name: 'feature/TXT-1', kind: 'local', lastCommitTime: 1700000000, worktreePath: '/work/tree' },
      { name: 'origin/develop', kind: 'remote', lastCommitTime: 1700000002, worktreePath: null },
    ]);
  });

  it('parses real for-each-ref output', async () => {
    const r = await fixture();
    r.write('a.txt', '1\n');
    r.commit('root');
    r.git('branch', 'feature/TXT-2');

    const out = r.git('for-each-ref', `--format=${FOR_EACH_REF_FORMAT}`, 'refs/heads', 'refs/remotes');
    const branches = parseRefs(out);
    expect(branches.map((b) => b.name).sort()).toEqual(['develop', 'feature/TXT-2']);
    const dev = branches.find((b) => b.name === 'develop')!;
    expect(dev.kind).toBe('local');
    expect(dev.worktreePath).not.toBeNull();
    expect(branches.find((b) => b.name === 'feature/TXT-2')!.worktreePath).toBeNull();
  });
});

describe('parseWorktreeList', () => {
  const HEAD_A = 'a'.repeat(40);
  const HEAD_B = 'b'.repeat(40);
  const HEAD_C = 'c'.repeat(40);
  const HEAD_D = 'd'.repeat(40);
  const HEAD_E = 'e'.repeat(40);

  it('parses main, linked, detached, locked and prunable records', () => {
    const text = [
      `worktree /repo\nHEAD ${HEAD_A}\nbranch refs/heads/main\n`,
      `worktree /repo-feat\nHEAD ${HEAD_B}\nbranch refs/heads/feat/x\n`,
      `worktree /repo-detached\nHEAD ${HEAD_C}\ndetached\n`,
      `worktree /repo-locked\nHEAD ${HEAD_D}\nbranch refs/heads/locked-a\nlocked\n`,
      `worktree /repo-locked-reason\nHEAD ${HEAD_D}\nbranch refs/heads/locked-b\nlocked some reason\n`,
      `worktree /repo-gone\nHEAD ${HEAD_E}\nbranch refs/heads/gone\nprunable gitdir file points to non-existent location\n`,
    ].join('\n');

    const entries = parseWorktreeList(text);
    expect(entries).toHaveLength(6);
    expect(entries[0]).toEqual({
      path: '/repo', head: HEAD_A, branch: 'main', bare: false, locked: false, lockReason: null, prunable: false,
    });
    expect(entries[1].branch).toBe('feat/x');
    expect(entries[1].path).toBe('/repo-feat');
    expect(entries[2]).toMatchObject({ path: '/repo-detached', head: HEAD_C, branch: null });
    expect(entries[3]).toMatchObject({ locked: true, lockReason: null });
    expect(entries[4]).toMatchObject({ locked: true, lockReason: 'some reason' });
    expect(entries[5]).toMatchObject({ prunable: true, locked: false });
  });

  it('keeps paths with spaces and unicode', () => {
    const entries = parseWorktreeList(`worktree /work/my tree/ünï\nHEAD ${HEAD_A}\nbranch refs/heads/a\n`);
    expect(entries.map((e) => e.path)).toEqual(['/work/my tree/ünï']);
  });

  it('parses a bare main entry', () => {
    const entries = parseWorktreeList(`worktree /repo.git\nbare\n\nworktree /repo-wt\nHEAD ${HEAD_A}\nbranch refs/heads/main\n`);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      path: '/repo.git', head: null, branch: null, bare: true, locked: false, lockReason: null, prunable: false,
    });
  });

  it('returns no extra entries for empty input or trailing blank lines', () => {
    expect(parseWorktreeList('')).toEqual([]);
    expect(parseWorktreeList('\n')).toEqual([]);
    expect(parseWorktreeList(`worktree /repo\nHEAD ${HEAD_A}\nbranch refs/heads/main\n\n\n`)).toHaveLength(1);
  });
});
