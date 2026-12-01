import { useEffect, useRef } from 'react';
import { Icon } from '../ui/Icon';

export const SHORTCUTS: ReadonlyArray<readonly [key: string, label: string]> = [
  ['j', 'Next file'],
  ['k', 'Previous file'],
  ['n', 'Next change'],
  ['p', 'Previous change'],
  ['v', 'Toggle viewed'],
  ['e', 'Expand or collapse file'],
  ['t', 'Show or hide the file tree'],
  ['/', 'Filter files'],
  ['?', 'Show shortcuts'],
];

export function ShortcutHelp({ onClose }: { onClose(): void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="shortcut-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="shortcut-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div className="shortcut-header">
          <h2 className="shortcut-title">Keyboard shortcuts</h2>
          <button type="button" className="copy-button" aria-label="Close shortcuts" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <ul className="shortcut-list">
          {SHORTCUTS.map(([key, label]) => (
            <li key={key}><kbd>{key}</kbd>{label}</li>
          ))}
        </ul>
        <div className="shortcut-footer">
          <span className="muted"><kbd>Esc</kbd> closes this</span>
          <button type="button" className="button" ref={closeRef} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
