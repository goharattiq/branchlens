import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

const COPIED_MS = 1500;

/** Icon button that copies `text` and shows a tick for a moment once the copy really happened. */
export function CopyButton({ text, label }: { text: string; label: string }) {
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
  return (
    <button
      type="button" className={`copy-button${copied ? ' is-copied' : ''}`}
      aria-label={copied ? 'Copied' : label} title={copied ? 'Copied' : label}
      onClick={() => void copy()}
    >
      <Icon name={copied ? 'check' : 'copy'} />
    </button>
  );
}
