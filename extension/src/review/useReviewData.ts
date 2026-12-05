import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BranchList, CompareSummary, Repo, Worktree } from '../../../shared/types';
import { hostClient, RpcError } from '../lib/hostClient';
import { pickDefaults } from '../lib/defaults';
import { useWorktreesSupported } from '../lib/helperInfo';
import { storage } from '../lib/storage';
import { pruneViewed } from '../lib/viewed';
import type { UrlState } from '../lib/urlState';

/** Coming back to the tab re-reads local refs (new commits), but no more often than this. */
const VISIBLE_REFRESH_MS = 2000;

/** A value tagged with the request key it belongs to, so a stale answer is never shown for a newer key. */
interface Keyed<T> { key: string; value: T }
const forKey = <T,>(k: Keyed<T> | null, key: string): T | null => (k && k.key === key ? k.value : null);

function toRpcError(e: unknown): RpcError {
  return e instanceof RpcError ? e : new RpcError('GIT_FAILED', e instanceof Error ? e.message : String(e));
}

export interface ReviewData {
  /** Discovered repos, minus hidden ones. */
  repos: Repo[];
  currentRepo: Repo | null;
  branches: BranchList | null;
  summary: CompareSummary | null;
  /** Whether the git helper can list worktrees at all; the feature is hidden when it can't. */
  worktreesSupported: boolean;
  /** Working copies of the repo, loaded with the branches (so the panel opens without waiting); null until then. */
  worktrees: Worktree[] | null;
  /** Why the worktrees could not be listed. Kept apart from `error`: a failure here never replaces the review. */
  worktreesError: string | null;
  mergeBase: string | null;
  loading: boolean;
  /** Failure of the repo scan (only when there is nothing to show), branch listing or comparison. */
  error: RpcError | null;
  /** True until the first background repo scan settles. */
  discovering: boolean;
  fetching: boolean;
  /** True from a Refresh click until the re-read lands, so the button can show it and block repeats. */
  refreshing: boolean;
  fetchError: RpcError | null;
  /** Reload branches and the comparison (also done when the page becomes visible again). */
  refresh(): void;
  /** `git fetch --prune`, then reload (also after a failure). A failure lands in `fetchError` and does not disturb the review. */
  fetchRemote(): Promise<void>;
  /** Rediscover repos under the project folders, then reload. Resolves to the repos found (null if the scan failed). */
  rescan(): Promise<Repo[] | null>;
}

export function useReviewData(state: UrlState): ReviewData {
  const { repo, base, compare } = state;
  const [allRepos, setAllRepos] = useState<Repo[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [discovering, setDiscovering] = useState(true);
  const [discoverError, setDiscoverError] = useState<RpcError | null>(null);
  const [reload, setReload] = useState(0);
  const [branchesRes, setBranchesRes] = useState<Keyed<BranchList> | null>(null);
  const [branchesErr, setBranchesErr] = useState<Keyed<RpcError> | null>(null);
  const [summaryRes, setSummaryRes] = useState<Keyed<CompareSummary> | null>(null);
  const [summaryErr, setSummaryErr] = useState<Keyed<RpcError> | null>(null);
  const worktreesSupported = useWorktreesSupported();
  const [worktreesRes, setWorktreesRes] = useState<Keyed<Worktree[]> | null>(null);
  const [worktreesErr, setWorktreesErr] = useState<Keyed<string> | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState<Keyed<RpcError> | null>(null);
  // Re-reading branches/commits keeps the old data on screen (it is keyed, so nothing clears), so the
  // Refresh button would otherwise give no sign it did anything. This drives its spinner, and disabling
  // it while true stops a second click piling on. It clears as soon as the re-read's results land.
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(() => { setRefreshing(true); setReload((n) => n + 1); }, []);

  // New local commits show up when the user comes back from their terminal or editor. The old data stays on
  // screen while the reload runs (results are keyed by repo/base/compare, which do not change).
  const lastVisibleRefresh = useRef(0);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastVisibleRefresh.current < VISIBLE_REFRESH_MS) return;
      lastVisibleRefresh.current = now;
      refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refresh]);

  const discover = useCallback(async (): Promise<Repo[] | null> => {
    setDiscovering(true);
    try {
      const repos = await hostClient.call<Repo[]>('discoverRepos');
      setAllRepos(repos);
      setDiscoverError(null);
      await storage.set('repoCache', { repos, scannedAt: Date.now() });
      return repos;
    } catch (e) {
      setDiscoverError(toRpcError(e));
      return null;
    } finally {
      setDiscovering(false);
    }
  }, []);

  // Cached repos first, then a background rescan; switching must never wait on a filesystem walk.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [cache, hiddenRepos] = await Promise.all([storage.get('repoCache'), storage.get('hiddenRepos')]);
      if (!alive) return;
      setHidden(hiddenRepos);
      // Don't clobber a scan that already finished while the cache was loading.
      setAllRepos((cur) => (cur.length > 0 ? cur : (cache?.repos ?? [])));
      await discover();
    })();
    const off = storage.onChange('hiddenRepos', setHidden);
    return () => { alive = false; off(); };
  }, [discover]);

  const repos = useMemo(
    () => allRepos.filter((r) => !hidden.includes(r.id) && !hidden.includes(r.path)),
    [allRepos, hidden],
  );
  const currentRepo = useMemo(() => allRepos.find((r) => r.id === repo) ?? null, [allRepos, repo]);

  // Branches for the selected repo.
  useEffect(() => {
    if (!repo) return;
    let alive = true;
    setBranchesErr(null);
    hostClient.call<BranchList>('listBranches', { repo }).then(
      async (list) => {
        if (!alive) return;
        setRefreshing(false);
        setBranchesRes({ key: repo, value: list });
        try {
          const store = await storage.get('viewed');
          const pruned = pruneViewed(store, repo, new Set(list.branches.map((b) => b.name)));
          if (Object.keys(pruned).length !== Object.keys(store).length) await storage.set('viewed', pruned);
        } catch { /* pruning is housekeeping; never let it break the page */ }
      },
      (e) => { if (alive) { setRefreshing(false); setBranchesErr({ key: repo, value: toRpcError(e) }); } },
    );
    return () => { alive = false; };
  }, [repo, reload]);

  // Worktrees, alongside the branches: same triggers (page load, repo change, Refresh, Fetch), plus the base,
  // which the ahead/behind counts are measured against. They wait for the branches so the base has had its
  // chance to resolve; with no base to be had they load without one (ahead/behind come back null) rather than
  // leave the panel waiting. Opening the panel reads this; it never refetches.
  const worktreesKey = `${repo}\0${base ?? ''}`;
  const branchList = repo ? forKey(branchesRes, repo) : null;
  const baseSettled = !!base || (!!branchList && pickDefaults(branchList, { compare }).base === null);
  const wantWorktrees = worktreesSupported && !!repo && !!branchList && baseSettled;
  useEffect(() => {
    if (!wantWorktrees) return;
    let alive = true;
    setWorktreesErr(null);
    hostClient.call<Worktree[]>('listWorktrees', base ? { repo, base } : { repo }).then(
      (list) => { if (alive) setWorktreesRes({ key: worktreesKey, value: list }); },
      (e) => { if (alive) setWorktreesErr({ key: worktreesKey, value: toRpcError(e).message }); },
    );
    return () => { alive = false; };
  }, [wantWorktrees, worktreesKey, repo, base, reload]);

  // The comparison itself.
  const summaryKey = `${repo}\0${base}\0${compare}`;
  const wantSummary = !!repo && !!base && !!compare && base !== compare;
  useEffect(() => {
    if (!wantSummary) return;
    let alive = true;
    setSummaryErr(null);
    hostClient.call<CompareSummary>('compareSummary', { repo, base, compare }).then(
      (s) => { if (alive) setSummaryRes({ key: summaryKey, value: s }); },
      (e) => { if (alive) setSummaryErr({ key: summaryKey, value: toRpcError(e) }); },
    );
    return () => { alive = false; };
  }, [wantSummary, summaryKey, repo, base, compare, reload]);

  const fetchRemote = useCallback(async () => {
    if (!repo) return;
    setFetching(true);
    setFetchErr(null);
    try {
      await hostClient.call('fetch', { repo });
    } catch (e) {
      setFetchErr({ key: repo, value: toRpcError(e) });
    } finally {
      setFetching(false);
      refresh(); // even a failed fetch: local branches may have moved
    }
  }, [repo, refresh]);

  const rescan = useCallback(async () => {
    const found = await discover();
    refresh();
    return found;
  }, [discover, refresh]);

  const branches = repo ? forKey(branchesRes, repo) : null;
  const summary = wantSummary ? forKey(summaryRes, summaryKey) : null;
  const branchError = repo ? forKey(branchesErr, repo) : null;
  const summaryError = wantSummary ? forKey(summaryErr, summaryKey) : null;
  const error = branchError ?? summaryError ?? (allRepos.length === 0 ? discoverError : null);
  const loading = !error && ((!!repo && !branches) || (wantSummary && !summary));

  return {
    repos, currentRepo, branches, summary, worktreesSupported,
    worktrees: wantWorktrees ? forKey(worktreesRes, worktreesKey) : null,
    worktreesError: wantWorktrees ? forKey(worktreesErr, worktreesKey) : null,
    mergeBase: summary?.mergeBase ?? null,
    loading, error, discovering, fetching, refreshing,
    fetchError: repo ? forKey(fetchErr, repo) : null,
    refresh, fetchRemote, rescan,
  };
}
