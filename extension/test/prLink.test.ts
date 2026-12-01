import { describe, it, expect } from 'vitest';
import type { BranchList, Repo } from '../../shared/types';
import { bareBranch, comparePushed, compareUrl, githubSlug } from '../src/lib/prLink';

function repo(remotes?: string[]): Repo {
  return { id: 'r1', path: '/p', root: '/p', displayName: 'owner/branchlens', worktrees: [], remotes };
}

function branches(names: Array<[string, 'local' | 'remote']>): BranchList {
  return {
    branches: names.map(([name, kind]) => ({ name, kind, lastCommitTime: 0, worktreePath: null })),
    current: null, originHead: null,
  };
}

describe('githubSlug', () => {
  it('reads owner/repo from the first GitHub remote', () => {
    expect(githubSlug(repo(['git@github.com:goharattiq/branchlens.git']))).toBe('goharattiq/branchlens');
    expect(githubSlug(repo(['https://github.com/goharattiq/branchlens']))).toBe('goharattiq/branchlens');
  });

  it('skips non-GitHub remotes and takes the first GitHub one', () => {
    expect(githubSlug(repo(['https://gitlab.com/o/r.git', 'git@github.com:o/r.git']))).toBe('o/r');
  });

  it('is null without a GitHub remote', () => {
    expect(githubSlug(repo(['https://gitlab.com/o/r.git']))).toBeNull();
    expect(githubSlug(repo([]))).toBeNull();
    expect(githubSlug(repo(undefined))).toBeNull();
    expect(githubSlug(null)).toBeNull();
  });
});

describe('bareBranch', () => {
  it('strips a leading origin/', () => {
    expect(bareBranch('origin/feat/x')).toBe('feat/x');
    expect(bareBranch('feat/x')).toBe('feat/x');
  });
});

describe('comparePushed', () => {
  const list = branches([['feat/x', 'local'], ['origin/feat/x', 'remote'], ['origin/main', 'remote']]);

  it('is true when the compare branch exists on origin', () => {
    expect(comparePushed(list, 'feat/x')).toBe(true);
    expect(comparePushed(list, 'origin/feat/x')).toBe(true);
  });

  it('is false when only the local branch exists', () => {
    expect(comparePushed(branches([['feat/y', 'local']]), 'feat/y')).toBe(false);
    expect(comparePushed(null, 'feat/x')).toBe(false);
  });
});

describe('compareUrl', () => {
  it('builds the expanded compare URL', () => {
    expect(compareUrl('o/r', 'main', 'feat/x')).toBe('https://github.com/o/r/compare/main...feat/x?expand=1');
  });

  it('strips origin/ from both refs and keeps slashes unencoded', () => {
    expect(compareUrl('o/r', 'origin/main', 'origin/feat/a-b')).toBe(
      'https://github.com/o/r/compare/main...feat/a-b?expand=1',
    );
  });

  it('appends an encoded body when given one', () => {
    const url = compareUrl('o/r', 'main', 'feat/x', '## Notes\na & b');
    expect(url).toContain('&body=');
    expect(url).toContain(encodeURIComponent('## Notes\na & b'));
  });

  it('omits the body when it is empty or blank', () => {
    expect(compareUrl('o/r', 'main', 'feat/x', '')).not.toContain('&body=');
    expect(compareUrl('o/r', 'main', 'feat/x', '   ')).not.toContain('&body=');
  });

  it('truncates an over-long body under GitHub’s limit', () => {
    const url = compareUrl('o/r', 'main', 'feat/x', 'x'.repeat(8000));
    const body = decodeURIComponent(url.split('&body=')[1]);
    expect(body.length).toBe(6000);
    expect(body.endsWith('…')).toBe(true);
  });

  it('never splits an emoji at the cut (a lone surrogate would make encoding throw)', () => {
    const notes = `${'a'.repeat(5998)}😀${'b'.repeat(100)}`;
    const url = compareUrl('o/r', 'main', 'feat/x', notes);
    const body = decodeURIComponent(url.split('&body=')[1]);
    expect(body).toBe(`${'a'.repeat(5998)}😀…`);
  });
});
