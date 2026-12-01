import type { DiffLine, Hunk } from './diffParse';

/**
 * Word-level highlighting inside changed lines, as GitHub, delta and diff2html do it: a removed line
 * and the added line it was paired with are compared token by token, and the tokens that differ are
 * marked. Lines that share too little are left whole — marking most of a line says nothing.
 */

/** Half-open character range `[start, end)` within a line's text. */
export type Range = readonly [start: number, end: number];

/** Words, runs of whitespace, and single punctuation characters. */
const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

/** Lines longer than this are not word-diffed (cost grows with the product of token counts). */
const MAX_LINE = 1000;
const MAX_CELLS = 40_000;
/** Below this share of unchanged characters the pair is treated as unrelated lines. */
const MIN_SIMILARITY = 0.4;

function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

/**
 * Merges ranges that touch or are separated only by whitespace, so `a b` reads as one change, and
 * trims whitespace off each end (a highlighted space looks like a rendering glitch). A range that
 * is only whitespace survives only when the change is nothing but whitespace.
 */
function merge(ranges: Range[], text: string): Range[] {
  const out: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const last = out[out.length - 1];
    if (last && /^\s*$/.test(text.slice(last[1], s))) last[1] = e;
    else out.push([s, e]);
  }
  return out.map(([s, e]): Range => {
    let a = s;
    let b = e;
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    return a < b ? [a, b] : [s, e];
  });
}

/**
 * The changed character ranges of `a` (removed) and `b` (added), or null when the two lines are not
 * similar enough (or too long) for word marks to help.
 */
export function wordRanges(a: string, b: string): { old: Range[]; new: Range[] } | null {
  if (a === b || a.length > MAX_LINE || b.length > MAX_LINE) return null;
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length * tb.length > MAX_CELLS || ta.length === 0 || tb.length === 0) return null;

  // Longest common subsequence over tokens.
  const n = ta.length;
  const m = tb.length;
  const dp = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] = ta[i] === tb[j]
        ? dp[(i + 1) * (m + 1) + j + 1] + 1
        : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
    }
  }

  const keepA = new Array<boolean>(n).fill(false);
  const keepB = new Array<boolean>(m).fill(false);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (ta[i] === tb[j]) { keepA[i++] = true; keepB[j++] = true; }
    else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) i++;
    else j++;
  }

  const common = ta.reduce((sum, t, i) => sum + (keepA[i] ? t.length : 0), 0);
  if (common / Math.max(a.length, b.length) < MIN_SIMILARITY) return null;

  const ranges = (tokens: string[], keep: boolean[]) => {
    const out: Range[] = [];
    let at = 0;
    tokens.forEach((t, i) => {
      if (!keep[i]) out.push([at, at + t.length]);
      at += t.length;
    });
    return out;
  };
  return { old: merge(ranges(ta, keepA), a), new: merge(ranges(tb, keepB), b) };
}

/**
 * Word ranges for every changed line of the hunks that has a partner: within each run of removals
 * followed by additions, the k-th removed line pairs with the k-th added one (as in split view).
 */
export function hunkWordRanges(hunks: Hunk[]): WeakMap<DiffLine, Range[]> {
  const out = new WeakMap<DiffLine, Range[]>();
  for (const h of hunks) {
    const { lines } = h;
    let i = 0;
    while (i < lines.length) {
      if (lines[i].type === 'ctx') { i++; continue; }
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i].type === 'del') dels.push(lines[i++]);
      while (i < lines.length && lines[i].type === 'add') adds.push(lines[i++]);
      for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
        const r = wordRanges(dels[k].text, adds[k].text);
        if (r) {
          if (r.old.length > 0) out.set(dels[k], r.old);
          if (r.new.length > 0) out.set(adds[k], r.new);
        }
      }
    }
  }
  return out;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/**
 * Wraps the character ranges of a line in `<mark class="…">` (default `diff-word`) inside `html`, which is the
 * line as highlight.js renders it (or escaped plain text): `<span>` tags and HTML entities, nothing
 * else. Offsets count characters of the original text, so an entity counts as one. A mark that would
 * straddle a tag is closed before it and reopened after, which keeps the nesting valid.
 */
export function markRanges(html: string, ranges: readonly Range[], className = 'diff-word'): string {
  if (ranges.length === 0) return html;
  const OPEN = `<mark class="${className}">`;
  const CLOSE = '</mark>';
  let out = '';
  let pos = 0; // text offset
  let r = 0; // current range index
  let open = false;
  const sync = () => {
    while (r < ranges.length && pos >= ranges[r][1]) {
      if (open) { out += CLOSE; open = false; }
      r++;
    }
    const want = r < ranges.length && pos >= ranges[r][0] && pos < ranges[r][1];
    if (want && !open) { out += OPEN; open = true; }
  };
  for (let i = 0; i < html.length;) {
    const tagEnd = html[i] === '<' ? html.indexOf('>', i) : -1;
    if (tagEnd !== -1) {
      const end = tagEnd;
      const tag = html.slice(i, end + 1);
      if (open) { out += CLOSE; open = false; }
      out += tag;
      i = end + 1;
      continue;
    }
    sync();
    const entityEnd = html[i] === '&' ? html.indexOf(';', i) : -1;
    if (entityEnd !== -1) {
      out += html.slice(i, entityEnd + 1);
      i = entityEnd + 1;
    } else {
      out += html[i];
      i++;
    }
    pos++;
  }
  if (open) out += CLOSE;
  return out;
}
