import type { Commit } from '../../../shared/types';

export type Selection =
  | { kind: 'all' }
  | { kind: 'commit'; sha: string }
  | { kind: 'range'; shas: string[] }
  | { kind: 'merge'; sha: string };

export const MERGE_HINT =
  'Ranges stop at merges so develop\'s changes aren\'t shown as yours. Use "Show all changes" for the whole branch.';

/**
 * Rows `i` and `i + 1` of the newest-first list are one straight step of history: the older one is the
 * newer one's first parent. `--topo-order` lists what a merge brought in right after the merge, next to the
 * branch's own commits, so adjacent rows are not necessarily parent and child.
 */
const linked = (commits: Commit[], i: number): boolean => commits[i].parents[0] === commits[i + 1]?.sha;

/** The commit a shift-click extends from, when nothing more specific is known. */
function anchorOf(sel: Selection): string | null {
  return sel.kind === 'commit' || sel.kind === 'merge' ? sel.sha : null;
}

/**
 * Click / shift-click on a commit row. `commits` is newest first.
 * `anchor` is the last plain-clicked commit; when omitted it is the single selected commit (if any).
 * Ranges never include a merge commit and only follow a straight first-parent chain: they stop just before
 * a merge or wherever the chain breaks.
 */
export function clickCommit(
  commits: Commit[],
  current: Selection,
  sha: string,
  shift: boolean,
  anchor?: string | null,
): { selection: Selection; hint: string | null } {
  const target = commits.findIndex((c) => c.sha === sha);
  if (target < 0) return { selection: current, hint: null };
  const plain: Selection = commits[target].isMerge ? { kind: 'merge', sha } : { kind: 'commit', sha };
  if (!shift) return { selection: plain, hint: null };

  const anchorSha = anchor === undefined ? anchorOf(current) : anchor;
  const from = anchorSha ? commits.findIndex((c) => c.sha === anchorSha) : -1;
  if (from < 0) return { selection: plain, hint: null };
  if (commits[target].isMerge) return { selection: current, hint: MERGE_HINT };
  if (commits[from].isMerge) return { selection: plain, hint: MERGE_HINT };

  const step = target >= from ? 1 : -1;
  const picked: string[] = [];
  let stopped = false;
  for (let i = from; ; i += step) {
    if (commits[i].isMerge) { stopped = true; break; }
    picked.push(commits[i].sha);
    if (i === target) break;
    if (!linked(commits, Math.min(i, i + step))) { stopped = true; break; }
  }
  if (step < 0) picked.reverse(); // newest first
  const hint = stopped ? MERGE_HINT : null;
  return picked.length === 1
    ? { selection: { kind: 'commit', sha: picked[0] }, hint }
    : { selection: { kind: 'range', shas: picked }, hint };
}

/** Oldest and newest selected commit for `commitRangeSummary`; null when the summary / merge diff applies. */
export function selectionRange(sel: Selection): { fromCommit: string; toCommit: string } | null {
  if (sel.kind === 'commit') return { fromCommit: sel.sha, toCommit: sel.sha };
  if (sel.kind === 'range') return { fromCommit: sel.shas[sel.shas.length - 1], toCommit: sel.shas[0] };
  return null;
}

/** Selected SHAs from the URL → selection. Anything that isn't one commit or a straight chain of the list means "all". */
export function selectionFromUrl(commits: Commit[], shas: string[] | undefined): Selection {
  const all: Selection = { kind: 'all' };
  if (!shas || shas.length === 0) return all;
  const idx = [...new Set(shas)].map((s) => commits.findIndex((c) => c.sha === s));
  if (idx.some((i) => i < 0)) return all;
  if (idx.length === 1) {
    const c = commits[idx[0]];
    return c.isMerge ? { kind: 'merge', sha: c.sha } : { kind: 'commit', sha: c.sha };
  }
  idx.sort((a, b) => a - b);
  const chain = idx.every((v, i) => i === 0 || (v === idx[i - 1] + 1 && linked(commits, idx[i - 1])));
  if (!chain || idx.some((i) => commits[i].isMerge)) return all;
  return { kind: 'range', shas: idx.map((i) => commits[i].sha) };
}

export function selectionToUrl(sel: Selection): string[] | undefined {
  if (sel.kind === 'all') return undefined;
  return sel.kind === 'range' ? sel.shas : [sel.sha];
}

export const selectionKey = (sel: Selection): string => JSON.stringify(sel);
