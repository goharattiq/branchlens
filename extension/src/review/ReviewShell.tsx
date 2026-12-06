import { useMemo, useState } from 'react';
import type { RpcError } from '../lib/hostClient';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { CommitsSkeleton, FilesSkeleton } from '../ui/Skeleton';
import { AnalyticsTab } from './AnalyticsTab';
import { CommitsTab } from './CommitsTab';
import { FilesPane } from './FilesPane';
import { Header, type Progress } from './Header';
import { ReviewEnvContext } from './ReviewEnv';
import { checkoutFor } from '../lib/editor';
import { useReviewData } from './useReviewData';
import { useCommitView } from './useCommitView';
import { noticeWorthShowing, useGithubHandoff, type HandoffNotice } from './useGithubHandoff';
import { useResolveSelection, useSelection } from './useSelection';
import { UncommittedBanner } from './UncommittedBanner';

const NOTHING_TO_REVIEW = "Nothing to review — this branch has no commits that aren't on base.";

function ErrorView({ error, onRescan }: { error: RpcError; onRescan(): void }) {
  if (error.code === 'REPO_NOT_FOUND') {
    return (
      <Blankslate
        illustration="broken" title="Repo not found"
        action={<button type="button" className="button primary" onClick={onRescan}><Icon name="sync" />Rescan</button>}
      >
        <p>It may have been moved or deleted.</p>
      </Blankslate>
    );
  }
  if (error.code === 'NO_MERGE_BASE') {
    return <Blankslate illustration="broken" title="Nothing to compare"><p>These branches share no history.</p></Blankslate>;
  }
  if (error.code === 'NOT_IN_ROOTS') {
    return (
      <Blankslate
        illustration="folder" title="Repo outside your project folders"
        action={(
          <button type="button" className="button" onClick={() => void chrome.runtime.openOptionsPage()}>
            <Icon name="gear" />Open settings
          </button>
        )}
      >
        <p>This repo is outside your project folders. Add its folder in Settings.</p>
      </Blankslate>
    );
  }
  if (error.code === 'BAD_REF') {
    return <Blankslate illustration="branches" title="Branch not found"><p>Branch not found — pick another branch.</p></Blankslate>;
  }
  return <Blankslate illustration="broken" title="Something went wrong"><p role="alert">{error.message}</p></Blankslate>;
}

/** What a GitHub hand-off could not work out, above the review. */
function HandoffBanner({ notice, onDismiss }: { notice: HandoffNotice; onDismiss(): void }) {
  const missing = notice.missing.length > 0
    ? `${notice.missing.length === 1 ? 'Branch' : 'Branches'} ${notice.missing.join(', ')} not found locally.`
    : '';
  const message = notice.repoName === null
    ? `No local repository matches ${notice.slug}. Pick one from the Repo menu, or add its folder in Settings.`
    : notice.matchedBy === 'name'
      ? `${notice.slug} was matched to ${notice.repoName} by folder name — no git remote points at it. ${missing}`.trim()
      : missing;
  return (
    <div role="status" className="notice notice-attention handoff-notice">
      <Icon name="alert" />
      <span>Opened from GitHub: {message}</span>
      <button type="button" className="button icon-button" aria-label="Dismiss" onClick={onDismiss}>
        <Icon name="x" />
      </button>
    </div>
  );
}

export function ReviewShell() {
  const sel = useSelection();
  const { state } = sel;
  const data = useReviewData(state);
  const handoff = useGithubHandoff(sel, data.repos, data.branches, data.discovering);
  useResolveSelection(sel, data.repos, data.branches, handoff.pending);
  const commitView = useCommitView(state, data.summary, sel.setState);
  // Reported by the Files tab; tagged with the comparison it belongs to so a stale value never shows.
  const [reported, setReported] = useState<{ key: string; progress: Progress } | null>(null);
  const filesKey = `${state.repo}\0${state.base}\0${state.compare}`;
  // Analytics (like Commits and the GitHub link) is about what the branch committed, not what is on disk.
  const committedSummary = useMemo(() => {
    const s = data.summary;
    return s && s.files.some((f) => f.uncommitted) ? { ...s, files: s.files.filter((f) => !f.uncommitted) } : s;
  }, [data.summary]);

  // Most recently used repos first; ties keep discovery order (Array.sort is stable).
  const sortedRepos = useMemo(() => {
    const last = (id: string) => sel.repoState?.[id]?.lastOpened ?? 0;
    return [...data.repos].sort((a, b) => last(b.id) - last(a.id));
  }, [data.repos, sel.repoState]);

  const recent = (state.repo && sel.repoState?.[state.repo]?.recentBranches) || [];

  // After a rescan, a repo that is no longer found is dropped so the page falls back to another one.
  const rescanFor = async (stale: string | undefined) => {
    const found = await data.rescan();
    if (stale && found && !found.some((r) => r.id === stale)) {
      sel.setState((s) => (s.repo === stale ? { tab: s.tab } : s));
    }
  };

  let body: React.ReactNode;
  if (data.error) {
    body = <ErrorView error={data.error} onRescan={() => void rescanFor(state.repo)} />;
  } else if (!state.repo) {
    body = data.discovering
      ? (
        <div className="screen blankslate" aria-busy="true">
          <span className="spinner" aria-hidden="true" />
          <p className="blankslate-body">Scanning for repositories…</p>
        </div>
      )
      : (
        <Blankslate
          illustration="folder" title="No repositories yet"
          action={<button type="button" className="button primary" onClick={() => void data.rescan()}><Icon name="sync" />Rescan</button>}
        >
          <p>No git repositories found under your project folders.</p>
        </Blankslate>
      );
  } else if (data.loading || !data.branches) {
    body = (
      <div className="tab-body" aria-busy="true">
        <p className="sr-only">Loading…</p>
        {state.tab === 'commits' ? <div className="commits-tab"><CommitsSkeleton /></div> : <FilesSkeleton />}
      </div>
    );
  } else if (!state.base) {
    body = <Blankslate illustration="branches" title="Choose a base"><p>Pick a base branch to compare against.</p></Blankslate>;
  } else if (
    state.base === state.compare
    || (data.summary && data.summary.commits.length === 0 && !data.summary.files.some((f) => f.uncommitted))
  ) {
    body = <Blankslate illustration="caughtUp" title="All caught up"><p>{NOTHING_TO_REVIEW}</p></Blankslate>;
  } else {
    const s = data.summary;
    body = (
      <div
        className="tab-body" data-testid="tab-body" data-tab={state.tab} role="tabpanel"
        aria-label={state.tab === 'commits' ? 'Commits' : state.tab === 'analytics' ? 'Analytics' : 'Files changed'}
      >
        {state.tab === 'commits' && s && (
          <CommitsTab
            commits={s.commits} selection={commitView.selection} hint={commitView.hint}
            onSelect={commitView.select}
          />
        )}
        {state.tab === 'analytics' && committedSummary && state.repo && state.base && state.compare && (
          <AnalyticsTab
            summary={committedSummary} repoId={state.repo} base={state.base} compare={state.compare}
            onOpenFiles={() => sel.setTab('files')}
          />
        )}
        {state.tab === 'files' && s && state.repo && state.base && state.compare && (
          <FilesPane
            key={filesKey}
            summary={s} repoId={state.repo} base={state.base} compare={state.compare}
            view={commitView}
            onProgress={(p) => setReported({ key: filesKey, progress: p })}
          />
        )}
      </div>
    );
  }
  const progress = state.tab === 'files' && commitView.selection.kind === 'all' && data.summary && reported?.key === filesKey ? reported.progress : null;

  const env = useMemo(
    () => ({
      checkout: data.currentRepo && state.compare ? checkoutFor(data.currentRepo, data.branches, state.compare) : null,
      refresh: data.refresh,
    }),
    [data.currentRepo, data.branches, state.compare, data.refresh],
  );

  return (
    <ReviewEnvContext.Provider value={env}>
    <div className="page">
      <Header
        repos={sortedRepos} repoId={state.repo} base={state.base} compare={state.compare}
        branches={data.branches} currentRepo={data.currentRepo} recent={recent} summary={data.summary} tab={state.tab}
        progress={progress} fetching={data.fetching} refreshing={data.refreshing} fetchError={data.fetchError}
        onRepo={sel.selectRepo} onBase={sel.selectBase} onCompare={sel.selectCompare}
        onTab={sel.setTab} onFetch={() => void data.fetchRemote()} onRefresh={data.refresh}
        worktreesSupported={data.worktreesSupported} worktrees={data.worktrees} worktreesError={data.worktreesError}
      />
      {handoff.notice && noticeWorthShowing(handoff.notice) && (
        <HandoffBanner notice={handoff.notice} onDismiss={handoff.dismiss} />
      )}
      {state.tab === 'files' && data.worktreesSupported && !data.error && (
        <UncommittedBanner
          changes={data.worktreeChanges} include={data.includeUncommitted} included={!!data.summary?.worktreePath}
          notice={data.worktreeNotice} onChange={data.setIncludeUncommitted}
        />
      )}
      <main className="main">{body}</main>
    </div>
    </ReviewEnvContext.Provider>
  );
}
