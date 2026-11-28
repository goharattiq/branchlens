import type { FileChange } from '../../../shared/types';
import type { ViewedState } from '../lib/viewed';

export interface DiffCardProps {
  file: FileChange;
  from: string;
  to: string;
  /** Pattern of the skip rule that matched, or null. */
  skippedBy: string | null;
  viewedState: ViewedState;
  onToggleViewed(): void;
  expanded: boolean;
  onToggleExpanded(): void;
  registerRef(el: HTMLElement | null): void;
  /** Inline error from the last failed Viewed write. */
  saveError?: string | null;
}

export function fileTitle(file: FileChange): string {
  return file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
}

export function DiffCard(p: DiffCardProps) {
  const { file } = p;
  const skipped = p.skippedBy !== null;
  const binary = file.additions === null || file.deletions === null;
  return (
    <section
      className="diff-card"
      ref={p.registerRef}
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
          <span className="tree-chevron" aria-hidden="true">{p.expanded ? '▾' : '▸'}</span>
          <span className="diff-card-title">{fileTitle(file)}</span>
        </button>
        {p.viewedState === 'changedSinceViewed' && <span className="card-tag">changed since viewed</span>}
        <span className="diff-card-stats">{binary ? 'Binary' : `+${file.additions} −${file.deletions}`}</span>
        <label className="diff-card-viewed">
          <input type="checkbox" checked={p.viewedState === 'viewed'} onChange={p.onToggleViewed} />
          Viewed
        </label>
      </header>
      {skipped && <div className="diff-card-note">Skipped by rule {p.skippedBy}</div>}
      {p.saveError && <div className="diff-card-note diff-card-error" role="alert">{p.saveError}</div>}
      {p.expanded && (
        <div className="diff-body" data-testid={`diff-body-${file.path}`}>Diff loads here</div>
      )}
    </section>
  );
}
