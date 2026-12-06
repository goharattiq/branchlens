import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Icon, type IconName } from '../ui/Icon';
import { tip } from '../ui/Tooltip';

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
  /** Heading of the open menu, and the button's tooltip, e.g. "Switch repository". */
  title?: string;
  /** Leading icon on the button. */
  icon?: IconName;
  /** Muted text before the value, e.g. "base:". */
  prefix?: string;
  /** Show values in the monospace font (branch names). */
  mono?: boolean;
}

const MAX_SHOWN = 300;

/**
 * Long names are cut with an ellipsis; on hover, give such a label its full text as a tooltip (and
 * drop it again when the label fits). Runs on React's pointerover, before the shared tooltip layer's
 * document listener reads `data-tooltip`.
 */
function showFullIfTruncated(e: PointerEvent<HTMLElement>): void {
  const el = e.currentTarget;
  if (el.scrollWidth > el.clientWidth) el.setAttribute('data-tooltip', el.textContent ?? '');
  else el.removeAttribute('data-tooltip');
}

export function Picker<T>(props: PickerProps<T>) {
  const { items, value, getKey, getLabel, getHint, recentKeys = [], onChange, placeholder, label, title, icon, prefix, mono } = props;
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

  // A long name is cut short with an ellipsis; the bubble then shows it whole instead of the title.
  const valueRef = useRef<HTMLSpanElement>(null);
  const [trimmed, setTrimmed] = useState(false);
  useEffect(() => {
    const el = valueRef.current;
    if (!el) return;
    const check = () => setTrimmed(el.scrollWidth > el.clientWidth);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [buttonText]);

  const activeId = visible[active] ? `${listId}-${active}` : undefined;
  // While the menu is open, its own heading says the same thing, so the bubble would only be noise.
  const tipText = trimmed ? buttonText : title;
  const buttonTip = tipText && !open ? tip(tipText, { dir: 'se', className: 'picker-button' }) : { className: 'picker-button' };

  return (
    <div className={`picker${mono ? ' picker-mono' : ''}`} ref={root}>
      <button
        type="button" aria-haspopup="listbox" aria-expanded={open}
        aria-label={label ? `${label}: ${buttonText}` : undefined}
        {...buttonTip}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        {icon && <Icon name={icon} className="picker-icon" />}
        {prefix && <span className="picker-prefix">{prefix}</span>}
        <span className="picker-value" ref={valueRef}>{buttonText}</span>
        <Icon name="chevronDown" size={12} className="picker-caret" />
      </button>
      {open && (
        <div className="picker-menu">
          {title && <div className="picker-title">{title}</div>}
          <div className="picker-filter-wrap">
            <Icon name="search" className="picker-filter-icon" />
            <input
              autoFocus className="picker-filter" placeholder="Filter…" aria-label={`Filter ${label ?? 'items'}`}
              role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={activeId}
              value={query} onKeyDown={onKeyDown}
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            />
          </div>
          {visible.length === 0 ? (
            <div className="picker-empty">No matches</div>
          ) : (
            <ul role="listbox" id={listId} className="picker-list" aria-label={label}>
              {visible.map((item, idx) => {
                const key = getKey(item);
                const hint = getHint?.(item);
                return (
                  <li
                    key={key} id={`${listId}-${idx}`} ref={idx === active ? activeRef : undefined}
                    role="option" aria-selected={key === value}
                    className={`picker-option${idx === active ? ' active' : ''}`}
                    onMouseEnter={() => setActive(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(key)}
                  >
                    <span className="picker-check">{key === value && <Icon name="check" />}</span>
                    <span className="picker-option-label tooltipped-n" onPointerOver={showFullIfTruncated}>
                      {getLabel(item)}
                    </span>
                    {hint ? <span className="picker-option-hint">{hint}</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="picker-footer" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
            <span><kbd>Enter</kbd> to select</span>
            <span><kbd>Esc</kbd> to close</span>
          </div>
        </div>
      )}
    </div>
  );
}
