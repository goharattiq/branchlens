import { useRef, useState } from 'react';
import type { Commit } from '../../../shared/types';
import { CONVENTIONAL_TYPES, OTHER_TYPE, subjectType } from '../lib/conventional';
import { Icon } from '../ui/Icon';
import { onMenuKeyDown, Popover, useFocusFirstItem } from '../ui/Popover';
import { tip } from '../ui/Tooltip';

/** Whether merge commits are shown alongside the work, hidden, or shown on their own. */
export type MergeFilter = 'all' | 'hide' | 'only';

export interface CommitFilter {
  /** Author names to keep; empty means every author. */
  authors: string[];
  /** Commit types to keep (`feat`, `fix`, …, or `other`); empty means every type. */
  types: string[];
  merges: MergeFilter;
}

export const NO_FILTER: CommitFilter = { authors: [], types: [], merges: 'all' };

export const isFiltering = (f: CommitFilter): boolean =>
  f.authors.length > 0 || f.types.length > 0 || f.merges !== 'all';

/** How many conditions are set, for the little count on the button. */
export const filterCount = (f: CommitFilter): number =>
  f.authors.length + f.types.length + (f.merges === 'all' ? 0 : 1);

/** Keeps the commits that match every set condition. The text query is applied separately. */
export function applyCommitFilters(commits: Commit[], f: CommitFilter): Commit[] {
  return commits.filter((c) => {
    if (f.merges === 'hide' && c.isMerge) return false;
    if (f.merges === 'only' && !c.isMerge) return false;
    if (f.authors.length > 0 && !f.authors.includes(c.authorName)) return false;
    if (f.types.length > 0 && !f.types.includes(subjectType(c.subject))) return false;
    return true;
  });
}

const MERGES: ReadonlyArray<{ id: MergeFilter; label: string }> = [
  { id: 'all', label: 'Show merges' },
  { id: 'hide', label: 'Hide merges' },
  { id: 'only', label: 'Only merges' },
];

const toggle = (list: string[], value: string): string[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

function CheckItem({ label, on, onToggle }: { label: string; on: boolean; onToggle(): void }) {
  return (
    <button
      type="button" role="menuitemcheckbox" aria-checked={on}
      className={`menu-item${on ? ' is-checked' : ''}`} onClick={onToggle}
    >
      <span className="menu-check-box" aria-hidden="true">{on && <Icon name="check" size={12} />}</span>
      <span className="menu-item-text">{label}</span>
    </button>
  );
}

export interface CommitFiltersProps {
  /** All commits, to work out which authors and types are worth offering. */
  commits: Commit[];
  value: CommitFilter;
  onChange(next: CommitFilter): void;
}

/**
 * The commits filter menu: author, Conventional Commits type, and how merges are shown. Everything
 * here narrows the list the way the text box does, so it is view state, not a saved preference.
 */
export function CommitFilters({ commits, value, onChange }: CommitFiltersProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useFocusFirstItem(open);

  const authors = [...new Set(commits.map((c) => c.authorName))].sort((a, b) => a.localeCompare(b));
  const present = new Set(commits.map((c) => subjectType(c.subject)));
  const types = [...CONVENTIONAL_TYPES, OTHER_TYPE].filter((t) => present.has(t));
  const count = filterCount(value);

  return (
    <>
      <button
        ref={button} type="button" aria-label={count > 0 ? `Filters (${count} active)` : 'Filters'}
        aria-haspopup="menu" aria-expanded={open}
        {...tip('Filter by author, type and merges', { dir: 'sw', className: `toolbar-icon commits-filter-button${open ? ' is-active' : ''}${count > 0 ? ' has-filters' : ''}` })}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="sliders" />
        {count > 0 && <span className="commits-filter-count" aria-hidden="true">{count}</span>}
      </button>
      {open && (
        <Popover anchor={button} onClose={() => setOpen(false)} role="menu" label="Filter commits" className="menu" onKeyDown={onMenuKeyDown}>
          {authors.length > 1 && (
            <div role="group" aria-label="Author">
              <p className="menu-label" aria-hidden="true">Author</p>
              {authors.map((a) => (
                <CheckItem key={a} label={a} on={value.authors.includes(a)} onToggle={() => onChange({ ...value, authors: toggle(value.authors, a) })} />
              ))}
            </div>
          )}
          {types.length > 1 && (
            <>
              {authors.length > 1 && <div className="menu-divider" role="separator" />}
              <div role="group" aria-label="Type">
                <p className="menu-label" aria-hidden="true">Type</p>
                {types.map((t) => (
                  <CheckItem key={t} label={t} on={value.types.includes(t)} onToggle={() => onChange({ ...value, types: toggle(value.types, t) })} />
                ))}
              </div>
            </>
          )}
          <div className="menu-divider" role="separator" />
          <div role="group" aria-label="Merges">
            <p className="menu-label" aria-hidden="true">Merges</p>
            {MERGES.map((m) => {
              const on = value.merges === m.id;
              return (
                <button
                  key={m.id} type="button" role="menuitemradio" aria-checked={on}
                  className={`menu-item${on ? ' is-checked' : ''}`} onClick={() => onChange({ ...value, merges: m.id })}
                >
                  <span className="menu-check-box" aria-hidden="true">{on && <Icon name="check" size={12} />}</span>
                  <span className="menu-item-text">{m.label}</span>
                </button>
              );
            })}
          </div>
          {count > 0 && (
            <>
              <div className="menu-divider" role="separator" />
              <button type="button" className="menu-item menu-clear" onClick={() => onChange(NO_FILTER)}>
                <span className="menu-check-box" aria-hidden="true"><Icon name="x" size={12} /></span>
                <span className="menu-item-text">Clear filters</span>
              </button>
            </>
          )}
        </Popover>
      )}
    </>
  );
}
