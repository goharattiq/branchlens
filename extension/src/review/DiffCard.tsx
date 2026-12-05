import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileChange } from '../../../shared/types';
import type { DiffMode } from '../lib/diffMode';
import type { ViewedState } from '../lib/viewed';
import { CopyButton } from '../ui/CopyButton';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { DiffSkeleton } from '../ui/Skeleton';
import { DiffStat } from './Header';
import { DiffView } from './DiffView';
import { UNCOMMITTED_LABEL } from './FileTree';
import type { NotesHandlers } from './DiffRows';
import { countBySeverity, type Finding } from '../lib/preflight';

export interface DiffCardProps {
  file: FileChange;
  from: string;
  to: string;
  repoId: string;
  mode: DiffMode;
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
  ignoreWhitespace?: boolean;
  /** Soft-wrap long lines (default on). */
  wrap?: boolean;
  /** Private line notes on this file, where notes apply. */
  notes?: NotesHandlers;
  /** Opens the file in the user's editor; null when turned off or unknown. */
  editorHref?: string | null;
  editorName?: string;
  /** Pre-flight findings (pre-flight view only). */
  findings?: Finding[];
  /** Pre-flight: why this file was not scanned, or null. */
  notChecked?: string | null;
  /** The worktree whose uncommitted changes the list includes; files with `uncommitted` are diffed against disk. */
  worktree?: { path: string; compare: string };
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
    // The diff list scrolls on its own; observed against the window, its overflow clip would cut
    // the look-ahead margin off and cards would only start loading once they were on screen.
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { setNearViewport(true); io.disconnect(); } },
      { root: node.closest('.files-scroll'), rootMargin: LOAD_MARGIN },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [nearViewport]);
  const skipped = p.skippedBy !== null;
  const noteCount = p.notes?.list.length ?? 0;
  const binary = file.additions === null || file.deletions === null;
  // Reverted files undo the branch's own change, so their combined diff is empty: they open on the uncommitted part.
  const [uncommittedOnly, setUncommittedOnly] = useState(file.uncommitted === 'reverted');
  const hasSwitch = !!p.worktree && (file.uncommitted === 'modified' || file.uncommitted === 'reverted');
  return (
    <section
      className={`diff-card${p.active ? ' is-active' : ''}${p.wrap === false ? ' is-nowrap' : ''}`}
      aria-current={p.active ? 'true' : undefined}
      ref={setRef}
      data-testid={`card-${file.path}`}
      data-path={file.path}
      data-skipped={skipped ? 'true' : 'false'}
      data-expanded={p.expanded ? 'true' : 'false'}
    >
      <header className="diff-card-header">
        <button
          type="button" aria-expanded={p.expanded} onClick={p.onToggleExpanded}
          {...tip(p.expanded ? 'Collapse this diff (e)' : 'Expand this diff (e)', {
            dir: 'se', className: 'diff-card-toggle',
          })}
        >
          <Icon name={p.expanded ? 'chevronDown' : 'chevronRight'} className="diff-card-chevron" />
          <span className="diff-card-title">{fileTitle(file)}</span>
        </button>
        <CopyButton text={file.path} label="Copy path" />
        {file.uncommitted && <span className="card-tag card-tag-uncommitted">{UNCOMMITTED_LABEL[file.uncommitted]}</span>}
        <span className="header-spacer" />
        {hasSwitch && (
          <label className="diff-card-switch">
            <input
              type="checkbox" role="switch" checked={uncommittedOnly}
              onChange={(e) => setUncommittedOnly(e.target.checked)}
            />
            Show only uncommitted
          </label>
        )}
        {skipped && <span className="card-tag">skipped</span>}
        {p.viewedState === 'changedSinceViewed' && <span className="card-tag card-tag-attention">changed since viewed</span>}
        {p.findings && p.findings.length > 0 && (() => {
          const c = countBySeverity(p.findings);
          const sev = c.error ? 'error' : c.warning ? 'warning' : 'info';
          return (
            <span className={`card-tag card-tag-finding sev-${sev}`}>
              <Icon name="shieldCheck" size={12} />{p.findings.length} {p.findings.length === 1 ? 'finding' : 'findings'}
            </span>
          );
        })()}
        {noteCount > 0 && (
          <span className="card-tag card-tag-note" aria-label={`${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`}>
            <Icon name="comment" size={12} />{noteCount}
          </span>
        )}
        <span className="diff-card-stats">
          {binary ? 'Binary' : <><span className="count-add">+{file.additions}</span> <span className="count-del">−{file.deletions}</span></>}
        </span>
        {!binary && <DiffStat additions={file.additions ?? 0} deletions={file.deletions ?? 0} />}
        {p.editorHref && (
          <a
            href={p.editorHref} aria-label={`Open ${file.path} in ${p.editorName ?? 'editor'}`}
            {...tip(`Open in ${p.editorName ?? 'editor'}`, { dir: 'sw', className: 'icon-only' })}
          ><Icon name="linkExternal" /></a>
        )}
        {!p.hideViewed && (
          <label {...tip('Mark as viewed (v)', {
            dir: 'sw', className: `diff-card-viewed${p.viewedState === 'viewed' ? ' is-viewed' : ''}`,
          })}>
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
            ? (
              <DiffView
                repoId={p.repoId} file={file} from={p.from} to={p.to} mode={p.mode} source={p.source}
                ignoreWhitespace={p.ignoreWhitespace} notes={p.notes} findings={p.findings} notChecked={p.notChecked}
                worktree={p.worktree} uncommittedOnly={hasSwitch && uncommittedOnly}
              />
            )
            : <DiffSkeleton label="Loading diff…" />}
        </div>
      )}
    </section>
  );
}
