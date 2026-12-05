import type { BranchList } from '../../../shared/types';

// Spec §7.1: origin/HEAD's target first (passed in separately), then these.
const BASE_CANDIDATES = ['origin/main', 'origin/master', 'main', 'master', 'develop'];

const FULL_SHA = /^[0-9a-f]{40}$/i;

/** A full 40-hex object id: how a detached worktree is named as a compare. */
export const isFullSha = (name: string): boolean => FULL_SHA.test(name);

/**
 * Is `name` a selectable ref in this repo? 'HEAD' counts only while HEAD is detached. A full 40-hex sha
 * counts too: it is what a detached worktree is reviewed by. The host resolves it (and answers BAD_REF
 * for an unknown one, which the page shows).
 */
export function refExists(list: BranchList, name: string | undefined | null): name is string {
  if (!name) return false;
  if (name === 'HEAD') return list.current === null;
  if (isFullSha(name)) return true;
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
