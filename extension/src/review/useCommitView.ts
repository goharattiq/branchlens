import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CompareSummary, FileChange } from '../../../shared/types';
import {
  clickCommit, selectionFromUrl, selectionKey, selectionRange, selectionToUrl, type Selection,
} from '../lib/commitSelection';
import { hostClient } from '../lib/hostClient';
import type { UrlState } from '../lib/urlState';

export type CommitViewData =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; files: FileChange[]; from: string; to: string };

export interface CommitView {
  selection: Selection;
  /** Why a range stopped, until the next click. */
  hint: string | null;
  /** Changes of the selected commit / range / merge; null for the whole-branch view. */
  data: CommitViewData | null;
  select(sha: string, shift: boolean): void;
  showAll(): void;
  retry(): void;
}

interface Keyed<T> { key: string; value: T }

/** Commit selection (mirrored in the URL's `commits`) and the host call that loads its changes. */
export function useCommitView(
  state: UrlState,
  summary: CompareSummary | null,
  setState: (update: (cur: UrlState) => UrlState) => void,
): CommitView {
  const { repo } = state;
  const commits = summary?.commits;
  const selection = useMemo(() => selectionFromUrl(commits ?? [], state.commits), [commits, state.commits]);
  const selKey = selectionKey(selection);
  const [hint, setHint] = useState<string | null>(null);
  /** The last plain-clicked commit; shift-click extends from it. */
  const anchor = useRef<string | null>(null);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<Keyed<CommitViewData> | null>(null);

  const key = `${repo}\0${summary?.compareSha}\0${selKey}\0${reload}`;
  useEffect(() => {
    if (!repo || selection.kind === 'all') return;
    let alive = true;
    const settle = (value: CommitViewData) => { if (alive) setResult({ key, value }); };
    const range = selectionRange(selection);
    // A merge is shown through its own diff, which needs no endpoints.
    const load = range
      ? hostClient.call<{ files: FileChange[]; from: string; to: string }>('commitRangeSummary', { repo, ...range })
      : hostClient.call<{ files: FileChange[] }>('mergeCommitDiff', {
          repo, commit: selection.kind === 'merge' ? selection.sha : '',
        }).then((r) => ({ files: r.files, from: '', to: '' }));
    load.then(
      (r) => settle({ status: 'ready', files: r.files, from: r.from, to: r.to }),
      (e) => settle({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => { alive = false; };
    // `key` covers repo, compareSha, selection and reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const select = useCallback((sha: string, shift: boolean) => {
    if (!commits) return;
    const r = clickCommit(commits, selection, sha, shift, anchor.current ?? undefined);
    setHint(r.hint);
    if (r.selection.kind !== 'range') anchor.current = r.selection.kind === 'all' ? null : r.selection.sha;
    // A shift-click that was refused changes nothing, so it stays where it is and just explains.
    if (r.hint && selectionKey(r.selection) === selKey) return;
    setState((s) => ({ ...s, tab: 'files', commits: selectionToUrl(r.selection) }));
  }, [commits, selection, selKey, setState]);

  const showAll = useCallback(() => {
    setHint(null);
    anchor.current = null;
    setState((s) => ({ ...s, commits: undefined }));
  }, [setState]);

  const retry = useCallback(() => setReload((n) => n + 1), []);

  const data: CommitViewData | null = selection.kind === 'all'
    ? null
    : result && result.key === key ? result.value : { status: 'loading' };
  return { selection, hint, data, select, showAll, retry };
}
