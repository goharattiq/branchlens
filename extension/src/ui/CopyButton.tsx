import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { tip } from './Tooltip';

const COPIED_MS = 1500;

/**
 * Copies `text` and shows a tick for a moment once the copy really happened.
 *
 * With no children it is the bare icon button used on diff card headers; pass children (and a
 * `className` such as `button`) for a labelled one, which says "Copied" while the tick is up.
 */
export function CopyButton({ text, label, className, describedBy, children }: {
  text: string;
  label: string;
  className?: string;
  /** The id of text that says what this button belongs to, when several look alike. */
  describedBy?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    try {
      await clipboard.writeText(text);
    } catch {
      return; // Clipboard blocked: nothing was copied, so don't claim it was.
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  const base = className ?? 'copy-button';
  return (
    <button
      type="button" aria-label={copied ? 'Copied' : label} aria-describedby={describedBy}
      {...tip(copied ? 'Copied' : label, { dir: 's', className: `${base}${copied ? ' is-copied' : ''}` })}
      onClick={() => void copy()}
    >
      {children === undefined
        ? <Icon name={copied ? 'check' : 'copy'} />
        : copied ? <><Icon name="check" />Copied</> : children}
    </button>
  );
}
