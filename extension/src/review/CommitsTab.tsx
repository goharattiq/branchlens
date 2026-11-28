import { useEffect, useRef, useState } from 'react';
import type { Commit } from '../../../shared/types';
import type { Selection } from '../lib/commitSelection';
import { relativeTime } from '../lib/time';
import { Icon } from '../ui/Icon';

export interface CommitsTabProps {
  /** Newest first. */
  commits: Commit[];
  selection: Selection;
  /** Why a range stopped / was refused; shown until the next click. */
  hint: string | null;
  onSelect(sha: string, shift: boolean): void;
}

const COPIED_MS = 1500;

function isSelected(sel: Selection, sha: string): boolean {
  if (sel.kind === 'commit' || sel.kind === 'merge') return sel.sha === sha;
  return sel.kind === 'range' && sel.shas.includes(sha);
}

function ShaButton({ sha }: { sha: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    try {
      await clipboard.writeText(sha);
    } catch {
      return; // Clipboard blocked: nothing was copied, so don't claim it was.
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <button
      type="button" className="commit-sha" title={`Copy ${sha}`}
      aria-label={copied ? 'Copied' : `Copy commit SHA ${sha.slice(0, 7)}`}
      onClick={(e) => { e.stopPropagation(); void copy(); }}
    >
      {copied ? 'Copied' : sha.slice(0, 7)}
    </button>
  );
}

function CommitRow({ commit, selected, onSelect }: {
  commit: Commit; selected: boolean; onSelect(sha: string, shift: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const hasBody = commit.body.trim() !== '';
  return (
    <li
      role="option" aria-selected={selected} className="commit-row"
      data-merge={commit.isMerge ? 'true' : undefined}
      onClick={(e) => onSelect(commit.sha, e.shiftKey)}
    >
      <div className="commit-main">
        <button type="button" className="commit-subject" data-testid="commit-subject">{commit.subject}</button>
        {commit.isMerge && <span className="card-tag">merge</span>}
        {hasBody && (
          <button
            type="button" className="commit-more" aria-expanded={open}
            aria-label={open ? 'Hide full message' : 'Show full message'}
            onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
          >
            <Icon name="kebab" size={12} />
          </button>
        )}
      </div>
      <div className="commit-meta">
        <span className="avatar" aria-hidden="true">{commit.authorName.trim().charAt(0).toUpperCase() || '?'}</span>
        <span className="commit-author">{commit.authorName}</span>
        <span>{relativeTime(commit.authorTime, Date.now())}</span>
        <ShaButton sha={commit.sha} />
      </div>
      {hasBody && open && <pre className="commit-body">{commit.body}</pre>}
    </li>
  );
}

export function CommitsTab({ commits, selection, hint, onSelect }: CommitsTabProps) {
  return (
    <div className="commits-tab">
      {hint && <p className="notice commit-hint" role="note">{hint}</p>}
      <ul className="commit-list" role="listbox" aria-label="Commits" aria-multiselectable="true">
        {commits.map((c) => (
          <CommitRow key={c.sha} commit={c} selected={isSelected(selection, c.sha)} onSelect={onSelect} />
        ))}
      </ul>
    </div>
  );
}

/** Shown above the Files tab while a commit, range or merge is selected. */
export function SelectionBanner({ selection, hint, onShowAll }: {
  selection: Selection; hint: string | null; onShowAll(): void;
}) {
  if (selection.kind === 'all') return null;
  const text = selection.kind === 'merge'
    ? 'Showing changes you made while merging'
    : selection.kind === 'range'
      ? `Showing changes from ${selection.shas.length} commits`
      : 'Showing changes from 1 commit';
  return (
    <div className="selection-banner-wrap">
      <div className="selection-banner" role="status">
        <Icon name="commit" className="selection-icon" />{text} · <button type="button" className="link-button" onClick={onShowAll}>Show all changes</button>
      </div>
      {hint && <p className="selection-hint">{hint}</p>}
    </div>
  );
}
