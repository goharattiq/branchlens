import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileChange } from '../../../shared/types';
import type { ViewedState } from '../lib/viewed';
import { CopyButton } from '../ui/CopyButton';
import { Icon } from '../ui/Icon';
import { DiffSkeleton } from '../ui/Skeleton';
import { DiffStat } from './Header';
import { DiffView } from './DiffView';

export interface DiffCardProps {
  file: FileChange;
  from: string;
  to: string;
  repoId: string;
  mode: 'split' | 'unified';
  /** Set when the card shows a merge commit's own changes (Task 12). */
  source?: { kind: 'merge'; commit: string };
  /** Pattern of the skip rule that matched, or null. */
  skippedBy: string | null;
  viewedState: ViewedState;
  /** No branch-level state to show or edit for this file (commit views): render no Viewed checkbox. */
  hideViewed?: boolean;
  onToggleViewed(): void;
  expanded: boolean;
  onToggleExpanded(): void;
  registerRef(el: HTMLElement | null): void;
  /** The file keyboard navigation (or the tree) last moved to. */
  active?: boolean;
  /** Inline error from the last failed Viewed write. */
  saveError?: string | null;
}

export function fileTitle(file: FileChange): string {
  return file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
}

/** Start loading a card's diff this far before it scrolls into view. */
const LOAD_MARGIN = '800px';

export function DiffCard(p: DiffCardProps) {
  const { file, registerRef } = p;
  const el = useRef<HTMLElement | null>(null);
  // Without IntersectionObserver (tests, very old browsers) there is nothing to wait for.
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === 'undefined');
  const setRef = useCallback((node: HTMLElement | null) => {
    el.current = node;
    registerRef(node);
  }, [registerRef]);
  useEffect(() => {
    const node = el.current;
    if (nearViewport || !node) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { setNearViewport(true); io.disconnect(); } },
      { rootMargin: LOAD_MARGIN },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [nearViewport]);
  const skipped = p.skippedBy !== null;
  const binary = file.additions === null || file.deletions === null;
  return (
    <section
      className={`diff-card${p.active ? ' is-active' : ''}`}
      aria-current={p.active ? 'true' : undefined}
      ref={setRef}
      data-testid={`card-${file.path}`}
      data-path={file.path}
      data-skipped={skipped ? 'true' : 'false'}
      data-expanded={p.expanded ? 'true' : 'false'}
    >
      <header className="diff-card-header">
        <button
          type="button" className="diff-card-toggle" aria-expanded={p.expanded}
          onClick={p.onToggleExpanded}
        >
          <Icon name={p.expanded ? 'chevronDown' : 'chevronRight'} className="diff-card-chevron" />
          <span className="diff-card-title">{fileTitle(file)}</span>
        </button>
        <CopyButton text={file.path} label="Copy path" />
        <span className="header-spacer" />
        {skipped && <span className="card-tag">skipped</span>}
        {p.viewedState === 'changedSinceViewed' && <span className="card-tag card-tag-attention">changed since viewed</span>}
        <span className="diff-card-stats">{binary ? 'Binary' : `+${file.additions} −${file.deletions}`}</span>
        {!binary && <DiffStat additions={file.additions ?? 0} deletions={file.deletions ?? 0} />}
        {!p.hideViewed && (
          <label className="diff-card-viewed" title="Mark as viewed (v)">
            <input type="checkbox" checked={p.viewedState === 'viewed'} onChange={p.onToggleViewed} />
            Viewed
          </label>
        )}
      </header>
      {skipped && <div className="diff-card-note">Skipped by rule {p.skippedBy}</div>}
      {p.saveError && <div className="diff-card-note diff-card-error" role="alert">{p.saveError}</div>}
      {p.expanded && (
        <div className="diff-body" data-testid={`diff-body-${file.path}`}>
          {nearViewport
            ? <DiffView repoId={p.repoId} file={file} from={p.from} to={p.to} mode={p.mode} source={p.source} />
            : <DiffSkeleton label="Loading diff…" />}
        </div>
      )}
    </section>
  );
}
