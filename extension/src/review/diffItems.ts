import { diffLayout, type DiffMode } from '../lib/diffMode';
import { gapBetween, toSplitRows, type DiffLine, type Hunk } from '../lib/diffParse';
import type { Finding } from '../lib/preflight';

/** How many hidden lines one click reveals. */
export const EXPAND_STEP = 20;
/** `git diff --unified=3`: a last hunk with fewer trailing context lines than this ends at the end of the file. */
const CONTEXT = 3;

/** Lines revealed from each edge of a gap; `top` hugs the previous hunk, `bottom` hugs the next one. */
export interface GapExpansion { top: number; bottom: number }
export type Expansions = Record<number, GapExpansion>;

/**
 * `retry`: the message comes with a Retry button (a failure that may go away, unlike "too large");
 * `retryLabel` names that button when it does something else than retry (default "Retry").
 */
export type Controls = { kind: 'on' } | { kind: 'off' } | { kind: 'message'; text: string; retry: boolean; retryLabel?: string };
export type ExpandDir = 'up' | 'down' | 'all';

export type Item =
  | { kind: 'hunk'; key: string; header: string }
  | { kind: 'line'; key: string; line: DiffLine }
  | { kind: 'pair'; key: string; left: DiffLine | null; right: DiffLine | null }
  | { kind: 'expand'; key: string; gap: number; hidden: number | null; dirs: ExpandDir[] }
  | { kind: 'note'; key: string; text: string; retry: boolean; retryLabel?: string }
  /** Pre-flight: what was found in the block of lines that follows. */
  | { kind: 'finding'; key: string; findings: Finding[] };

const trailingContext = (h: Hunk) => {
  let n = 0;
  for (let i = h.lines.length - 1; i >= 0 && h.lines[i].type === 'ctx'; i--) n++;
  return n;
};

/** Gap index i lies before hunk i; the last gap (i === hunks.length) lies after the last hunk. */
function gapOf(hunks: Hunk[], i: number, total: number) {
  return gapBetween(hunks[i - 1] ?? null, hunks[i] ?? null, total);
}

/** Applies one expand click. `lines` is the full file, so the gap size is exact. */
export function applyExpand(
  cur: Expansions, hunks: Hunk[], gapIdx: number, dir: ExpandDir, totalLines: number,
): Expansions {
  const gap = gapOf(hunks, gapIdx, totalLines);
  if (!gap) return cur;
  const e = cur[gapIdx] ?? { top: 0, bottom: 0 };
  const remaining = gap.toNew - gap.fromNew + 1 - e.top - e.bottom;
  if (remaining <= 0) return cur;
  const n = dir === 'all' ? remaining : Math.min(EXPAND_STEP, remaining);
  // 'down' reveals from the previous hunk's edge; 'up' (and the file start) from the next hunk's edge.
  const fromTop = dir === 'down' || (dir === 'all' && gapIdx > 0);
  return { ...cur, [gapIdx]: fromTop ? { ...e, top: e.top + n } : { ...e, bottom: e.bottom + n } };
}

/** The rows to render for one file in the unified or split layout. */
export function buildItems(
  hunks: Hunk[], expansions: Expansions, content: string[] | null, mode: DiffMode, controls: Controls,
): Item[] {
  const items: Item[] = [];
  const layout = diffLayout(mode);
  const total = content ? content.length : Infinity;
  const ctx = (gap: { fromNew: number; fromOld: number }, newNo: number): DiffLine => ({
    type: 'ctx', newNo, oldNo: newNo + (gap.fromOld - gap.fromNew), text: content?.[newNo - 1] ?? '',
  });
  const pushLine = (key: string, line: DiffLine) =>
    items.push(layout === 'unified' ? { kind: 'line', key, line } : { kind: 'pair', key, left: line, right: line });

  for (let i = 0; i <= hunks.length; i++) {
    if (hunks.length === 0) break;
    const last = i === hunks.length;
    const gap = gapOf(hunks, i, total);
    // Before the file length is known, a last hunk with short trailing context already ends at the file's end.
    const hasGap = gap && !(last && !content && trailingContext(hunks[i - 1]) < CONTEXT);
    if (gap && hasGap) {
      const size = gap.toNew - gap.fromNew + 1;
      const e = expansions[i] ?? { top: 0, bottom: 0 };
      const top = i === 0 ? 0 : Math.min(e.top, size);
      const bottom = last ? 0 : Math.min(e.bottom, size - top);
      for (let k = 0; k < top; k++) pushLine(`g${i}-${gap.fromNew + k}`, ctx(gap, gap.fromNew + k));
      const remaining = size - top - bottom;
      if (remaining > 0 && controls.kind === 'on') {
        const known = Number.isFinite(size);
        const dirs: ExpandDir[] = known && remaining <= EXPAND_STEP ? ['all'] : [
          ...(i < hunks.length ? ['up' as const] : []),
          ...(i > 0 ? ['down' as const] : []),
        ];
        items.push({ kind: 'expand', key: `x${i}`, gap: i, hidden: known ? remaining : null, dirs });
      } else if (remaining > 0 && controls.kind === 'message') {
        items.push({ kind: 'note', key: `x${i}`, text: controls.text, retry: controls.retry, retryLabel: controls.retryLabel });
      }
      for (let k = bottom - 1; k >= 0; k--) pushLine(`g${i}-${gap.toNew - k}`, ctx(gap, gap.toNew - k));
    }
    if (last) break;
    const h = hunks[i];
    items.push({ kind: 'hunk', key: `h${i}`, header: h.header });
    if (layout === 'unified') h.lines.forEach((line, j) => items.push({ kind: 'line', key: `h${i}-${j}`, line }));
    else toSplitRows(h).forEach((r, j) => items.push({ kind: 'pair', key: `h${i}-${j}`, left: r.left, right: r.right }));
  }
  return items;
}

/** Pre-flight rows: each block of findings as a header, then its lines (unified layout). */
export function buildPreflightItems(blocks: Array<{ findings: Finding[]; lines: DiffLine[] }>): Item[] {
  const items: Item[] = [];
  blocks.forEach((b, i) => {
    items.push({ kind: 'finding', key: `f${i}`, findings: b.findings });
    b.lines.forEach((line, j) => items.push({ kind: 'line', key: `f${i}-${j}`, line }));
  });
  return items;
}
