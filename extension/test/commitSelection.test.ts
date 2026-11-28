import { describe, it, expect } from 'vitest';
import type { Commit } from '../../shared/types';
import {
  clickCommit, selectionFromUrl, selectionRange, selectionToUrl, MERGE_HINT, type Selection,
} from '../src/lib/commitSelection';

const mk = (sha: string, isMerge = false): Commit => ({
  sha, parents: isMerge ? ['p1', 'p2'] : ['p1'], subject: sha, body: '', authorName: 'me', authorTime: 0, isMerge,
});
// Newest first.
const commits = [mk('c5'), mk('M4', true), mk('c3'), mk('c2'), mk('c1')];
const ALL: Selection = { kind: 'all' };

describe('clickCommit', () => {
  it('plain click selects a single commit', () => {
    expect(clickCommit(commits, ALL, 'c2', false)).toEqual({ selection: { kind: 'commit', sha: 'c2' }, hint: null });
  });

  it('plain click on a merge selects the merge view', () => {
    expect(clickCommit(commits, ALL, 'M4', false)).toEqual({ selection: { kind: 'merge', sha: 'M4' }, hint: null });
  });

  it('shift-click extends from the selected commit to a contiguous range, newest first', () => {
    const first = clickCommit(commits, ALL, 'c2', false).selection;
    expect(clickCommit(commits, first, 'c3', true)).toEqual({
      selection: { kind: 'range', shas: ['c3', 'c2'] }, hint: null,
    });
  });

  it('a range stops before a merge in between and says why', () => {
    const first = clickCommit(commits, ALL, 'c1', false).selection;
    expect(clickCommit(commits, first, 'c5', true)).toEqual({
      selection: { kind: 'range', shas: ['c3', 'c2', 'c1'] }, hint: MERGE_HINT,
    });
    expect(MERGE_HINT).toBe(
      'Ranges stop at merges so develop\'s changes aren\'t shown as yours. Use "Show all changes" for the whole branch.',
    );
  });

  it('shift-click on a merge leaves the selection unchanged and shows the hint', () => {
    const cur: Selection = { kind: 'commit', sha: 'c3' };
    expect(clickCommit(commits, cur, 'M4', true)).toEqual({ selection: cur, hint: MERGE_HINT });
  });

  it('a range that is cut down to the anchor alone becomes a single commit with the hint', () => {
    const cur: Selection = { kind: 'commit', sha: 'c3' };
    expect(clickCommit(commits, cur, 'c5', true)).toEqual({
      selection: { kind: 'commit', sha: 'c3' }, hint: MERGE_HINT,
    });
  });

  it('shift-click on the anchor itself is a single commit', () => {
    const cur: Selection = { kind: 'commit', sha: 'c2' };
    expect(clickCommit(commits, cur, 'c2', true).selection).toEqual({ kind: 'commit', sha: 'c2' });
  });

  it('shift-click without an anchor behaves like a plain click', () => {
    expect(clickCommit(commits, ALL, 'c2', true)).toEqual({ selection: { kind: 'commit', sha: 'c2' }, hint: null });
    expect(clickCommit(commits, ALL, 'M4', true)).toEqual({ selection: { kind: 'merge', sha: 'M4' }, hint: null });
  });

  it('uses an explicit anchor, so a second shift-click re-extends from the same commit', () => {
    const range: Selection = { kind: 'range', shas: ['c3', 'c2'] };
    expect(clickCommit(commits, range, 'c1', true, 'c3').selection).toEqual({ kind: 'range', shas: ['c3', 'c2', 'c1'] });
    expect(clickCommit(commits, range, 'c1', true).selection).toEqual({ kind: 'commit', sha: 'c1' });
  });

  it('shift-click from a merge anchor selects the clicked commit with the hint', () => {
    expect(clickCommit(commits, { kind: 'merge', sha: 'M4' }, 'c2', true)).toEqual({
      selection: { kind: 'commit', sha: 'c2' }, hint: MERGE_HINT,
    });
  });

  it('ignores an unknown sha', () => {
    const cur: Selection = { kind: 'commit', sha: 'c2' };
    expect(clickCommit(commits, cur, 'nope', false)).toEqual({ selection: cur, hint: null });
  });
});

describe('selectionRange', () => {
  it('maps a commit to itself, a range oldest to newest, and all/merge to null', () => {
    expect(selectionRange({ kind: 'commit', sha: 'c2' })).toEqual({ fromCommit: 'c2', toCommit: 'c2' });
    expect(selectionRange({ kind: 'range', shas: ['c3', 'c2', 'c1'] })).toEqual({ fromCommit: 'c1', toCommit: 'c3' });
    expect(selectionRange(ALL)).toBeNull();
    expect(selectionRange({ kind: 'merge', sha: 'M4' })).toBeNull();
  });
});

describe('URL mapping', () => {
  it('maps SHAs to a selection', () => {
    expect(selectionFromUrl(commits, undefined)).toEqual(ALL);
    expect(selectionFromUrl(commits, [])).toEqual(ALL);
    expect(selectionFromUrl(commits, ['c2'])).toEqual({ kind: 'commit', sha: 'c2' });
    expect(selectionFromUrl(commits, ['M4'])).toEqual({ kind: 'merge', sha: 'M4' });
    expect(selectionFromUrl(commits, ['c1', 'c3', 'c2'])).toEqual({ kind: 'range', shas: ['c3', 'c2', 'c1'] });
  });

  it('falls back to all for unknown, merge-spanning or non-contiguous SHAs', () => {
    expect(selectionFromUrl(commits, ['zzz'])).toEqual(ALL);
    expect(selectionFromUrl(commits, ['c3', 'zzz'])).toEqual(ALL);
    expect(selectionFromUrl(commits, ['c5', 'M4', 'c3'])).toEqual(ALL);
    expect(selectionFromUrl(commits, ['c3', 'c1'])).toEqual(ALL);
  });

  it('maps a selection back to SHAs', () => {
    expect(selectionToUrl(ALL)).toBeUndefined();
    expect(selectionToUrl({ kind: 'commit', sha: 'c2' })).toEqual(['c2']);
    expect(selectionToUrl({ kind: 'merge', sha: 'M4' })).toEqual(['M4']);
    expect(selectionToUrl({ kind: 'range', shas: ['c3', 'c2'] })).toEqual(['c3', 'c2']);
  });
});
