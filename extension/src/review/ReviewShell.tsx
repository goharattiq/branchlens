import { useMemo, useState } from 'react';
import type { RpcError } from '../lib/hostClient';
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
      <div className="screen">
        <h2>Repo not found</h2>
        <p>It may have been moved or deleted.</p>
        <button type="button" className="button" onClick={onRescan}>Rescan</button>
      </div>
    );
  }
  if (error.code === 'NO_MERGE_BASE') {
    return <div className="screen"><p>These branches share no history.</p></div>;
  }
  if (error.code === 'NOT_IN_ROOTS') {
    return <div className="screen"><p>This repo is outside your project folders. Add its folder in Settings.</p></div>;
  }
  if (error.code === 'BAD_REF') {
    return <div className="screen"><p>Branch not found — pick another branch.</p></div>;
  }
  return <div className="screen"><p role="alert">{error.message}</p></div>;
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
      ? <div className="screen"><p>Scanning for repositories…</p></div>
      : (
        <div className="screen">
          <p>No git repositories found under your project folders.</p>
          <button type="button" className="button" onClick={() => void data.rescan()}>Rescan</button>
        </div>
      );
  } else if (data.loading || !data.branches) {
    body = <div className="screen"><p>Loading…</p></div>;
  } else if (!state.base) {
    body = <div className="screen"><p>Pick a base branch to compare against.</p></div>;
  } else if (state.base === state.compare || (data.summary && data.summary.commits.length === 0)) {
    body = <div className="screen"><p>{NOTHING_TO_REVIEW}</p></div>;
  } else {
    const s = data.summary;
    body = (
      <div className="tab-body" data-testid="tab-body" data-tab={state.tab}>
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
