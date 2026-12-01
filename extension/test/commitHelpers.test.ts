import { describe, it, expect } from 'vitest';
import type { Commit } from '../../shared/types';
import { authorHue, filterCommits, groupByDay, splitSubject } from '../src/review/CommitsTab';

function commit(over: Partial<Commit>): Commit {
  return {
    sha: 'abcdef0', parents: [], subject: 'subject', body: '',
    authorName: 'Ada Lovelace', authorTime: 1_700_000_000, isMerge: false, ...over,
  };
}

describe('splitSubject', () => {
  it('pulls the Conventional Commits type and scope out of the subject', () => {
    expect(splitSubject('feat: add a thing')).toEqual({ type: 'feat', scope: undefined, breaking: false, rest: 'add a thing' });
    expect(splitSubject('fix(ui): stop the flicker')).toEqual({ type: 'fix', scope: 'ui', breaking: false, rest: 'stop the flicker' });
  });

  it('marks a breaking change', () => {
    expect(splitSubject('refactor(api)!: drop the old field')).toEqual({ type: 'refactor', scope: 'api', breaking: true, rest: 'drop the old field' });
  });

  it('leaves a plain subject whole when it is not conventional', () => {
    expect(splitSubject('just some wording')).toEqual({ breaking: false, rest: 'just some wording' });
    // `wip:` is not one of the Conventional types, so it stays in the subject.
    expect(splitSubject('wip: halfway there')).toEqual({ breaking: false, rest: 'wip: halfway there' });
  });
});

describe('filterCommits', () => {
  const commits = [
    commit({ sha: 'aaa1111', subject: 'feat: parser', authorName: 'Ada' }),
    commit({ sha: 'bbb2222', subject: 'fix: crash', body: 'closes #12', authorName: 'Bob' }),
  ];

  it('returns everything for a blank query', () => {
    expect(filterCommits(commits, '   ')).toHaveLength(2);
  });

  it('matches the subject, body, author or SHA prefix, case-insensitively', () => {
    expect(filterCommits(commits, 'PARSER').map((c) => c.sha)).toEqual(['aaa1111']);
    expect(filterCommits(commits, 'closes').map((c) => c.sha)).toEqual(['bbb2222']);
    expect(filterCommits(commits, 'bob').map((c) => c.sha)).toEqual(['bbb2222']);
    expect(filterCommits(commits, 'bbb2').map((c) => c.sha)).toEqual(['bbb2222']);
  });

  it('matches a SHA only from the start', () => {
    expect(filterCommits(commits, '2222')).toHaveLength(0);
  });
});

describe('groupByDay', () => {
  it('keeps the incoming order and starts a new group when the day changes', () => {
    const day1 = new Date(2026, 10, 24, 9, 0, 0).getTime() / 1000;
    const day1b = new Date(2026, 10, 24, 18, 0, 0).getTime() / 1000;
    const day2 = new Date(2026, 10, 23, 12, 0, 0).getTime() / 1000;
    const groups = groupByDay([
      commit({ sha: 'a', authorTime: day1 }),
      commit({ sha: 'b', authorTime: day1b }),
      commit({ sha: 'c', authorTime: day2 }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].commits.map((c) => c.sha)).toEqual(['a', 'b']);
    expect(groups[1].commits.map((c) => c.sha)).toEqual(['c']);
  });

  it('is empty for no commits', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe('authorHue', () => {
  it('is a stable hue in [0, 360) for a given name', () => {
    const h = authorHue('Ada Lovelace');
    expect(h).toBe(authorHue('Ada Lovelace'));
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(360);
  });
});
