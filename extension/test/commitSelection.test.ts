import { describe, it, expect } from 'vitest';
import type { Commit } from '../../shared/types';
import {
  clickCommit, selectionFromUrl, selectionRange, selectionToUrl, MERGE_HINT, type Selection,
} from '../src/lib/commitSelection';

const mk = (sha: string, parents: string[]): Commit => ({
  sha, parents, subject: sha, body: '', authorName: 'me', authorTime: 0, isMerge: parents.length > 1,
});
// Newest first; a straight first-parent chain through the merge M4 (whose second parent is off the list).
const commits = [mk('c5', ['M4']), mk('M4', ['c3', 'x']), mk('c3', ['c2']), mk('c2', ['c1']), mk('c1', ['base'])];
// --topo-order puts the commits a merge brought in (D2, D1) right after it, next to the branch's own F1, F0:
// there is no merge row between D1 and F1, but D1's parent is not F1.
const nonLinear = [
  mk('F3', ['M']), mk('M', ['F1', 'D2']), mk('D2', ['D1']), mk('D1', ['base']), mk('F1', ['F0']), mk('F0', ['base']),
];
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

  it('stops a range where the first-parent chain breaks, even without a merge row in between', () => {
    // D1 -> F1 (older): D1's parent is not F1, so the range is cut to D1 alone.
    expect(clickCommit(nonLinear, { kind: 'commit', sha: 'D1' }, 'F1', true)).toEqual({
      selection: { kind: 'commit', sha: 'D1' }, hint: MERGE_HINT,
    });
    // F0 -> D2 (newer): F0, F1 form a chain; F1 -> D1 does not.
    expect(clickCommit(nonLinear, { kind: 'commit', sha: 'F0' }, 'D2', true)).toEqual({
      selection: { kind: 'range', shas: ['F1', 'F0'] }, hint: MERGE_HINT,
    });
    // D1 -> D2 is a real chain.
    expect(clickCommit(nonLinear, { kind: 'commit', sha: 'D1' }, 'D2', true)).toEqual({
      selection: { kind: 'range', shas: ['D2', 'D1'] }, hint: null,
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

  it('falls back to all for adjacent rows that are not a first-parent chain', () => {
    expect(selectionFromUrl(nonLinear, ['D1', 'F1'])).toEqual(ALL);
    expect(selectionFromUrl(nonLinear, ['D2', 'D1', 'F1', 'F0'])).toEqual(ALL);
    expect(selectionFromUrl(nonLinear, ['D2', 'D1'])).toEqual({ kind: 'range', shas: ['D2', 'D1'] });
    expect(selectionFromUrl(nonLinear, ['F1', 'F0'])).toEqual({ kind: 'range', shas: ['F1', 'F0'] });
  });

  it('maps a selection back to SHAs', () => {
    expect(selectionToUrl(ALL)).toBeUndefined();
    expect(selectionToUrl({ kind: 'commit', sha: 'c2' })).toEqual(['c2']);
    expect(selectionToUrl({ kind: 'merge', sha: 'M4' })).toEqual(['M4']);
    expect(selectionToUrl({ kind: 'range', shas: ['c3', 'c2'] })).toEqual(['c3', 'c2']);
  });
});
