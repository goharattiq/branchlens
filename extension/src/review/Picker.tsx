import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface PickerProps<T> {
  items: T[];
  value: string | null;
  getKey(t: T): string;
  getLabel(t: T): string;
  getHint?(t: T): string;
  /** Keys shown first, in this order (most recent first). */
  recentKeys?: string[];
  onChange(key: string): void;
  placeholder: string;
  /** Accessible name prefix, e.g. "Base". */
  label?: string;
}

const MAX_SHOWN = 300;

export function Picker<T>(props: PickerProps<T>) {
  const { items, value, getKey, getLabel, getHint, recentKeys = [], onChange, placeholder, label } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const activeRef = useRef<HTMLLIElement>(null);

  const ordered = useMemo(() => {
    const byKey = new Map(items.map((i) => [getKey(i), i]));
    const recent = recentKeys.filter((k, idx) => byKey.has(k) && recentKeys.indexOf(k) === idx);
    const recentSet = new Set(recent);
    return [...recent.map((k) => byKey.get(k)!), ...items.filter((i) => !recentSet.has(getKey(i)))];
  }, [items, recentKeys, getKey]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q ? ordered.filter((i) => getLabel(i).toLowerCase().includes(q)) : ordered;
    return matches.slice(0, MAX_SHOWN);
  }, [ordered, query, getLabel]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Keep the keyboard-highlighted option visible inside the capped-height list.
  useEffect(() => {
    if (open) activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, visible]);

  const selected = value === null ? undefined : items.find((i) => getKey(i) === value);
  const buttonText = selected ? getLabel(selected) : value ?? placeholder;

  const openMenu = () => { setQuery(''); setActive(0); setOpen(true); };
  const choose = (key: string) => { setOpen(false); onChange(key); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visible[active]) choose(getKey(visible[active]));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="picker" ref={root}>
      <button
        type="button" className="picker-button" aria-haspopup="listbox" aria-expanded={open}
        aria-label={label ? `${label}: ${buttonText}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        <span className="picker-value">{buttonText}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="picker-menu">
          <input
            autoFocus className="picker-filter" placeholder="Filter…" aria-label={`Filter ${label ?? 'items'}`}
            value={query} onKeyDown={onKeyDown}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          />
          {visible.length === 0 ? (
            <div className="picker-empty">No matches</div>
          ) : (
            <ul role="listbox" id={listId} className="picker-list">
              {visible.map((item, idx) => {
                const key = getKey(item);
                const hint = getHint?.(item);
                return (
                  <li
                    key={key} ref={idx === active ? activeRef : undefined} role="option" aria-selected={key === value}
                    className={`picker-option${idx === active ? ' active' : ''}`}
                    onMouseEnter={() => setActive(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(key)}
                  >
                    <span className="picker-option-label">{getLabel(item)}</span>
                    {hint ? <span className="picker-option-hint">{hint}</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
