import { useEffect, useMemo } from 'react';
import type { CompareSummary, FileChange } from '../../../shared/types';
import { selectionKey } from '../lib/commitSelection';
import { publishCurrentFiles } from '../lib/currentFiles';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { FilesSkeleton } from '../ui/Skeleton';
import { FilesTab } from './FilesTab';
import type { Progress } from './Header';
import { SelectionBanner } from './CommitsTab';
import type { CommitView } from './useCommitView';

const CLEAN_MERGE = 'Clean merge — no changes of your own in this commit.';

export interface FilesPaneProps {
  summary: CompareSummary;
  repoId: string;
  base: string;
  compare: string;
  view: CommitView;
  /** Only reported for the whole-branch view. */
  onProgress(p: Progress): void;
}

/** The Files tab body: the whole branch, or one commit / range / merge with a banner above it. */
export function FilesPane({ summary, repoId, base, compare, view, onProgress }: FilesPaneProps) {
  const { selection, data } = view;
  // Commit views read and write the branch-level Viewed state, matched by path.
  const branchBlobs = useMemo(() => new Map(summary.files.map((f) => [f.path, f.newBlob])), [summary.files]);
  const viewedBlobFor = useMemo(() => (f: FileChange) => branchBlobs.get(f.path) ?? null, [branchBlobs]);

  const fullBranch = selection.kind === 'all' || !data;

  // Options shows per-rule match counts against whatever comparison is open here (its committed files).
  useEffect(() => {
    if (fullBranch) void publishCurrentFiles(repoId, summary.files.filter((f) => !f.uncommitted));
  }, [fullBranch, repoId, summary.files]);
  const worktreePath = summary.worktreePath;
  // The sha the summary was read at, not the branch name: after a commit in that worktree the helper then refuses
  // (BAD_PARAMS → "This worktree changed — Refresh") instead of diffing disk against the old file list.
  const compareSha = summary.compareSha;
  const worktree = useMemo(() => (worktreePath ? { path: worktreePath, compare: compareSha } : undefined), [worktreePath, compareSha]);

  if (fullBranch) {
    return (
      <FilesTab
        key="all" files={summary.files} from={summary.mergeBase} to={summary.compareSha}
        repoId={repoId} base={base} compare={compare} onProgress={onProgress} worktree={worktree}
      />
    );
  }

  const banner = <SelectionBanner selection={selection} hint={view.hint} onShowAll={view.showAll} />;
  if (data.status === 'loading') {
    return <div className="commit-view">{banner}<FilesSkeleton label="Loading…" /></div>;
  }
  if (data.status === 'error') {
    return (
      <div className="commit-view">
        {banner}
        <Blankslate
          illustration="broken"
          action={<button type="button" className="button" onClick={view.retry}><Icon name="sync" />Retry</button>}
        >
          <p role="alert">Couldn't load changes: {data.message}</p>
        </Blankslate>
      </div>
    );
  }
  if (selection.kind === 'merge' && data.files.length === 0) {
    return <div className="commit-view">{banner}<Blankslate illustration="caughtUp"><p>{CLEAN_MERGE}</p></Blankslate></div>;
  }
  const source = selection.kind === 'merge' ? { kind: 'merge' as const, commit: selection.sha } : undefined;
  return (
    <div className="commit-view">
      {banner}
      <FilesTab
        key={selectionKey(selection)} files={data.files}
        from={selection.kind === 'merge' ? selection.sha : data.from}
        to={selection.kind === 'merge' ? selection.sha : data.to}
        repoId={repoId} base={base} compare={compare} source={source} viewedBlobFor={viewedBlobFor}
      />
    </div>
  );
}
