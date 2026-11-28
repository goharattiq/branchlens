import { useMemo, useState } from 'react';
import type { RpcError } from '../lib/hostClient';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { CommitsSkeleton, FilesSkeleton } from '../ui/Skeleton';
import { CommitsTab } from './CommitsTab';
import { FilesPane } from './FilesPane';
import { Header, type Progress } from './Header';
import { useReviewData } from './useReviewData';
import { useCommitView } from './useCommitView';
import { useResolveSelection, useSelection } from './useSelection';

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

export function ReviewShell() {
  const sel = useSelection();
  const { state } = sel;
  const data = useReviewData(state);
  useResolveSelection(sel, data.repos, data.branches);
  const commitView = useCommitView(state, data.summary, sel.setState);
  // Reported by the Files tab; tagged with the comparison it belongs to so a stale value never shows.
  const [reported, setReported] = useState<{ key: string; progress: Progress } | null>(null);
  const filesKey = `${state.repo}\0${state.base}\0${state.compare}`;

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
  } else if (state.base === state.compare || (data.summary && data.summary.commits.length === 0)) {
    body = <Blankslate illustration="caughtUp" title="All caught up"><p>{NOTHING_TO_REVIEW}</p></Blankslate>;
  } else {
    const s = data.summary;
    body = (
      <div className="tab-body" data-testid="tab-body" data-tab={state.tab} role="tabpanel" aria-label={state.tab === 'commits' ? 'Commits' : 'Files changed'}>
        {state.tab === 'commits' && s && (
          <CommitsTab
            commits={s.commits} selection={commitView.selection} hint={commitView.hint}
            onSelect={commitView.select}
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

  return (
    <div className="page">
      <Header
        repos={sortedRepos} repoId={state.repo} base={state.base} compare={state.compare}
        branches={data.branches} recent={recent} summary={data.summary} tab={state.tab}
        progress={progress} fetching={data.fetching} fetchError={data.fetchError}
        onRepo={sel.selectRepo} onBase={sel.selectBase} onCompare={sel.selectCompare}
        onTab={sel.setTab} onFetch={() => void data.fetchRemote()} onRefresh={data.refresh}
      />
      <main className="main">{body}</main>
    </div>
  );
}
