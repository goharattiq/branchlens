import { describe, it, expect } from 'vitest';
import type { Commit } from '../../shared/types';
import {
  applyCommitFilters, filterCount, isFiltering, NO_FILTER, type CommitFilter,
} from '../src/review/CommitFilters';

function commit(over: Partial<Commit>): Commit {
  return {
    sha: Math.random().toString(16).slice(2), parents: [], subject: 'x', body: '',
    authorName: 'Ada', authorTime: 1_700_000_000, isMerge: false, ...over,
  };
}

const commits = [
  commit({ sha: 'a', subject: 'feat: parser', authorName: 'Ada' }),
  commit({ sha: 'b', subject: 'fix: crash', authorName: 'Bob' }),
  commit({ sha: 'c', subject: 'tidy up the code', authorName: 'Ada' }), // not conventional -> "other"
  commit({ sha: 'd', subject: "Merge branch 'main'", authorName: 'Bob', isMerge: true }),
];

const shas = (f: CommitFilter) => applyCommitFilters(commits, f).map((c) => c.sha);

describe('applyCommitFilters', () => {
  it('keeps everything with no conditions set', () => {
    expect(shas(NO_FILTER)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters by author', () => {
    expect(shas({ ...NO_FILTER, authors: ['Ada'] })).toEqual(['a', 'c']);
  });

  it('filters by Conventional type, with non-conventional subjects under "other"', () => {
    expect(shas({ ...NO_FILTER, types: ['fix'] })).toEqual(['b']);
    // The merge subject isn't conventional either, so it also sorts under "other".
    expect(shas({ ...NO_FILTER, types: ['other'] })).toEqual(['c', 'd']);
    expect(shas({ ...NO_FILTER, types: ['feat', 'fix'] })).toEqual(['a', 'b']);
  });

  it('hides or isolates merges', () => {
    expect(shas({ ...NO_FILTER, merges: 'hide' })).toEqual(['a', 'b', 'c']);
    expect(shas({ ...NO_FILTER, merges: 'only' })).toEqual(['d']);
  });

  it('combines conditions with AND', () => {
    expect(shas({ authors: ['Bob'], types: [], merges: 'hide' })).toEqual(['b']);
  });
});

describe('isFiltering / filterCount', () => {
  it('reads an empty filter as inactive', () => {
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(filterCount(NO_FILTER)).toBe(0);
  });

  it('counts each author and type, plus one for a merge choice', () => {
    const f: CommitFilter = { authors: ['Ada'], types: ['feat', 'fix'], merges: 'only' };
    expect(isFiltering(f)).toBe(true);
    expect(filterCount(f)).toBe(4);
  });

  it('a non-default merge choice alone counts as filtering', () => {
    expect(isFiltering({ ...NO_FILTER, merges: 'hide' })).toBe(true);
    expect(filterCount({ ...NO_FILTER, merges: 'hide' })).toBe(1);
  });
});
