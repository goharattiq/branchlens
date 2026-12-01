import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../src/lib/diffParse';
import { escapeHtml, hunkWordRanges, markRanges, wordRanges } from '../src/lib/wordDiff';

const slice = (text: string, ranges: ReadonlyArray<readonly [number, number]>) => ranges.map(([s, e]) => text.slice(s, e));

describe('wordRanges', () => {
  it('marks only the words that changed', () => {
    const a = 'export const greeting = "hello world";';
    const b = 'export const greeting = "hello there";';
    const r = wordRanges(a, b)!;
    expect(slice(a, r.old)).toEqual(['world']);
    expect(slice(b, r.new)).toEqual(['there']);
  });

  it('joins neighbouring changes separated only by whitespace', () => {
    const a = 'return a + b;';
    const b = 'return x y + b;';
    const r = wordRanges(a, b)!;
    expect(slice(b, r.new)).toEqual(['x y']);
  });

  it('marks a pure insertion on the new side only', () => {
    const r = wordRanges('f(a, b)', 'f(a, b, c)')!;
    expect(r.old).toEqual([]);
    expect(slice('f(a, b, c)', r.new)).toEqual([', c']);
  });

  it('gives up on lines that have little in common, identical lines, and very long lines', () => {
    expect(wordRanges('alpha beta gamma', 'completely different text here')).toBeNull();
    expect(wordRanges('same', 'same')).toBeNull();
    expect(wordRanges('x'.repeat(1001), 'y')).toBeNull();
  });

  it('handles unicode words', () => {
    const r = wordRanges('größe = 1', 'größe = 2')!;
    expect(slice('größe = 2', r.new)).toEqual(['2']);
  });
});

describe('hunkWordRanges', () => {
  it('pairs the k-th removed line with the k-th added line of each run', () => {
    const { hunks } = parseUnifiedDiff([
      '@@ -1,3 +1,3 @@', ' keep', '-let a = 1;', '-let b = 2;', '+let a = 10;', '+let b = 2; // two', '',
    ].join('\n'));
    const marks = hunkWordRanges(hunks);
    const [, delA, delB, addA, addB] = hunks[0].lines;
    expect(slice(delA.text, marks.get(delA)!)).toEqual(['1']);
    expect(slice(addA.text, marks.get(addA)!)).toEqual(['10']);
    expect(marks.get(delB)).toBeUndefined(); // nothing removed from it
    expect(slice(addB.text, marks.get(addB)!)).toEqual(['// two']);
    expect(marks.get(hunks[0].lines[0])).toBeUndefined();
  });

  it('leaves unpaired lines alone', () => {
    const { hunks } = parseUnifiedDiff(['@@ -1,1 +1,2 @@', '-a b', '+a c', '+brand new', ''].join('\n'));
    const marks = hunkWordRanges(hunks);
    expect(marks.get(hunks[0].lines[2])).toBeUndefined();
  });
});

describe('markRanges', () => {
  it('wraps ranges in plain escaped text, counting entities as one character', () => {
    expect(markRanges(escapeHtml('a<b c'), [[1, 3]])).toBe('a<mark class="diff-word">&lt;b</mark> c');
  });

  it('closes and reopens a mark around highlight.js tags so nesting stays valid', () => {
    const html = 'x = <span class="hljs-string">"hi"</span>;';
    // text: x = "hi";  -> mark `= "h` (offsets 2..6)
    expect(markRanges(html, [[2, 6]])).toBe(
      'x <mark class="diff-word">= </mark><span class="hljs-string"><mark class="diff-word">"h</mark>i"</span>;',
    );
  });

  it('returns the input untouched without ranges, and survives a stray & or <', () => {
    expect(markRanges('a & b', [])).toBe('a & b');
    expect(markRanges('a & b', [[0, 1]])).toBe('<mark class="diff-word">a</mark> & b');
    expect(markRanges('1 < 2', [[4, 5]])).toBe('1 < <mark class="diff-word">2</mark>');
  });
});
