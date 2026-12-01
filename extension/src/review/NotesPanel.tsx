import { useRef, useState } from 'react';
import { notesToMarkdown, sortNotes, type Note } from '../lib/notes';
import { Icon } from '../ui/Icon';
import { Popover } from '../ui/Popover';
import { tip } from '../ui/Tooltip';

export interface NotesPanelProps {
  notes: Note[];
  /** Heading of the Markdown export, e.g. "Review notes: feature → main". */
  title: string;
  onReveal(note: Note): void;
  onRemove(id: string): void;
}

/** Toolbar button with the note count, opening the list of every note and the Markdown export. */
export function NotesPanel({ notes, title, onReveal, onRemove }: NotesPanelProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const sorted = sortNotes(notes);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(notesToMarkdown(notes, title));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: say nothing rather than claim a copy.
    }
  };

  return (
    <>
      <button
        ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Notes (${notes.length})`}
        {...tip(notes.length ? 'Your private notes on this branch' : 'Private notes: hover a line and press +', {
          dir: 'sw', className: `toolbar-icon notes-button${open ? ' is-active' : ''}`,
        })}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="comment" />
        {notes.length > 0 && <span className="toolbar-badge">{notes.length}</span>}
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Notes" className="notes-panel">
          <div className="notes-panel-header">
            <h2>Notes</h2>
            <button type="button" className="button" disabled={notes.length === 0} onClick={() => void copy()}>
              <Icon name={copied ? 'check' : 'markdown'} />{copied ? 'Copied' : 'Copy as Markdown'}
            </button>
          </div>
          {sorted.length === 0 ? (
            <p className="notes-empty muted">
              Hover any line in a diff and press <Icon name="plus" size={12} /> to leave yourself a note. Notes stay in
              this browser.
            </p>
          ) : (
            <ul className="notes-list">
              {sorted.map((n) => (
                <li key={n.id} className="notes-item">
                  <button type="button" className="notes-item-main" onClick={() => { setOpen(false); onReveal(n); }}>
                    <span className="notes-item-where">
                      {n.path}<span className="muted">:{n.line}{n.side === 'old' ? ' (base)' : ''}</span>
                    </span>
                    <span className="notes-item-text">{n.text}</span>
                  </button>
                  <button
                    type="button" aria-label="Delete note"
                    {...tip('Delete', { dir: 'w', className: 'icon-only icon-danger' })}
                    onClick={() => onRemove(n.id)}
                  ><Icon name="trash" size={14} /></button>
                </li>
              ))}
            </ul>
          )}
        </Popover>
      )}
    </>
  );
}
