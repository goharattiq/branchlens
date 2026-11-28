import type { BranchList } from '../../../shared/types';

// Spec §7.1: origin/HEAD's target first (passed in separately), then these.
const BASE_CANDIDATES = ['origin/main', 'origin/master', 'main', 'master', 'develop'];

/** Is `name` a selectable ref in this repo? 'HEAD' counts only while HEAD is detached. */
export function refExists(list: BranchList, name: string | undefined | null): name is string {
  if (!name) return false;
  if (name === 'HEAD') return list.current === null;
  return list.branches.some((b) => b.name === name);
}

/**
 * Smart defaults for a repo. Saved values win while they still exist; compare falls back to the
 * checked-out branch ('HEAD' when detached); base falls back to origin's default branch, then the
 * usual suspects, never equal to compare.
 */
export function pickDefaults(
  list: BranchList,
  saved?: { base?: string; compare?: string },
): { base: string | null; compare: string | null } {
  const compare = refExists(list, saved?.compare) ? saved!.compare! : (list.current ?? 'HEAD');
  const candidates = [saved?.base, list.originHead, ...BASE_CANDIDATES];
  const base = candidates.find((c): c is string => refExists(list, c) && c !== compare) ?? null;
  return { base, compare };
}
