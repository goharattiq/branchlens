import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { tip } from './Tooltip';

const COPIED_MS = 1500;

/**
 * Copies `text` and shows a tick for a moment once the copy really happened.
 *
 * With no children it is the bare icon button used on diff card headers; pass children (and a
 * `className` such as `button`) for a labelled one, which says "Copied" while the tick is up.
 */
export function CopyButton({ text, label, className, icon = 'copy', children }: {
  text: string;
  label: string;
  className?: string;
  /** The glyph on the bare button, when "copy" would be mistaken for another copy button beside it. */
  icon?: IconName;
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
      type="button" aria-label={copied ? 'Copied' : label}
      {...tip(copied ? 'Copied' : label, { dir: 's', className: `${base}${copied ? ' is-copied' : ''}` })}
      onClick={() => void copy()}
    >
      {children === undefined
        ? <Icon name={copied ? 'check' : icon} />
        : copied ? <><Icon name="check" />Copied</> : children}
    </button>
  );
}
