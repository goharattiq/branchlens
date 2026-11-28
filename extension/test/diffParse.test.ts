import { describe, it, expect } from 'vitest';
import { gapBetween, parseUnifiedDiff, toSplitRows, type Hunk } from '../src/lib/diffParse';

const TWO_HUNKS = [
  'diff --git a/f.py b/f.py',
  'index 111..222 100644',
  '--- a/f.py',
  '+++ b/f.py',
  '@@ -10,4 +10,5 @@ def top():',
  ' ctx1',
  '-old1',
  '+new1',
  '+new2',
  ' ctx2',
  ' ctx3',
  '@@ -40,3 +41,3 @@',
  ' c1',
  '-d1',
  '+e1',
  ' c2',
  '',
].join('\n');

describe('parseUnifiedDiff', () => {
  it('numbers lines on both sides across two hunks', () => {
    const { hunks, binary } = parseUnifiedDiff(TWO_HUNKS);
    expect(binary).toBe(false);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ oldStart: 10, oldLines: 4, newStart: 10, newLines: 5, header: '@@ -10,4 +10,5 @@ def top():' });
    expect(hunks[0].lines.map((l) => [l.type, l.oldNo, l.newNo, l.text])).toEqual([
      ['ctx', 10, 10, 'ctx1'],
      ['del', 11, null, 'old1'],
      ['add', null, 11, 'new1'],
      ['add', null, 12, 'new2'],
      ['ctx', 12, 13, 'ctx2'],
      ['ctx', 13, 14, 'ctx3'],
    ]);
    expect(hunks[1]).toMatchObject({ oldStart: 40, newStart: 41 });
    expect(hunks[1].lines.map((l) => [l.type, l.oldNo, l.newNo])).toEqual([
      ['ctx', 40, 41], ['del', 41, null], ['add', null, 42], ['ctx', 42, 43],
    ]);
  });

  it('does not turn "\\ No newline at end of file" into a line', () => {
    const t = ['@@ -1,2 +1,2 @@', ' a', '-b', '\\ No newline at end of file', '+c', '\\ No newline at end of file', ''].join('\n');
    const { hunks } = parseUnifiedDiff(t);
    expect(hunks[0].lines.map((l) => l.text)).toEqual(['a', 'b', 'c']);
  });

  it('consumes by header counts so "-- x" / "++ x" content lines are not mistaken for file headers', () => {
    const t = ['@@ -1,2 +1,2 @@', '--- x', '+++ y', ' z', ''].join('\n');
    const { hunks } = parseUnifiedDiff(t);
    expect(hunks[0].lines.map((l) => [l.type, l.text])).toEqual([['del', '-- x'], ['add', '++ y'], ['ctx', 'z']]);
  });

  it('treats an omitted count as 1 and ignores the trailing empty string', () => {
    const { hunks } = parseUnifiedDiff('@@ -3 +3 @@\n-a\n+b\n');
    expect(hunks[0]).toMatchObject({ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1 });
    expect(hunks[0].lines).toHaveLength(2);
  });

  it('flags a binary marker', () => {
    expect(parseUnifiedDiff('diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n'))
      .toEqual({ hunks: [], binary: true });
  });

  it('returns no hunks for a pure rename', () => {
    const t = 'diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n';
    expect(parseUnifiedDiff(t)).toEqual({ hunks: [], binary: false });
  });
});

describe('toSplitRows', () => {
  it('pairs a run of dels with a run of adds', () => {
    const h: Hunk = parseUnifiedDiff('@@ -1,3 +1,2 @@\n ctx\n-d1\n-d2\n+a1\n').hunks[0];
    const rows = toSplitRows(h);
    expect(rows).toHaveLength(3);
    expect(rows[0].left?.text).toBe('ctx');
    expect(rows[0].right?.text).toBe('ctx');
    expect([rows[1].left?.text, rows[1].right?.text]).toEqual(['d1', 'a1']);
    expect([rows[2].left?.text, rows[2].right]).toEqual(['d2', null]);
  });

  it('leaves extra adds with an empty left', () => {
    const rows = toSplitRows(parseUnifiedDiff('@@ -1 +1,2 @@\n-a\n+b\n+c\n').hunks[0]);
    expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([['a', 'b'], [null, 'c']]);
  });
});

describe('gapBetween', () => {
  const h = (os: number, ol: number, ns: number, nl: number): Hunk => ({
    oldStart: os, oldLines: ol, newStart: ns, newLines: nl, header: '', lines: [],
  });

  it('computes the gap between two hunks, with the old-side offset', () => {
    expect(gapBetween(h(9, 6, 10, 6), h(38, 6, 40, 6), 100)).toEqual({ fromNew: 16, toNew: 39, fromOld: 15 });
  });

  it('computes the gap before the first and after the last hunk', () => {
    expect(gapBetween(null, h(10, 6, 10, 6), 100)).toEqual({ fromNew: 1, toNew: 9, fromOld: 1 });
    expect(gapBetween(h(10, 6, 10, 6), null, 30)).toEqual({ fromNew: 16, toNew: 30, fromOld: 16 });
  });

  it('is null when there is nothing hidden', () => {
    expect(gapBetween(null, h(1, 3, 1, 3), 10)).toBeNull();
    expect(gapBetween(h(1, 3, 1, 3), h(4, 3, 4, 3), 10)).toBeNull();
    expect(gapBetween(h(8, 3, 8, 3), null, 10)).toBeNull();
  });

  it('handles a pure-deletion hunk, whose new start is the line before the change', () => {
    // new side covers line 5 and then nothing; next new line is 6.
    expect(gapBetween(h(5, 3, 5, 0), h(20, 3, 18, 3), 40)).toEqual({ fromNew: 6, toNew: 17, fromOld: 8 });
    // pure addition into an empty old range: old start is the line before.
    expect(gapBetween(null, h(4, 0, 5, 2), 10)).toEqual({ fromNew: 1, toNew: 4, fromOld: 1 });
  });
});
