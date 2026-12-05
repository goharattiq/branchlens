import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BranchList, CompareSummary, Repo, Worktree } from '../../../shared/types';
import { hostClient, RpcError } from '../lib/hostClient';
import { isFullSha, pickDefaults } from '../lib/defaults';
import { useWorktreesSupport } from '../lib/helperInfo';
import { storage } from '../lib/storage';
import { pruneViewed } from '../lib/viewed';
import type { UrlState } from '../lib/urlState';

/** Coming back to the tab re-reads local refs (new commits), but no more often than this. */
const VISIBLE_REFRESH_MS = 2000;

/** A value tagged with the request key it belongs to, so a stale answer is never shown for a newer key. */
interface Keyed<T> { key: string; value: T }
const forKey = <T,>(k: Keyed<T> | null, key: string): T | null => (k && k.key === key ? k.value : null);

/**
 * The working copy that has `compare` checked out: a linked worktree of the branch, the main copy for the
 * current branch (or a detached HEAD), or a detached linked worktree at that sha. Null when there is none;
 * undefined while what's needed to tell is still loading.
 */
function workingCopyFor(
  repo: Repo | null, list: BranchList | null, worktrees: Worktree[] | null, worktreesPending: boolean, compare: string,
): string | null | undefined {
  if (!list) return undefined;
  const linked = list.branches.find((b) => b.name === compare)?.worktreePath;
  if (linked) return linked;
  if (compare === list.current || compare === 'HEAD') return repo?.path ?? null;
  if (!isFullSha(compare)) return null;
  if (!worktrees) return worktreesPending ? undefined : null;
  return worktrees.find((w) => !w.isMain && w.head === compare)?.path ?? null;
}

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
  /** The compare's working copy and how many files in it have uncommitted changes; null when none (or unknown). */
  worktreeChanges: { path: string; count: number } | null;
  /** The stored "include uncommitted changes" choice for this repo + compare. */
  includeUncommitted: boolean;
  setIncludeUncommitted(on: boolean): void;
  /** Set when the stored worktree no longer has compare checked out, so the summary fell back to committed-only. */
  worktreeNotice: string | null;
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
  const worktreesSupport = useWorktreesSupport();
  const worktreesSupported = worktreesSupport === true;
  const [worktreesRes, setWorktreesRes] = useState<Keyed<Worktree[]> | null>(null);
  const [worktreesErr, setWorktreesErr] = useState<Keyed<string> | null>(null);
  const [includeStore, setIncludeStore] = useState<Record<string, boolean> | null>(null);
  /** The summary key whose worktree request failed, so it was re-read committed-only, and why. */
  const [lost, setLost] = useState<Keyed<string> | null>(null);
  const lostRef = useRef(lost);
  lostRef.current = lost;
  /** Set by an explicit refresh: try a worktree that failed before again (a return to the tab doesn't). */
  const retryWorktree = useRef(false);
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState<Keyed<RpcError> | null>(null);
  // Re-reading branches/commits keeps the old data on screen (it is keyed, so nothing clears), so the
  // Refresh button would otherwise give no sign it did anything. This drives its spinner, and disabling
  // it while true stops a second click piling on. It clears as soon as the re-read's results land.
  const [refreshing, setRefreshing] = useState(false);

  const reloadAll = useCallback(() => { setRefreshing(true); setReload((n) => n + 1); }, []);
  const refresh = useCallback(() => { retryWorktree.current = true; reloadAll(); }, [reloadAll]);

  // New local commits show up when the user comes back from their terminal or editor. The old data stays on
  // screen while the reload runs (results are keyed by repo/base/compare, which do not change).
  const lastVisibleRefresh = useRef(0);
  /** compareSummary requests not settled yet (a worktree summary can take a while on a big working tree). */
  const summariesInFlight = useRef(0);
  /**
   * Refresh on coming back, at most once per VISIBLE_REFRESH_MS (focus and visibilitychange often fire together),
   * and not while a summary is still being read: that would only queue another full read behind it.
   */
  const refreshOnReturn = useCallback(() => {
    if (summariesInFlight.current > 0) return;
    const now = Date.now();
    if (now - lastVisibleRefresh.current < VISIBLE_REFRESH_MS) return;
    lastVisibleRefresh.current = now;
    reloadAll();
  }, [reloadAll]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshOnReturn();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refreshOnReturn]);

  useEffect(() => {
    let alive = true;
    storage.get('includeUncommitted').then((v) => { if (alive) setIncludeStore(v); }, () => { if (alive) setIncludeStore({}); });
    const off = storage.onChange('includeUncommitted', setIncludeStore);
    return () => { alive = false; off(); };
  }, []);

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

  const worktreeList = wantWorktrees ? forKey(worktreesRes, worktreesKey) : null;
  const worktreesPending = wantWorktrees && !worktreeList && !forKey(worktreesErr, worktreesKey);
  const workingCopy = compare ? workingCopyFor(currentRepo, branchList, worktreeList, worktreesPending, compare) : null;
  const includeKey = repo && compare ? JSON.stringify([repo, compare]) : null;
  const includeUncommitted = !!includeKey && includeStore?.[includeKey] === true;
  // The worktree to read uncommitted changes from: null for none, undefined while that isn't known yet. The
  // summary waits for it only when the switch is on, so with it off requests are exactly as before.
  const summaryWorktree: string | null | undefined = includeStore === null ? undefined
    : !includeUncommitted ? null
    : worktreesSupport === null ? undefined
    : !worktreesSupport ? null
    : workingCopy;

  const setIncludeUncommitted = useCallback((on: boolean) => {
    if (!includeKey) return;
    if (on) setLost(null); // turning it on is a request to try the worktree, even after a fallback
    setIncludeStore((cur) => ({ ...cur, [includeKey]: on }));
    void (async () => {
      try {
        const store = await storage.get('includeUncommitted');
        await storage.set('includeUncommitted', { ...store, [includeKey]: on });
      } catch { /* the choice still applies to this page */ }
    })();
  }, [includeKey]);

  // While uncommitted changes are shown, coming back to the window re-reads them (there is no file watching).
  useEffect(() => {
    if (!summaryWorktree) return;
    window.addEventListener('focus', refreshOnReturn);
    return () => window.removeEventListener('focus', refreshOnReturn);
  }, [summaryWorktree, refreshOnReturn]);

  // The comparison itself.
  const summaryKey = `${repo}\0${base}\0${compare}\0${summaryWorktree ?? ''}`;
  const wantSummary = !!repo && !!base && !!compare && base !== compare;
  const summaryReady = summaryWorktree !== undefined;
  useEffect(() => {
    if (!wantSummary || !summaryReady) return;
    let alive = true;
    setSummaryErr(null);
    const plain = { repo, base, compare };
    // After a failure for this key, only an explicit refresh (or a new key) tries the worktree again.
    const tryWorktree = !!summaryWorktree && (retryWorktree.current || lostRef.current?.key !== summaryKey);
    retryWorktree.current = false;
    const load = tryWorktree
      ? hostClient.call<CompareSummary>('compareSummary', { ...plain, worktreePath: summaryWorktree }).then(
        (s) => { if (alive) setLost(null); return s; },
        async (e) => {
          // Whatever went wrong reading the disk (worktree moved on, git failed, too slow), the committed
          // changes are still worth showing; the banner says why and keeps "Hide them" in reach.
          const err = toRpcError(e);
          const why = err.code === 'BAD_PARAMS'
            ? `That worktree no longer has ${compare} checked out.`
            : `Couldn't read uncommitted changes: ${err.message}`;
          const s = await hostClient.call<CompareSummary>('compareSummary', plain);
          if (alive) setLost({ key: summaryKey, value: why });
          return s;
        },
      )
      : hostClient.call<CompareSummary>('compareSummary', plain);
    summariesInFlight.current++;
    // Counted until it settles, even if this effect is cleaned up first: the host is still working on it.
    void load.finally(() => { summariesInFlight.current--; }).catch(() => {});
    load.then(
      (s) => { if (alive) setSummaryRes({ key: summaryKey, value: s }); },
      (e) => { if (alive) setSummaryErr({ key: summaryKey, value: toRpcError(e) }); },
    );
    return () => { alive = false; };
  }, [wantSummary, summaryReady, summaryKey, summaryWorktree, repo, base, compare, reload]);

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
  const changedFiles = worktreesSupported && workingCopy && worktreeList
    ? worktreeList.find((w) => w.path === workingCopy || (w.isMain && workingCopy === currentRepo?.path))?.changedFiles
    : null;

  return {
    repos, currentRepo, branches, summary, worktreesSupported,
    worktrees: worktreeList,
    worktreesError: wantWorktrees ? forKey(worktreesErr, worktreesKey) : null,
    worktreeChanges: workingCopy && changedFiles ? { path: workingCopy, count: changedFiles } : null,
    includeUncommitted, setIncludeUncommitted,
    worktreeNotice: summary ? forKey(lost, summaryKey) : null,
    mergeBase: summary?.mergeBase ?? null,
    loading, error, discovering, fetching, refreshing,
    fetchError: repo ? forKey(fetchErr, repo) : null,
    refresh, fetchRemote, rescan,
  };
}
