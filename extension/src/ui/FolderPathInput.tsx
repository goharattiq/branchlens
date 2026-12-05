import { useEffect, useId, useRef, useState } from 'react';
import type { ListDirsResult } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { useListDirsSupported } from '../lib/helperInfo';
import { Icon } from './Icon';

export interface FolderPathInputProps {
  value: string;
  onChange(v: string): void;
  onSubmit(v: string): void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
}

const DEBOUNCE_MS = 150;

interface Suggestions {
  /** The typed text these were looked up for; they are shown only while it is still the value. */
  prefix: string;
  /** Folder paths as displayed (home shortened to `~`). */
  paths: string[];
}

/** `/Users/me/code` → `~/code` when it is at or under `home`. */
function shorten(path: string, home: string): string {
  const h = home.replace(/\/+$/, '');
  if (!h) return path;
  if (path === h) return '~';
  return path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}

/**
 * A folder path field. With a helper that can list folders it is an ARIA combobox that completes the
 * path one level at a time; otherwise it is a plain text field and nothing is looked up. It is one
 * `<input>` either way, so the field keeps focus when the helper's answer about itself arrives.
 */
export function FolderPathInput({ value, onChange, onSubmit, ariaLabel, placeholder, disabled }: FolderPathInputProps) {
  const supported = useListDirsSupported();
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [open, setOpen] = useState(false);
  // The keyboard's choice only. The pointer's hover is styled by CSS and never changes what Enter or Tab
  // act on, so a pointer resting under a newly shown list can't redirect them to a neighbouring folder.
  const [active, setActive] = useState(-1);
  const listId = useId();
  const activeRef = useRef<HTMLLIElement>(null);

  // Look up the typed prefix after a pause. Changing the value (or unmounting) abandons the lookup in
  // flight, so only the answer for the latest text is ever shown. A bare `~` or a name with no slash
  // has no parent folder to list, so it asks nothing.
  useEffect(() => {
    if (!supported || !value.includes('/')) { setSuggestions(null); return; }
    let current = true;
    const timer = setTimeout(() => {
      hostClient.call<ListDirsResult>('listDirs', { prefix: value }).then(
        (r) => {
          if (!current) return;
          const home = r?.home ?? '';
          setSuggestions({ prefix: value, paths: (r?.dirs ?? []).map((d) => shorten(d, home)) });
          setActive(-1);
        },
        () => { if (current) setSuggestions(null); },
      );
    }, DEBOUNCE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [value, supported]);

  const paths = suggestions && suggestions.prefix === value ? suggestions.paths : [];
  const expanded = supported && open && paths.length > 0;

  useEffect(() => {
    if (expanded) activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, active]);

  const accept = (path: string) => { setOpen(true); setActive(-1); onChange(`${path}/`); };
  const chosen = expanded && active >= 0 ? paths[active] : undefined;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const atEnd = e.currentTarget.selectionStart === value.length && e.currentTarget.selectionEnd === value.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!supported || paths.length === 0) return;
      e.preventDefault();
      if (!expanded) { setOpen(true); return; }
      setActive((a) => (e.key === 'ArrowDown' ? Math.min(a + 1, paths.length - 1) : Math.max(a - 1, -1)));
    } else if (e.key === 'Tab' && !e.shiftKey && chosen !== undefined) {
      e.preventDefault();
      accept(chosen);
    } else if (e.key === 'ArrowRight' && !e.shiftKey && chosen !== undefined && atEnd) {
      e.preventDefault();
      accept(chosen);
    } else if (e.key === 'Enter') {
      // The field's own form never sees this Enter: the caller's onSubmit is the one way to submit.
      e.preventDefault();
      setOpen(false);
      if (chosen !== undefined) { onChange(chosen); onSubmit(chosen); } else onSubmit(value);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const comboProps = supported
    ? {
        role: 'combobox' as const,
        'aria-expanded': expanded,
        'aria-controls': listId,
        'aria-autocomplete': 'list' as const,
        'aria-activedescendant': expanded && active >= 0 ? `${listId}-${active}` : undefined,
        autoComplete: 'off',
        spellCheck: false,
      }
    : {};

  return (
    <div className="folder-input">
      <input
        type="text" className="text-input" aria-label={ariaLabel} placeholder={placeholder} disabled={disabled}
        value={value}
        {...comboProps}
        onChange={(e) => { setOpen(true); setActive(-1); onChange(e.target.value); }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {expanded && (
        <ul role="listbox" id={listId} className="picker-list folder-input-list" aria-label={ariaLabel}>
          {paths.map((path, idx) => (
            <li
              key={path} id={`${listId}-${idx}`} ref={idx === active ? activeRef : undefined}
              role="option" aria-selected={idx === active}
              className={`picker-option${idx === active ? ' active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => accept(path)}
            >
              <Icon name="folder" className="muted" />
              <span className="picker-option-label">{path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
