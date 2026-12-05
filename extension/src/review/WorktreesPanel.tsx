import { useId } from 'react';
import type { Worktree } from '../../../shared/types';
import { editorFolderUrl, editorLabel } from '../lib/editor';
import { openTab } from '../lib/openTab';
import { usePrefs } from '../lib/prefs';
import { relativeTime } from '../lib/time';
import { encodeUrlState } from '../lib/urlState';
import { CopyButton } from '../ui/CopyButton';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';

export interface WorktreesPanelProps {
  /** Null until the list has loaded. */
  worktrees: Worktree[] | null;
  /** The repo being reviewed, carried into a review opened in a new tab. */
  repoId: string;
  error: string | null;
  /** The base the ahead/behind counts are measured against. */
  base?: string;
  /** Sets compare to `w.branch ?? w.head` and switches to the Files tab. */
  onOpen(w: Worktree): void;
  onClose(): void;
}

const PRUNE_COMMAND = 'git worktree prune';

/** The command that removes a worktree, for the user to run: the path is single-quoted for a POSIX shell. */
export const removeCommand = (path: string) => `git worktree remove '${path.replace(/'/g, `'\\''`)}'`;

/** What the row is called: its branch, or "(detached)". */
const nameOf = (w: Worktree) => w.branch ?? '(detached)';

/** A name that tells rows apart for assistive tech: detached rows all read "(detached)", so add the sha. */
const detachedRef = (w: Worktree) => (w.head ? w.head.slice(0, 7) : w.path);
const labelOf = (w: Worktree) => (w.branch ?? `(detached ${detachedRef(w)})`);

/** A folder that can't be reviewed: git or the disk says it is gone. */
const isGone = (w: Worktree) => w.missing || w.prunable;

function Warnings({ w }: { w: Worktree }) {
  return (
    <>
      {w.locked && <span className="worktree-warn" title={w.lockReason ?? undefined}>locked</span>}
      {w.prunable && <span className="worktree-warn">prunable</span>}
      {w.missing && <span className="worktree-warn">folder missing</span>}
    </>
  );
}

function Stats({ w }: { w: Worktree }) {
  return (
    <>
      {w.ahead !== null && w.behind !== null && <span className="worktree-ahead">{`↑${w.ahead} ↓${w.behind}`}</span>}
      {w.changedFiles !== null && (
        w.changedFiles > 0
          ? <span className="worktree-changes">{`✎ ${w.changedFiles}`}</span>
          : <span className="worktree-clean muted">clean</span>
      )}
    </>
  );
}

function Summary({ w, nameId }: { w: Worktree; nameId: string }) {
  const gone = isGone(w);
  return (
    <>
      <span id={nameId} className="worktree-name" data-detached={w.branch === null || undefined}>
        {nameOf(w)}
        {/* Detached rows all read "(detached)": the sha (or path) tells them apart for assistive tech. */}
        {w.branch === null && <span className="sr-only">{` ${detachedRef(w)}`}</span>}
      </span>
      <span className="worktree-path" title={w.path}>{w.path}</span>
      <span className="worktree-meta">
        <Warnings w={w} />
        {!gone && <Stats w={w} />}
        {w.lastCommitTime !== null && <span className="worktree-age muted">{relativeTime(w.lastCommitTime, Date.now())}</span>}
      </span>
    </>
  );
}

/**
 * The repo's working copies, main first. A row opens that branch's review; folders that are gone
 * can't be opened, and offer the `git worktree prune` command to copy instead (BranchLens never runs it).
 * The popover around it belongs to the header.
 */
export function WorktreesPanel({ worktrees, repoId, error, base, onOpen, onClose }: WorktreesPanelProps) {
  const { prefs } = usePrefs();
  const editorName = editorLabel(prefs.editor);
  const idBase = useId();
  const open = (w: Worktree) => { onOpen(w); onClose(); };
  /** The same review, in a tab of its own; the panel stays open for the next one. */
  const openInTab = (w: Worktree, background = false) => {
    const query = encodeUrlState({ repo: repoId, base, compare: w.branch ?? w.head ?? undefined, tab: 'files' });
    openTab(`${location.origin}${location.pathname}?${query}`, { background });
  };

  return (
    <>
      <div className="notes-panel-header">
        <h2>Worktrees</h2>
        {base && <span className="muted worktrees-base">{`↑↓ vs ${base}`}</span>}
      </div>
      {error && <p role="alert" className="notes-empty notice-error-text">{error}</p>}
      {!error && worktrees === null && <p className="notes-empty muted">Loading…</p>}
      {worktrees !== null && worktrees.length === 0 && !error && <p className="notes-empty muted">No worktrees.</p>}
      {worktrees !== null && worktrees.length > 0 && (
        <ul className="notes-list worktrees-list">
          {worktrees.map((w, i) => {
            const nameId = `${idBase}-${i}`;
            const target = w.branch ?? w.head;
            const gone = isGone(w);
            const editorHref = gone ? null : editorFolderUrl(prefs.editor, w.path, prefs.editorTemplate);
            return (
              <li key={w.path} className={`worktree-row${gone ? ' is-gone' : ''}`}>
                {gone || !target ? (
                  <div className="worktree-main"><Summary w={w} nameId={nameId} /></div>
                ) : (
                  <button
                    type="button" className="worktree-main" aria-label={`Review ${labelOf(w)}`}
                    onClick={(e) => (e.ctrlKey || e.metaKey ? openInTab(w, true) : open(w))}
                    onAuxClick={(e) => { if (e.button === 1) openInTab(w, true); }}
                  ><Summary w={w} nameId={nameId} /></button>
                )}
                <span className="worktree-actions">
                  {!gone && target && (
                    <button
                      type="button" aria-label="Open review in new tab" aria-describedby={nameId}
                      {...tip('Open review in new tab', { dir: 'sw', className: 'icon-only' })}
                      onClick={() => openInTab(w)}
                    ><Icon name="plus" /></button>
                  )}
                  {editorHref && (
                    <a
                      href={editorHref} aria-label={`Open ${labelOf(w)} in ${editorName}`}
                      {...tip(`Open in ${editorName}`, { dir: 'sw', className: 'icon-only' })}
                    ><Icon name="linkExternal" /></a>
                  )}
                  <CopyButton text={w.path} label={`Copy path of ${labelOf(w)}`} className="icon-only" />
                  {!gone && !w.isMain && (
                    <CopyButton text={removeCommand(w.path)} label="Copy remove command" className="icon-only" describedBy={nameId} />
                  )}
                  {gone && (
                    <CopyButton text={PRUNE_COMMAND} label={`Copy ${PRUNE_COMMAND}`} className="button">
                      Copy <code>{PRUNE_COMMAND}</code>
                    </CopyButton>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
