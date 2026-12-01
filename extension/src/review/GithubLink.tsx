import { useEffect, useRef, useState } from 'react';
import type { BranchList, Repo } from '../../../shared/types';
import { notesKey, notesToMarkdown, sortNotes, type Note } from '../lib/notes';
import { bareBranch, comparePushed, compareUrl, githubSlug } from '../lib/prLink';
import { storage } from '../lib/storage';
import { Icon } from '../ui/Icon';
import { onMenuKeyDown, Popover, useFocusFirstItem } from '../ui/Popover';
import { tip } from '../ui/Tooltip';

function openTab(url: string): void {
  if (chrome.tabs?.create) void chrome.tabs.create({ url });
  else window.open(url, '_blank', 'noopener');
}

/**
 * The return trip to github.com. When the open comparison belongs to a GitHub repo whose compare
 * branch is pushed, this opens github.com's compare/PR page for it. The branch's own notes can be
 * sent along as the draft description — an explicit choice, since it is the one time notes leave the
 * browser (and even then GitHub only prefills the form; nothing is submitted until the user does).
 */
export function GithubLink({ repo, base, compare, branches }: {
  repo: Repo | null | undefined;
  base?: string;
  compare?: string;
  branches: BranchList | null;
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const button = useRef<HTMLButtonElement>(null);
  useFocusFirstItem(open);

  const key = repo && base && compare ? notesKey(repo.id, base, compare) : null;
  useEffect(() => {
    if (!key) { setNotes([]); return; }
    let alive = true;
    void storage.get('notes').then((all) => { if (alive) setNotes(all[key] ?? []); });
    const off = storage.onChange('notes', (all) => setNotes(all[key] ?? []));
    return () => { alive = false; off(); };
  }, [key]);

  const slug = githubSlug(repo);
  if (!slug || !base || !compare) return null;

  const bareCompare = bareBranch(compare);
  if (!comparePushed(branches, compare)) {
    return (
      <button
        type="button" disabled aria-label="Open on GitHub"
        {...tip(`Push ${bareCompare} to origin to open it on GitHub`, { dir: 'sw', className: 'button icon-button' })}
      ><Icon name="linkExternal" /></button>
    );
  }

  const go = (withNotes: boolean) => {
    const body = withNotes
      ? notesToMarkdown(sortNotes(notes), `Review notes: ${bareCompare} → ${bareBranch(base)}`)
      : undefined;
    openTab(compareUrl(slug, base, compare, body));
    setOpen(false);
  };

  return (
    <>
      <button
        ref={button} type="button" aria-label="Open on GitHub"
        aria-haspopup="menu" aria-expanded={open}
        {...tip(`Open this comparison on github.com/${slug}`, { dir: 'sw', className: `button icon-button${open ? ' is-active' : ''}` })}
        onClick={() => setOpen((o) => !o)}
      ><Icon name="linkExternal" /></button>
      {open && (
        <Popover anchor={button} onClose={() => setOpen(false)} role="menu" label="Open on GitHub" className="menu" onKeyDown={onMenuKeyDown}>
          <button type="button" role="menuitem" className="menu-item" onClick={() => go(false)}>
            <Icon name="linkExternal" />
            <span className="menu-item-text">Open the comparison<span className="menu-item-hint">New pull request for {bareCompare}</span></span>
          </button>
          <button
            type="button" role="menuitem" className="menu-item" disabled={notes.length === 0}
            onClick={() => go(true)}
          >
            <Icon name="fileText" />
            <span className="menu-item-text">
              {notes.length > 0 ? 'Open with your notes as the description' : 'No notes to carry over'}
              <span className="menu-item-hint">
                {notes.length > 0 ? `${notes.length} note${notes.length === 1 ? '' : 's'} prefill the PR body` : 'Add notes in the Files tab first'}
              </span>
            </span>
          </button>
        </Popover>
      )}
    </>
  );
}
