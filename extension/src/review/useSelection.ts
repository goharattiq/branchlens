import { useCallback, useEffect, useRef, useState } from 'react';
import type { BranchList, Repo } from '../../../shared/types';
import { pickDefaults, refExists } from '../lib/defaults';
import { storage, type StorageShape } from '../lib/storage';
import { decodeUrlState, encodeUrlState, type UrlState } from '../lib/urlState';

export type RepoStateMap = StorageShape['repoState'];

const MAX_RECENT = 8;

export interface Selection {
  state: UrlState;
  setState(next: UrlState | ((cur: UrlState) => UrlState)): void;
  /** Saved per-repo state, or null until loaded from storage. */
  repoState: RepoStateMap | null;
  setRepoState(rs: RepoStateMap): void;
  selectRepo(id: string): void;
  selectBase(name: string): void;
  selectCompare(name: string): void;
  setTab(tab: UrlState['tab']): void;
}

/** The page's selection (repo / base / compare / tab / commits): initialised from the URL, mirrored back to it. */
export function useSelection(): Selection {
  const [state, setState] = useState<UrlState>(() => decodeUrlState(location.search));
  const [repoState, setRepoState] = useState<RepoStateMap | null>(null);

  useEffect(() => {
    let alive = true;
    void storage.get('repoState').then((rs) => { if (alive) setRepoState(rs); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    history.replaceState(null, '', '?' + encodeUrlState(state));
  }, [state]);

  return {
    state, setState, repoState, setRepoState,
    selectRepo: useCallback((id) => setState((s) => ({ tab: s.tab, repo: id })), []),
    selectBase: useCallback((base) => setState((s) => ({ ...s, base, commits: undefined })), []),
    selectCompare: useCallback((compare) => setState((s) => ({ ...s, compare, commits: undefined })), []),
    setTab: useCallback((tab) => setState((s) => ({ ...s, tab })), []),
  };
}

/**
 * Fills in a missing repo/base/compare from saved state and smart defaults, and records the settled
 * choice. `paused` holds it back while something else is deciding the selection (a GitHub hand-off),
 * so the two never fight over the same fields.
 */
export function useResolveSelection(
  sel: Selection,
  repos: Repo[],
  branches: BranchList | null,
  paused = false,
) {
  const { state, setState, repoState, setRepoState } = sel;
  const { repo, base, compare } = state;

  // 1. No repo yet: the most recently opened one.
  useEffect(() => {
    if (paused || repo || !repoState || repos.length === 0) return;
    const last = (r: Repo) => repoState[r.id]?.lastOpened ?? 0;
    const first = [...repos].sort((a, b) => last(b) - last(a))[0];
    setState((s) => (s.repo ? s : { ...s, repo: first.id }));
  }, [paused, repo, repoState, repos, setState]);

  // 2. Repo known and its branches loaded: repair/fill base and compare. Values the user (or URL) chose and that still exist are kept.
  useEffect(() => {
    if (paused || !repo || !repoState || !branches) return;
    const saved = repoState[repo];
    const keep = (cur: string | undefined, fallback: string | undefined) => (refExists(branches, cur) ? cur : fallback);
    const d = pickDefaults(branches, { base: keep(base, saved?.base), compare: keep(compare, saved?.compare) });
    const nextBase = refExists(branches, base) ? base : (d.base ?? undefined);
    const nextCompare = refExists(branches, compare) ? compare : (d.compare ?? undefined);
    if (nextBase !== base || nextCompare !== compare) {
      setState((s) => ({ ...s, base: nextBase, compare: nextCompare }));
    }
  }, [paused, repo, base, compare, repoState, branches, setState]);

  // 3. A settled, valid selection is remembered for the repo.
  const rsRef = useRef<RepoStateMap | null>(null);
  rsRef.current = repoState;
  const settled = !paused && !!repo && !!base && !!compare && !!branches
    && refExists(branches, base) && refExists(branches, compare);
  useEffect(() => {
    if (!settled || !repo || !base || !compare || !rsRef.current) return;
    const prev = rsRef.current[repo];
    // Most recently changed picker first.
    const changed = prev?.base === base && prev?.compare !== compare ? [compare, base] : [base, compare];
    const recent = [...changed, ...(prev?.recentBranches ?? [])];
    const recentBranches = recent.filter((n, i) => recent.indexOf(n) === i).slice(0, MAX_RECENT);
    const next = { ...rsRef.current, [repo]: { base, compare, recentBranches, lastOpened: Date.now() } };
    rsRef.current = next;
    setRepoState(next);
    void storage.set('repoState', next);
  }, [settled, repo, base, compare, setRepoState]);
}
