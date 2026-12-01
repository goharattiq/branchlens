import { useEffect, useMemo, useRef, useState } from 'react';
import type { Commit } from '../../../shared/types';
import type { Selection } from '../lib/commitSelection';
import { splitSubject } from '../lib/conventional';
import { dayKey, dayLabel, relativeTime } from '../lib/time';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { applyCommitFilters, CommitFilters, isFiltering, NO_FILTER, type CommitFilter } from './CommitFilters';

export { splitSubject };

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

/** A stable hue per author, so the same person keeps the same colour across the list. */
export function authorHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

/** Case-insensitive match on the subject, the body, the author and the SHA. */
export function filterCommits(commits: Commit[], query: string): Commit[] {
  const q = query.trim().toLowerCase();
  if (!q) return commits;
  return commits.filter((c) => (
    c.subject.toLowerCase().includes(q)
    || c.body.toLowerCase().includes(q)
    || c.authorName.toLowerCase().includes(q)
    || c.sha.toLowerCase().startsWith(q)
  ));
}

/** Commits grouped by the day they were authored, newest day first. */
export function groupByDay(commits: Commit[]): Array<{ day: string; commits: Commit[] }> {
  const out: Array<{ day: string; commits: Commit[] }> = [];
  for (const c of commits) {
    const day = dayKey(c.authorTime);
    const last = out[out.length - 1];
    if (last && last.day === day) last.commits.push(c);
    else out.push({ day, commits: [c] });
  }
  return out;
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
      type="button" {...tip(copied ? 'Copied' : `Copy ${sha}`, { dir: 'nw', className: 'commit-sha' })}
      aria-label={copied ? 'Copied' : `Copy commit SHA ${sha.slice(0, 7)}`}
      onClick={(e) => { e.stopPropagation(); void copy(); }}
    >
      {copied ? 'Copied' : sha.slice(0, 7)}
    </button>
  );
}

function CommitRow({ commit, selected, position, onSelect }: {
  commit: Commit;
  selected: boolean;
  /** Where the row sits in a selected run, so the highlight reads as one block. */
  position: 'only' | 'first' | 'middle' | 'last' | null;
  onSelect(sha: string, shift: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const hasBody = commit.body.trim() !== '';
  const { type, scope, breaking, rest } = splitSubject(commit.subject);
  return (
    <li
      role="option" aria-selected={selected} className="commit-row"
      data-merge={commit.isMerge ? 'true' : undefined}
      data-run={position ?? undefined}
      onClick={(e) => onSelect(commit.sha, e.shiftKey)}
    >
      <span className="commit-rail" aria-hidden="true"><span className="commit-dot" /></span>
      <div className="commit-body-col">
        <div className="commit-main">
          {type && (
            <span className={`commit-type type-${type}${breaking ? ' is-breaking' : ''}`}>
              {type}{scope ? <span className="commit-scope">({scope})</span> : null}{breaking ? '!' : ''}
            </span>
          )}
          <button type="button" className="commit-subject" data-testid="commit-subject">{rest}</button>
          {commit.isMerge && <span className="card-tag">merge</span>}
          {hasBody && (
            <button
              type="button" className="commit-more" aria-expanded={open}
              aria-label={open ? 'Hide full message' : 'Show full message'}
              onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
            >
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          )}
        </div>
        <div className="commit-meta">
          <span
            className="avatar" aria-hidden="true"
            style={{ ['--hue' as string]: authorHue(commit.authorName) }}
          >{initials(commit.authorName)}</span>
          <span className="commit-author">{commit.authorName}</span>
          <span className="commit-dot-sep" aria-hidden="true">·</span>
          <span>{relativeTime(commit.authorTime, Date.now())}</span>
          <ShaButton sha={commit.sha} />
        </div>
        {hasBody && open && <pre className="commit-body">{commit.body}</pre>}
      </div>
    </li>
  );
}

/**
 * The branch's commits as a timeline: grouped by the day they were written, each on a rail that
 * marks merges apart from work, with the Conventional Commits type pulled out as a pill.
 *
 * Clicking a commit reviews only its changes; shift-click extends that to a contiguous range.
 */
export function CommitsTab({ commits, selection, hint, onSelect }: CommitsTabProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CommitFilter>(NO_FILTER);
  const listed = useMemo(() => applyCommitFilters(filterCommits(commits, query), filter), [commits, query, filter]);
  const groups = useMemo(() => groupByDay(listed), [listed]);
  const merges = commits.filter((c) => c.isMerge).length;
  const authors = new Set(commits.map((c) => c.authorName)).size;
  const narrowed = query.trim() !== '' || isFiltering(filter);

  /** Each selected row's place in its run of selected rows, for one continuous highlight. */
  const positions = useMemo(() => {
    const out = new Map<string, 'only' | 'first' | 'middle' | 'last'>();
    listed.forEach((c, at) => {
      if (!isSelected(selection, c.sha)) return;
      const before = at > 0 && isSelected(selection, listed[at - 1].sha);
      const after = at < listed.length - 1 && isSelected(selection, listed[at + 1].sha);
      out.set(c.sha, before && after ? 'middle' : before ? 'last' : after ? 'first' : 'only');
    });
    return out;
  }, [listed, selection]);

  return (
    <div className="commits-tab">
      <div className="commits-toolbar">
        <div className="files-filter-wrap commits-filter-wrap">
          <Icon name="search" className="files-filter-icon" />
          <input
            type="text" className="text-input files-filter" placeholder="Filter commits"
            aria-label="Filter commits" value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
          />
        </div>
        <CommitFilters commits={commits} value={filter} onChange={setFilter} />
        <span className="commits-count">
          {narrowed ? `${listed.length} of ${commits.length}` : `${commits.length} ${commits.length === 1 ? 'commit' : 'commits'}`}
          {!narrowed && merges > 0 && <> · {merges} merge</>}
          {!narrowed && authors > 1 && <> · {authors} authors</>}
        </span>
        <span className="commits-hint muted">Click a commit to review it · shift-click for a range</span>
      </div>
      {hint && <p className="notice commit-hint" role="note">{hint}</p>}
      {listed.length === 0 ? (
        <Blankslate illustration="search">
          {query.trim() ? `No commits match "${query.trim()}".` : 'No commits match these filters.'}
        </Blankslate>
      ) : (
        <ul className="commit-list" role="listbox" aria-label="Commits" aria-multiselectable="true">
          {groups.map((g, i) => (
            // A day can recur (author dates out of order after a rebase), so the day alone isn't unique.
            <li key={`${g.day}#${i}`} role="presentation" className="commit-group">
              <p className="commit-day">
                <span className="commit-day-label">{dayLabel(g.day, Date.now())}</span>
                <span className="commit-day-count">{g.commits.length}</span>
              </p>
              <ul role="presentation" className="commit-day-list">
                {g.commits.map((c) => (
                  <CommitRow
                    key={c.sha} commit={c} selected={isSelected(selection, c.sha)}
                    position={positions.get(c.sha) ?? null} onSelect={onSelect}
                  />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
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
