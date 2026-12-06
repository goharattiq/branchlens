import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DiffSkeleton } from '../ui/Skeleton';
import type { FileChange, FileContentResult, FileDiffResult } from '../../../shared/types';
import type { DiffMode } from '../lib/diffMode';
import type { DiffLine } from '../lib/diffParse';
import { parseUnifiedDiff, type Hunk } from '../lib/diffParse';
import { hostClient, RpcError } from '../lib/hostClient';
import { languageFor } from '../lib/highlight';
import { findingBlocks, type Finding } from '../lib/preflight';
import { hunkWordRanges, type Range } from '../lib/wordDiff';
import { applyExpand, buildItems, buildPreflightItems, type Controls, type Expansions, type ExpandDir } from './diffItems';
import { DiffRows, type NotesHandlers } from './DiffRows';
import { useReviewEnv } from './ReviewEnv';

export interface DiffViewProps {
  repoId: string;
  file: FileChange;
  from: string;
  to: string;
  mode: DiffMode;
  source?: { kind: 'merge'; commit: string };
  /** `git diff -w`: changes that only touch whitespace are left out. */
  ignoreWhitespace?: boolean;
  /** Private line notes for this file (whole-branch view only). */
  notes?: NotesHandlers;
  /** Pre-flight findings for this file; undefined while the scan hasn't reached it. */
  findings?: Finding[];
  /** Pre-flight: why the scan left this file out (too large, failed, …), or null. */
  notChecked?: string | null;
  /**
   * The worktree whose uncommitted changes the file list includes. A file with `uncommitted` set is then
   * diffed against the files on disk: from `from` (the merge base), or from `to` (the compare commit)
   * when `uncommittedOnly`.
   */
  worktree?: { path: string; compare: string };
  uncommittedOnly?: boolean;
}

/** `to` / `rev` meaning the files on disk in the worktree. */
const WORKTREE = 'WORKTREE';

type Source = Pick<DiffViewProps, 'repoId' | 'file' | 'from' | 'to' | 'source' | 'worktree' | 'uncommittedOnly'>;

/** The one place a file's diff and text sources are worked out, so cards and pre-flight share cache keys. */
function sourceOf(p: Source) {
  const wt = p.worktree && p.file.uncommitted && !p.source ? p.worktree : null;
  if (!wt) {
    const rev = p.source ? p.source.commit : p.to;
    return { from: p.from, to: p.to, extra: {}, onDisk: false, rev, contentKey: `${p.repoId}|${rev}|${p.file.path}` };
  }
  const extra = {
    worktreePath: wt.path, compare: wt.compare, ...(p.file.uncommitted === 'untracked' ? { untracked: true } : {}),
  };
  return {
    from: p.uncommittedOnly ? p.to : p.from, to: WORKTREE, extra, onDisk: true, rev: WORKTREE,
    // The text on disk changes under the same rev: key it by the on-disk blob as well.
    contentKey: `${p.repoId}|${WORKTREE}|${p.file.path}|${p.file.newBlob}`,
  };
}

/** The helper refused the worktree: it no longer has the compare checked out, or the file moved on. */
const worktreeMoved = (e: unknown) => e instanceof RpcError && e.code === 'BAD_PARAMS';

/** Changed lines (additions + deletions) above which a diff starts collapsed behind "Load diff". */
const LARGE_LINES = 1500;

interface Parsed { hunks: Hunk[]; binary: boolean }
type FileText = { lines: string[] } | { binary: true } | { tooLarge: true };

/** Parsed diffs per `repo|from|to|path|source`; only successes are kept. */
const diffCache = new Map<string, Parsed>();
/** Full file contents per `repo|rev|path`. */
const contentCache = new Map<string, FileText>();

export function __clearDiffCache(): void {
  diffCache.clear();
  contentCache.clear();
}

const diffKey = (p: DiffViewProps) => {
  const src = sourceOf(p);
  return [
    p.repoId, src.from, src.to, p.file.path, p.source ? `merge:${p.source.commit}` : '', p.ignoreWhitespace ? 'w' : '',
    ...(src.onDisk ? [p.worktree!.path, p.file.newBlob, p.uncommittedOnly ? 'only' : ''] : []),
  ].join('|');
};

async function fetchDiffText(p: DiffViewProps, large: boolean): Promise<string | null> {
  const method = p.source ? 'mergeCommitDiff' : 'fileDiff';
  const oldPath = p.file.oldPath ? { oldPath: p.file.oldPath } : {};
  // Sent only when on, so a host older than the option sees the same requests as before.
  const ws = p.ignoreWhitespace ? { ignoreWhitespace: true } : {};
  const src = sourceOf(p);
  const params = p.source
    ? { repo: p.repoId, commit: p.source.commit, path: p.file.path, ...oldPath, ...ws }
    : { repo: p.repoId, from: src.from, to: src.to, path: p.file.path, ...oldPath, ...ws, ...src.extra };
  if (!large) {
    const r = await hostClient.call<FileDiffResult>(method, params);
    if (r.kind === 'tooLarge') return null;
    if (r.nextChunk === null) return r.text;
    // A chunked answer without allowLarge should not happen; fall through and read the rest.
  }
  let text = '';
  for (let chunk: number | null = 0; chunk !== null; ) {
    const r: FileDiffResult = await hostClient.call<FileDiffResult>(method, { ...params, allowLarge: true, chunk });
    if (r.kind === 'tooLarge') throw new Error('Host refused to send the diff in chunks');
    text += r.text;
    chunk = r.nextChunk;
  }
  return text;
}

async function loadContent(p: Source): Promise<FileText> {
  const src = sourceOf(p);
  const key = src.contentKey;
  const hit = contentCache.get(key);
  if (hit) return hit;
  const wt = src.onDisk ? { worktreePath: p.worktree!.path, compare: p.worktree!.compare } : {};
  const r = await hostClient.call<FileContentResult>('fileContent', { repo: p.repoId, rev: src.rev, path: p.file.path, ...wt });
  let out: FileText;
  if ('binary' in r) out = { binary: true };
  else if ('tooLarge' in r) out = { tooLarge: true };
  else {
    const lines = r.text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    out = { lines };
  }
  contentCache.set(key, out);
  return out;
}

type View =
  | { kind: 'gate' }
  | { kind: 'loading'; large: boolean }
  | { kind: 'tooLarge' }
  | { kind: 'combined' }
  | { kind: 'error'; message: string; large: boolean }
  | { kind: 'worktreeMoved' }
  | { kind: 'ready'; parsed: Parsed };

type Content =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; lines: string[] }
  | { kind: 'unavailable' }
  | { kind: 'failed'; text: string; retry: boolean; retryLabel?: string };

const TOO_LARGE_TO_EXPAND: Content = { kind: 'failed', text: 'File too large to expand', retry: false };

function contentFrom(hit: FileText): Content {
  if ('lines' in hit) return { kind: 'ready', lines: hit.lines };
  return 'tooLarge' in hit ? TOO_LARGE_TO_EXPAND : { kind: 'unavailable' };
}

/** git older than 2.36 answers a merge's own diff with a combined diff (`@@@` hunks), not a unified one. */
const isCombined = (p: Pick<DiffViewProps, 'source'>, text: string) => !!p.source && /^@@@ /m.test(text);

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

function DiffViewInner(p: DiffViewProps) {
  const { file, repoId, mode } = p;
  const key = diffKey(p);
  const binaryFile = file.additions === null || file.deletions === null;
  const [view, setView] = useState<View>(() => {
    const cached = diffCache.get(key);
    if (cached) return { kind: 'ready', parsed: cached };
    return (file.additions ?? 0) + (file.deletions ?? 0) > LARGE_LINES ? { kind: 'gate' } : { kind: 'loading', large: false };
  });
  const [expansions, setExpansions] = useState<Expansions>({});
  const { refresh } = useReviewEnv();
  const { contentKey, onDisk } = sourceOf(p);
  const [content, setContent] = useState<Content>(() => {
    const hit = contentCache.get(contentKey);
    return hit ? contentFrom(hit) : { kind: 'idle' };
  });
  const alive = useRef(true);
  const fetching = useRef(false);
  /** The expand that last needed the file, so Retry can repeat it. */
  const lastExpand = useRef<{ gap: number; dir: ExpandDir } | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (binaryFile || view.kind !== 'loading') return;
    let live = true;
    const large = view.large;
    fetchDiffText(p, large).then(
      (text) => {
        if (!live) return;
        if (text === null) { setView({ kind: 'tooLarge' }); return; }
        // git older than 2.36 falls back to a combined diff (`@@@` hunk headers) for merges; it is not a unified diff.
        if (isCombined(p, text)) { setView({ kind: 'combined' }); return; }
        const parsed = parseUnifiedDiff(text);
        diffCache.set(key, parsed);
        setView({ kind: 'ready', parsed });
      },
      (e) => {
        if (!live) return;
        setView(onDisk && worktreeMoved(e) ? { kind: 'worktreeMoved' } : { kind: 'error', message: errorMessage(e), large });
      },
    );
    return () => { live = false; };
    // `p` is covered by `key` (the wrapper remounts this component whenever it changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, binaryFile]);

  const hunks = view.kind === 'ready' ? view.parsed.hunks : null;
  const marks = useMemo(() => (hunks ? hunkWordRanges(hunks) : undefined), [hunks]);
  const canExpand = file.status !== 'D';
  const lang = useMemo(() => languageFor(file.path), [file.path]);

  const expand = useCallback(async (gap: number, dir: ExpandDir) => {
    if (!hunks || fetching.current) return;
    let lines = content.kind === 'ready' ? content.lines : null;
    if (!lines) {
      lastExpand.current = { gap, dir };
      fetching.current = true;
      setContent({ kind: 'loading' });
      try {
        const r = await loadContent(p);
        if (!alive.current) return;
        if (!('lines' in r)) { setContent(contentFrom(r)); return; }
        lines = r.lines;
        setContent({ kind: 'ready', lines });
      } catch (e) {
        if (!alive.current) return;
        if (onDisk && worktreeMoved(e)) {
          // Keep the diff on screen; the expand controls say why the context can't be read.
          setContent({ kind: 'failed', text: 'This worktree changed —', retry: true, retryLabel: 'Refresh' });
          return;
        }
        setContent({ kind: 'failed', text: `Couldn't load file: ${errorMessage(e)}`, retry: true });
        return;
      } finally {
        fetching.current = false;
      }
    }
    const total = lines.length;
    setExpansions((cur) => applyExpand(cur, hunks, gap, dir, total));
    // `p` is covered by the key the wrapper remounts on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hunks, content, repoId, file.path]);

  const retryExpand = useCallback(() => {
    if (content.kind === 'failed' && content.retryLabel === 'Refresh') {
      refresh?.();
      setContent({ kind: 'idle' });
      return;
    }
    if (lastExpand.current) void expand(lastExpand.current.gap, lastExpand.current.dir);
  }, [expand, content, refresh]);

  const controls: Controls = !canExpand || content.kind === 'unavailable' ? { kind: 'off' }
    : content.kind === 'failed' ? { kind: 'message', text: content.text, retry: content.retry, retryLabel: content.retryLabel }
    : { kind: 'on' };
  const items = useMemo(
    () => (hunks ? buildItems(hunks, expansions, content.kind === 'ready' ? content.lines : null, mode, controls) : []),
    // `controls` is derived from canExpand and content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hunks, expansions, content, mode, canExpand],
  );

  const { preflightItems, flags } = useMemo(() => {
    if (mode !== 'preflight' || !hunks || !p.findings) return { preflightItems: [], flags: undefined };
    const blocks = findingBlocks(hunks, p.findings);
    const byLine = new Map<number, Range[]>();
    for (const f of p.findings) byLine.set(f.line, [...(byLine.get(f.line) ?? []), f.range]);
    const map = new WeakMap<DiffLine, Range[]>();
    for (const b of blocks) {
      for (const l of b.lines) {
        const r = l.type === 'add' && l.newNo !== null ? byLine.get(l.newNo) : undefined;
        // Overlapping matches (two checks on one span) are merged so marks never nest.
        if (r) map.set(l, mergeRanges(r));
      }
    }
    return { preflightItems: buildPreflightItems(blocks), flags: map };
  }, [mode, hunks, p.findings]);

  if (binaryFile) return <div className="diff-note">Binary file changed</div>;
  // Pre-flight left this file out (too large, failed, …): say so rather than read as clean.
  if (mode === 'preflight' && p.notChecked) return <div className="diff-note">Not checked: {p.notChecked}.</div>;
  switch (view.kind) {
    case 'gate':
      return (
        <div className="diff-note">
          <button type="button" className="button" onClick={() => setView({ kind: 'loading', large: false })}>Load diff</button>
        </div>
      );
    case 'tooLarge':
      return (
        <div className="diff-note">
          <button type="button" className="button" onClick={() => setView({ kind: 'loading', large: true })}>
            Large diff — load anyway?
          </button>
        </div>
      );
    case 'combined':
      return <div className="diff-note">Combined diff not supported on this git version</div>;
    case 'loading':
      return <DiffSkeleton label="Loading diff…" />;
    case 'worktreeMoved':
      return (
        <div className="diff-note diff-error" role="alert">
          This worktree changed — <button
            type="button" className="button"
            onClick={() => { refresh?.(); setExpansions({}); setView({ kind: 'loading', large: false }); }}
          >Refresh</button>
        </div>
      );
    case 'error':
      return (
        <div className="diff-note diff-error" role="alert">
          <span>Couldn't load diff: {view.message}</span>
          <button type="button" className="button" onClick={() => setView({ kind: 'loading', large: view.large })}>Retry</button>
        </div>
      );
    case 'ready': {
      if (view.parsed.binary) return <div className="diff-note">Binary file changed</div>;
      if (view.parsed.hunks.length === 0) {
        return <div className="diff-note">{p.ignoreWhitespace ? 'Only whitespace changed' : 'No content changes'}</div>;
      }
      if (mode === 'preflight') {
        if (!p.findings) return <DiffSkeleton label="Checking…" />;
        if (p.findings.length === 0) return <div className="diff-note">Nothing to flag in this file.</div>;
        return (
          <DiffRows
            items={preflightItems} mode={mode} lang={lang} onExpand={expand} marks={marks} notes={p.notes} flags={flags}
          />
        );
      }
      return (
        <DiffRows
          items={items} mode={mode} lang={lang} onExpand={expand} onRetry={retryExpand} marks={marks} notes={p.notes}
        />
      );
    }
  }
}

/** Remounts (dropping expansion and load state) whenever the diff being shown changes. */
export function DiffView(p: DiffViewProps) {
  return <DiffViewInner key={diffKey(p)} {...p} />;
}

function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * One file's parsed diff for the pre-flight scan, through the same cache the cards use (so a card
 * that scrolls into view later doesn't fetch again). 'tooLarge' when the helper won't send it whole;
 * 'combined' for a merge diff from git older than 2.36, which the card refuses too (and is not cached).
 */
export async function loadParsedDiff(p: Source & Pick<DiffViewProps, 'ignoreWhitespace'>): Promise<Parsed | 'tooLarge' | 'combined'> {
  const props = { ...p, mode: 'unified' } as DiffViewProps;
  const key = diffKey(props);
  const hit = diffCache.get(key);
  if (hit) return hit;
  const text = await fetchDiffText(props, false);
  if (text === null) return 'tooLarge';
  if (isCombined(p, text)) return 'combined';
  const parsed = parseUnifiedDiff(text);
  diffCache.set(key, parsed);
  return parsed;
}
