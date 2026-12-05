import { describe, it, expect } from 'vitest';
import {
  viewedKey,
  viewedStateFor,
  markViewed,
  unmarkViewed,
  progress,
  pruneViewed,
} from '../src/lib/viewed';
import type { FileChange } from '../../shared/types';

const ZERO = '0'.repeat(40);
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

function file(path: string, overrides: Partial<FileChange> = {}): FileChange {
  return {
    path,
    oldPath: null,
    status: 'M',
    additions: 1,
    deletions: 0,
    oldBlob: A,
    newBlob: B,
    ...overrides,
  };
}

describe('viewedKey', () => {
  it('is the JSON array of repo, base, compare and path', () => {
    expect(viewedKey('repo1', 'main', 'feature/x', 'src/a.ts')).toBe(
      JSON.stringify(['repo1', 'main', 'feature/x', 'src/a.ts']),
    );
  });
});

describe('viewedStateFor', () => {
  const key = viewedKey('r', 'main', 'feat', 'a.ts');

  it('is unviewed when no mark is stored', () => {
    expect(viewedStateFor({}, key, B)).toBe('unviewed');
  });

  it('is viewed when the stored blob equals the current blob', () => {
    expect(viewedStateFor({ [key]: B }, key, B)).toBe('viewed');
  });

  it('is changedSinceViewed when the stored blob differs', () => {
    expect(viewedStateFor({ [key]: B }, key, C)).toBe('changedSinceViewed');
  });
});

describe('markViewed / unmarkViewed', () => {
  const key = viewedKey('r', 'main', 'feat', 'a.ts');

  it('markViewed returns a new object and does not mutate the input', () => {
    const store: Record<string, string> = {};
    const next = markViewed(store, key, B);
    expect(next).not.toBe(store);
    expect(next).toEqual({ [key]: B });
    expect(store).toEqual({});
  });

  it('unmarkViewed returns a new object without the key and does not mutate the input', () => {
    const store = { [key]: B, other: C };
    const next = unmarkViewed(store, key);
    expect(next).not.toBe(store);
    expect(next).toEqual({ other: C });
    expect(store).toEqual({ [key]: B, other: C });
  });

  it('mark then read gives viewed; a new commit gives changedSinceViewed; unmark gives unviewed', () => {
    const marked = markViewed({}, key, B);
    expect(viewedStateFor(marked, key, B)).toBe('viewed');
    expect(viewedStateFor(marked, key, C)).toBe('changedSinceViewed');
    const cleared = unmarkViewed(marked, key);
    expect(viewedStateFor(cleared, key, B)).toBe('unviewed');
  });

  it('a file marked viewed then deleted (zero blob) is changedSinceViewed, and marking it again reads back viewed', () => {
    const key2 = viewedKey('r', 'main', 'feat', 'gone.ts');
    const marked = markViewed({}, key2, B);
    expect(viewedStateFor(marked, key2, ZERO)).toBe('changedSinceViewed');
    const remarked = markViewed(marked, key2, ZERO);
    expect(remarked[key2]).toBe(ZERO);
    expect(viewedStateFor(remarked, key2, ZERO)).toBe('viewed');
  });

  it('a file re-added after deletion with a new blob is changedSinceViewed', () => {
    const key2 = viewedKey('r', 'main', 'feat', 'back.ts');
    const marked = markViewed({}, key2, ZERO);
    expect(viewedStateFor(marked, key2, C)).toBe('changedSinceViewed');
  });
});

describe('progress', () => {
  it('gives 7/12 when 7 non-skipped files are viewed out of 12 non-skipped files (14 total, 2 skipped)', () => {
    const files: FileChange[] = [];
    for (let i = 0; i < 14; i++) files.push(file(`src/f${i}.ts`));
    const skipped = new Set(['src/f0.ts', 'src/f1.ts']);
    const viewed = new Set(['src/f2.ts', 'src/f3.ts', 'src/f4.ts', 'src/f5.ts', 'src/f6.ts', 'src/f7.ts', 'src/f8.ts']);
    const result = progress(
      files,
      (f) => skipped.has(f.path),
      (f) => (viewed.has(f.path) ? 'viewed' : 'unviewed'),
    );
    expect(result).toEqual({ viewed: 7, total: 12 });
  });

  it('does not count changedSinceViewed files as viewed', () => {
    const files = [file('a.ts'), file('b.ts')];
    const result = progress(
      files,
      () => false,
      (f) => (f.path === 'a.ts' ? 'viewed' : 'changedSinceViewed'),
    );
    expect(result).toEqual({ viewed: 1, total: 2 });
  });

  it('is 0/0 for an empty list', () => {
    expect(progress([], () => false, () => 'viewed')).toEqual({ viewed: 0, total: 0 });
  });
});

describe('pruneViewed', () => {
  const branches = new Set(['main', 'feat']);

  it('drops entries for this repo whose base or compare branch no longer exists', () => {
    const keep = viewedKey('r', 'main', 'feat', 'a.ts');
    const dropCompare = viewedKey('r', 'main', 'gone', 'a.ts');
    const dropBase = viewedKey('r', 'old', 'feat', 'b.ts');
    const store = { [keep]: A, [dropCompare]: B, [dropBase]: C };
    const next = pruneViewed(store, 'r', branches);
    expect(next).toEqual({ [keep]: A });
  });

  it('keeps entries of other repos even when their branches are missing here', () => {
    const other = viewedKey('other', 'main', 'gone', 'a.ts');
    const next = pruneViewed({ [other]: A }, 'r', branches);
    expect(next).toEqual({ [other]: A });
  });

  it('keeps unparseable keys and keys that are not a 4-string array untouched', () => {
    const store = {
      'not json': A,
      [JSON.stringify(['r', 'gone', 'gone'])]: B,
      [JSON.stringify(['r', 1, 'gone', 'a.ts'])]: C,
    };
    expect(pruneViewed(store, 'r', branches)).toEqual(store);
  });

  it('keeps entries whose compare is a full 40-hex sha (a detached worktree), but not a short or non-hex one', () => {
    const sha = 'd'.repeat(40);
    const detached = viewedKey('r', 'main', sha, 'a.ts');
    const short = viewedKey('r', 'main', 'd'.repeat(7), 'a.ts');
    const nonHex = viewedKey('r', 'main', 'z'.repeat(40), 'a.ts');
    expect(pruneViewed({ [detached]: A, [short]: B, [nonHex]: C }, 'r', new Set(['main']))).toEqual({ [detached]: A });
  });

  it('treats the compare value HEAD as always existing', () => {
    const detached = viewedKey('r', 'main', 'HEAD', 'a.ts');
    expect(pruneViewed({ [detached]: A }, 'r', new Set(['main']))).toEqual({ [detached]: A });
  });

  it('returns a new object and does not mutate the input', () => {
    const drop = viewedKey('r', 'main', 'gone', 'a.ts');
    const store = { [drop]: A };
    const next = pruneViewed(store, 'r', branches);
    expect(next).not.toBe(store);
    expect(next).toEqual({});
    expect(store).toEqual({ [drop]: A });
  });
});
