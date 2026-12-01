import { useEffect, useRef, useState } from 'react';
import { INVALID_PATTERN_MESSAGE, addRepoRule } from '../lib/ruleStore';
import { isValidPattern } from '../lib/rules';
import { Icon } from '../ui/Icon';
import { onMenuKeyDown, Popover, useFocusFirstItem } from '../ui/Popover';
import { tip } from '../ui/Tooltip';

const COMPOUND_EXTENSIONS = ['.min.js', '.d.ts', '.lock'];

/** Compound extensions (see above) become a recursive extension rule; anything else is skipped by exact path. */
export function suggestRule(path: string): string {
  const ext = COMPOUND_EXTENSIONS.find((e) => path.endsWith(e));
  return ext ? `**/*${ext}` : escapeGitignore(path);
}

/**
 * Makes a literal path a gitignore pattern: escapes `[`, `]`, `*`, `\`, and a leading `#` or `!`.
 * `?` is deliberately left alone: the `ignore` package cannot match a literal `?` through `\?` (or `[?]`),
 * so an escaped one would never match the file. Unescaped, it matches the file itself (and look-alikes).
 */
function escapeGitignore(path: string): string {
  return path.replace(/[[\]*\\]/g, '\\$&').replace(/^[#!]/, '\\$&');
}

type Stage = 'closed' | 'menu' | 'edit';

export interface FileMenuProps {
  repoId: string;
  path: string;
  /** Current Viewed state, or null when this view has no Viewed state for the file. */
  viewed?: boolean | null;
  onToggleViewed?(): void;
  /** URL that opens the file in the user's editor, or null when that is turned off. */
  editorHref?: string | null;
  editorName?: string;
  /** Scrolls the file's diff into view. */
  onReveal?(): void;
}

/**
 * The `⋯` button on a tree row and its menu: copy the path, open the file in your editor, mark it
 * viewed, jump to its diff, or skip files like it (which appends a repo skip rule).
 *
 * The menu is portalled (ui/Popover) because the tree scrolls: a menu drawn inside it was clipped
 * and, on the lower rows, never visible at all.
 */
export function FileMenu({ repoId, path, viewed = null, onToggleViewed, editorHref = null, editorName = 'editor', onReveal }: FileMenuProps) {
  const [stage, setStage] = useState<Stage>('closed');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useFocusFirstItem(stage === 'menu');

  useEffect(() => {
    if (stage !== 'edit') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStage('closed');
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [stage]);

  const close = () => setStage('closed');
  const run = (fn?: () => void) => () => { close(); fn?.(); };

  const copyPath = async () => {
    try {
      await navigator.clipboard?.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: nothing was copied, so nothing to confirm.
    }
  };

  const startEdit = () => {
    setDraft(suggestRule(path));
    setError(null);
    setStage('edit');
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidPattern(draft)) {
      setError(INVALID_PATTERN_MESSAGE);
      return;
    }
    setSaving(true);
    try {
      await addRepoRule(repoId, draft);
      setStage('closed');
    } catch (err) {
      setError(`Couldn't save the rule: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="file-menu">
      <button
        ref={button} type="button" aria-label={`Actions for ${path}`}
        {...tip(copied ? 'Path copied' : 'File actions', { dir: 'sw', className: `file-menu-button${copied ? ' is-copied' : ''}` })}
        aria-haspopup="menu" aria-expanded={stage === 'menu'}
        onClick={() => setStage((s) => (s === 'menu' ? 'closed' : 'menu'))}
      >
        <Icon name={copied ? 'check' : 'kebab'} />
      </button>
      {stage === 'menu' && (
        <Popover anchor={button} onClose={close} role="menu" label={`Actions for ${path}`} className="menu" onKeyDown={onMenuKeyDown}>
          <button type="button" role="menuitem" className="menu-item" onClick={run(() => void copyPath())}>
            <Icon name="copy" />Copy path
          </button>
          {onReveal && (
            <button type="button" role="menuitem" className="menu-item" onClick={run(onReveal)}>
              <Icon name="fileCode" />Show diff
            </button>
          )}
          {editorHref && (
            <a role="menuitem" className="menu-item" href={editorHref} onClick={close}>
              <Icon name="linkExternal" />Open in {editorName}
            </a>
          )}
          {viewed !== null && onToggleViewed && (
            <button type="button" role="menuitem" className="menu-item" onClick={run(onToggleViewed)}>
              <Icon name={viewed ? 'eyeOff' : 'check'} />{viewed ? 'Mark as not viewed' : 'Mark as viewed'}
            </button>
          )}
          <div className="menu-divider" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={startEdit}>
            <Icon name="skip" />Skip files like this…
          </button>
        </Popover>
      )}
      {stage === 'edit' && (
        <form className="file-menu-form" onSubmit={(e) => void confirm(e)}>
          <input
            type="text" className="text-input" aria-label="Skip rule" value={draft} autoFocus
            onChange={(e) => { setDraft(e.target.value); setError(null); }}
          />
          <span className="file-menu-actions">
            <button type="submit" className="button primary" disabled={saving}>Confirm</button>
            <button type="button" className="button" onClick={() => setStage('closed')}>Cancel</button>
          </span>
          {error && <p role="alert" className="file-menu-error">{error}</p>}
        </form>
      )}
    </div>
  );
}
