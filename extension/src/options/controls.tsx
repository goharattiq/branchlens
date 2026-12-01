import { useEffect, useId, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';

/**
 * One settings card: an anchor for the side navigation, a heading that opens and closes the card,
 * an optional lead, and the body.
 *
 * Most cards start closed so the page reads as a short menu of what can be changed rather than a
 * long scroll; the few that nothing works without (see OPEN_BY_DEFAULT in Options) start open.
 * Navigating to a card — a side-nav click, a `#hash` link, or Expand all — opens it.
 */
export function Section({ id, icon, title, description, children, aside, defaultOpen = false }: {
  id: string;
  icon: IconName;
  title: string;
  description?: ReactNode;
  /** Shown at the right of the heading (a status, a count). */
  aside?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Opened from outside: a nav link, a hash in the URL, or Expand all / Collapse all.
  useEffect(() => {
    const el = document.getElementById(id);
    if (!el) return;
    const onReveal = (e: Event) => setOpen((e as CustomEvent<boolean>).detail);
    el.addEventListener(SECTION_EVENT, onReveal);
    return () => el.removeEventListener(SECTION_EVENT, onReveal);
  }, [id]);

  return (
    <section className={`options-section${open ? ' is-open' : ''}`} id={id} aria-labelledby={`${id}-title`}>
      <div className="options-section-header">
        <button
          type="button" className="options-section-toggle" id={`${id}-title`}
          aria-expanded={open} aria-controls={`${id}-body`}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name={icon} className="options-section-icon" />
          <h2>{title}</h2>
          {aside}
          <Icon name={open ? 'chevronDown' : 'chevronRight'} className="options-section-chevron" />
        </button>
        {description && <p className="muted">{description}</p>}
      </div>
      {open && <div className="options-section-body" id={`${id}-body`}>{children}</div>}
    </section>
  );
}

/** Opening and closing a card from outside it (see Section). */
const SECTION_EVENT = 'branchlens:section';

/** Opens or closes the card with this id, if it is on the page. */
export function revealSection(id: string, open = true): void {
  document.getElementById(id)?.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: open }));
}

/** An on/off switch with its label and an optional hint underneath. */
export function Switch({ checked, onChange, label, hint, disabled }: {
  checked: boolean;
  onChange(next: boolean): void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  // The wrapping <label> makes the whole row clickable; the name and description are wired explicitly
  // so the switch's accessible name is the label alone.
  return (
    <label className={`switch-row${disabled ? ' is-disabled' : ''}`}>
      <span className="switch-text">
        <span className="switch-label" id={`${id}-l`}>{label}</span>
        {hint && <span className="switch-hint muted" id={`${id}-h`}>{hint}</span>}
      </span>
      <button
        type="button" role="switch" aria-checked={checked} disabled={disabled}
        aria-labelledby={`${id}-l`} aria-describedby={hint ? `${id}-h` : undefined}
        className="switch" onClick={() => onChange(!checked)}
      ><span className="switch-thumb" /></button>
    </label>
  );
}

/** A radio group drawn as segmented buttons (the theme switch's look), with arrow-key movement. */
export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode; icon?: IconName; title?: string }>;
  onChange(next: T): void;
}) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const next = (at + step + options.length) % options.length;
    onChange(options[next].value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button
          key={String(o.value)} type="button" role="radio" aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1} className="segmented-item" title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} />}{o.label}
        </button>
      ))}
    </div>
  );
}

/** A labelled row: name and hint on the left, the control on the right. */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="field-row">
      <div className="field-text">
        <div className="field-label">{label}</div>
        {hint && <div className="field-hint muted">{hint}</div>}
      </div>
      <div className="field-control">{children}</div>
    </div>
  );
}

/** Severity as a small coloured pill. */
export function SeverityPill({ severity }: { severity: 'error' | 'warning' | 'info' }) {
  return <span className={`severity-pill sev-${severity}`}>{severity === 'info' ? 'note' : severity}</span>;
}
