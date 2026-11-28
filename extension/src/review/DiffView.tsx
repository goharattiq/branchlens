import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DiffSkeleton } from '../ui/Skeleton';
import type { FileChange, FileContentResult, FileDiffResult } from '../../../shared/types';
import { parseUnifiedDiff, type Hunk } from '../lib/diffParse';
import { hostClient } from '../lib/hostClient';
import { languageFor } from '../lib/highlight';
import { applyExpand, buildItems, type Controls, type Expansions, type ExpandDir } from './diffItems';
import { DiffRows } from './DiffRows';

export interface DiffViewProps {
  repoId: string;
  file: FileChange;
  from: string;
  to: string;
  mode: 'split' | 'unified';
  source?: { kind: 'merge'; commit: string };
}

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

const diffKey = (p: DiffViewProps) =>
  [p.repoId, p.from, p.to, p.file.path, p.source ? `merge:${p.source.commit}` : ''].join('|');

async function fetchDiffText(p: DiffViewProps, large: boolean): Promise<string | null> {
  const method = p.source ? 'mergeCommitDiff' : 'fileDiff';
  const oldPath = p.file.oldPath ? { oldPath: p.file.oldPath } : {};
  const params = p.source
    ? { repo: p.repoId, commit: p.source.commit, path: p.file.path, ...oldPath }
    : { repo: p.repoId, from: p.from, to: p.to, path: p.file.path, ...oldPath };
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

async function loadContent(repo: string, rev: string, path: string): Promise<FileText> {
  const key = `${repo}|${rev}|${path}`;
  const hit = contentCache.get(key);
  if (hit) return hit;
  const r = await hostClient.call<FileContentResult>('fileContent', { repo, rev, path });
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
  | { kind: 'ready'; parsed: Parsed };

type Content =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; lines: string[] }
  | { kind: 'unavailable' }
  | { kind: 'failed'; text: string; retry: boolean };

const TOO_LARGE_TO_EXPAND: Content = { kind: 'failed', text: 'File too large to expand', retry: false };

function contentFrom(hit: FileText): Content {
  if ('lines' in hit) return { kind: 'ready', lines: hit.lines };
  return 'tooLarge' in hit ? TOO_LARGE_TO_EXPAND : { kind: 'unavailable' };
}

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
  const contentRev = p.source ? p.source.commit : p.to;
  const [content, setContent] = useState<Content>(() => {
    const hit = contentCache.get(`${repoId}|${contentRev}|${file.path}`);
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
        if (p.source && /^@@@ /m.test(text)) { setView({ kind: 'combined' }); return; }
        const parsed = parseUnifiedDiff(text);
        diffCache.set(key, parsed);
        setView({ kind: 'ready', parsed });
      },
      (e) => { if (live) setView({ kind: 'error', message: errorMessage(e), large }); },
    );
    return () => { live = false; };
    // `p` is covered by `key` (the wrapper remounts this component whenever it changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, binaryFile]);

  const hunks = view.kind === 'ready' ? view.parsed.hunks : null;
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
        const r = await loadContent(repoId, contentRev, file.path);
        if (!alive.current) return;
        if (!('lines' in r)) { setContent(contentFrom(r)); return; }
        lines = r.lines;
        setContent({ kind: 'ready', lines });
      } catch (e) {
        if (!alive.current) return;
        setContent({ kind: 'failed', text: `Couldn't load file: ${errorMessage(e)}`, retry: true });
        return;
      } finally {
        fetching.current = false;
      }
    }
    const total = lines.length;
    setExpansions((cur) => applyExpand(cur, hunks, gap, dir, total));
  }, [hunks, content, repoId, contentRev, file.path]);

  const retryExpand = useCallback(() => {
    if (lastExpand.current) void expand(lastExpand.current.gap, lastExpand.current.dir);
  }, [expand]);

  const controls: Controls = !canExpand || content.kind === 'unavailable' ? { kind: 'off' }
    : content.kind === 'failed' ? { kind: 'message', text: content.text, retry: content.retry }
    : { kind: 'on' };
  const items = useMemo(
    () => (hunks ? buildItems(hunks, expansions, content.kind === 'ready' ? content.lines : null, mode, controls) : []),
    // `controls` is derived from canExpand and content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hunks, expansions, content, mode, canExpand],
  );

  if (binaryFile) return <div className="diff-note">Binary file changed</div>;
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
    case 'error':
      return (
        <div className="diff-note diff-error" role="alert">
          <span>Couldn't load diff: {view.message}</span>
          <button type="button" className="button" onClick={() => setView({ kind: 'loading', large: view.large })}>Retry</button>
        </div>
      );
    case 'ready':
      if (view.parsed.binary) return <div className="diff-note">Binary file changed</div>;
      if (view.parsed.hunks.length === 0) return <div className="diff-note">No content changes</div>;
      return <DiffRows items={items} mode={mode} lang={lang} onExpand={expand} onRetry={retryExpand} />;
  }
}

/** Remounts (dropping expansion and load state) whenever the diff being shown changes. */
export function DiffView(p: DiffViewProps) {
  return <DiffViewInner key={diffKey(p)} {...p} />;
}
