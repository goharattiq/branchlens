import { useCallback, useEffect, useRef, useState } from 'react';
import { storage, type Note } from './storage';

/**
 * Private line notes: what you'd leave as review comments on your own branch. They stay in the
 * browser's local storage; "Copy as Markdown" puts them on the clipboard for a PR description or a
 * to-do list. The one way they leave is if you choose "Open with your notes as the description" on
 * the GitHub link — that prefills them into github.com's new-PR form (see prLink.ts); nothing is
 * sent until you submit that form yourself.
 */

export type { Note };

/** Notes belong to a comparison, like Viewed state. */
export const notesKey = (repo: string, base: string, compare: string) => `${repo}\0${base}\0${compare}`;

let counter = 0;
export function newNoteId(now = Date.now()): string {
  counter = (counter + 1) % 1_000_000;
  return `${now.toString(36)}-${counter.toString(36)}`;
}

/** Notes in reading order: by file, then by line, base side before compare side on the same line. */
export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1
      : a.line !== b.line ? a.line - b.line
        : a.side === b.side ? a.createdAt - b.createdAt : a.side === 'old' ? -1 : 1);
}

/** A Markdown checklist grouped by file, quoting each line the note is about. */
export function notesToMarkdown(notes: Note[], title: string): string {
  const out = [`## ${title}`, ''];
  let file: string | null = null;
  for (const n of sortNotes(notes)) {
    if (n.path !== file) {
      if (file !== null) out.push('');
      out.push(`### \`${n.path}\``, '');
      file = n.path;
    }
    const where = `L${n.line}${n.side === 'old' ? ' (base)' : ''}`;
    const body = n.text.trim().split('\n').join('\n  ');
    out.push(`- [ ] **${where}** ${body}`);
    if (n.quote.trim()) out.push(`  \`${n.quote.trim().replace(/`/g, 'ˋ')}\``);
  }
  return `${out.join('\n')}\n`;
}

export interface NotesApi {
  notes: Note[];
  add(note: Omit<Note, 'id' | 'createdAt'>): void;
  edit(id: string, text: string): void;
  remove(id: string): void;
}

/**
 * The notes of one comparison, kept in sync with other tabs. Writes are read-modify-write on the
 * whole map so a note added in another tab is never lost.
 */
export function useNotes(key: string | null): NotesApi {
  const [all, setAll] = useState<Record<string, Note[]>>({});
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    storage.get('notes').then((n) => { if (alive) setAll(n); }, () => {});
    const off = storage.onChange('notes', setAll);
    return () => { alive = false; off(); };
  }, []);

  const change = useCallback((fn: (list: Note[]) => Note[]) => {
    if (!key) return;
    setAll((cur) => ({ ...cur, [key]: fn(cur[key] ?? []) }));
    writes.current = writes.current.then(async () => {
      try {
        const store = await storage.get('notes');
        const next = fn(store[key] ?? []);
        const { [key]: _old, ...rest } = store;
        await storage.set('notes', next.length > 0 ? { ...rest, [key]: next } : rest);
      } catch {
        // Kept for this page; the next successful write carries it.
      }
    });
  }, [key]);

  return {
    notes: key ? all[key] ?? [] : [],
    add: useCallback((n) => change((list) => [...list, { ...n, id: newNoteId(), createdAt: Date.now() }]), [change]),
    edit: useCallback((id, text) => change((list) => list.map((n) => (n.id === id ? { ...n, text } : n))), [change]),
    remove: useCallback((id) => change((list) => list.filter((n) => n.id !== id)), [change]),
  };
}
