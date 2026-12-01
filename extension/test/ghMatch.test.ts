import { describe, expect, it } from 'vitest';
import type { Branch, BranchList, Repo } from '../../shared/types';
import { matchRef, matchRepo, remoteSlug } from '../src/lib/ghMatch';

const repo = (displayName: string, remotes?: string[]): Repo => ({
  id: `/p/${displayName}/.git`, path: `/p/${displayName}`, root: '/p', displayName, worktrees: [],
  ...(remotes ? { remotes } : {}),
});

const branch = (name: string, kind: Branch['kind'] = 'local'): Branch =>
  ({ name, kind, lastCommitTime: 0, worktreePath: null });
const list = (names: Array<[string, Branch['kind']]>): BranchList => ({
  branches: names.map(([n, k]) => branch(n, k)), current: 'main', originHead: 'origin/main',
});

describe('remoteSlug', () => {
  it('reads every shape of GitHub remote', () => {
    const cases: Array<[string, string]> = [
      ['git@github.com:goharattiq/branchlens.git', 'goharattiq/branchlens'],
      ['git@github.com:goharattiq/branchlens', 'goharattiq/branchlens'],
      ['https://github.com/goharattiq/branchlens.git', 'goharattiq/branchlens'],
      ['https://user@github.com/o/r', 'o/r'],
      ['ssh://git@github.com/o/r.git', 'o/r'],
      ['git://github.com/o/r.git', 'o/r'],
      ['  https://www.github.com/o/r/  ', 'o/r'],
    ];
    for (const [url, slug] of cases) expect(remoteSlug(url), url).toBe(slug);
  });

  it('is null for anything that is not a GitHub repository', () => {
    for (const url of [
      '', 'git@gitlab.com:o/r.git', 'https://github.com/o', '/srv/git/mirror.git',
      'https://ghe.example.com/o/r.git', 'https://github.com/o/.git',
    ]) {
      expect(remoteSlug(url), url).toBeNull();
    }
  });
});

describe('matchRepo', () => {
  it('matches on a remote, whatever the case and protocol', () => {
    const repos = [repo('other', ['git@github.com:o/other.git']), repo('bl', ['git@github.com:GoharAttiq/BranchLens.git'])];
    expect(matchRepo(repos, 'goharattiq/branchlens')).toEqual({ repo: repos[1], by: 'remote' });
  });

  it('falls back to a unique folder name, and says the match is a guess', () => {
    const repos = [repo('work/branchlens'), repo('other')];
    expect(matchRepo(repos, 'goharattiq/branchlens')).toEqual({ repo: repos[0], by: 'name' });
  });

  it('prefers a remote match over a folder name that happens to agree', () => {
    const repos = [repo('branchlens'), repo('mirror', ['git@github.com:o/branchlens.git'])];
    expect(matchRepo(repos, 'o/branchlens')).toEqual({ repo: repos[1], by: 'remote' });
  });

  it('gives up rather than guess between two same-named folders', () => {
    expect(matchRepo([repo('a/branchlens'), repo('b/branchlens')], 'o/branchlens')).toBeNull();
  });

  it('is null when nothing matches, and tolerates repos cached without remotes', () => {
    expect(matchRepo([repo('alpha'), repo('beta')], 'o/gamma')).toBeNull();
  });
});

describe('matchRef', () => {
  const l = list([['main', 'local'], ['feature', 'local'], ['origin/main', 'remote'], ['origin/feature', 'remote'], ['upstream/only-there', 'remote']]);

  it('prefers the local branch for the branch under review', () => {
    expect(matchRef(l, 'feature', 'local')).toBe('feature');
  });

  it('prefers the remote-tracking copy for the base', () => {
    expect(matchRef(l, 'main', 'remote')).toBe('origin/main');
  });

  it('falls back to the other side when only one exists', () => {
    expect(matchRef(list([['main', 'local']]), 'main', 'remote')).toBe('main');
    expect(matchRef(list([['origin/x', 'remote']]), 'x', 'local')).toBe('origin/x');
  });

  it('accepts a branch on another remote as a last resort', () => {
    expect(matchRef(l, 'only-there', 'local')).toBe('upstream/only-there');
  });

  it('is null for a branch that is nowhere locally', () => {
    expect(matchRef(l, 'never-fetched', 'local')).toBeNull();
  });

  it('does not take a branch whose name merely ends the same way', () => {
    expect(matchRef(list([['origin/my-feature', 'remote']]), 'feature', 'local')).toBeNull();
    expect(matchRef(list([['origin/alice/fix', 'remote']]), 'fix', 'local')).toBeNull();
    expect(matchRef(list([['upstream/release/main', 'remote']]), 'main', 'remote')).toBeNull();
  });
});
