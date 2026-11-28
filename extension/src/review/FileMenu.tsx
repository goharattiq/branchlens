import { useEffect, useRef, useState } from 'react';
import { INVALID_PATTERN_MESSAGE, addRepoRule } from '../lib/ruleStore';
import { isValidPattern } from '../lib/rules';
import { Icon } from '../ui/Icon';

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

/** A `⋯` button on a tree row; its one action, "Skip files like this…", appends a repo skip rule. */
export function FileMenu({ repoId, path }: { repoId: string; path: string }) {
  const [stage, setStage] = useState<Stage>('closed');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (stage === 'closed') return;
    const onPointerDown = (e: MouseEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setStage('closed');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStage('closed');
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [stage]);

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
    <div className="file-menu" ref={root}>
      <button
        type="button" className="file-menu-button" aria-label={`Actions for ${path}`}
        aria-haspopup="menu" aria-expanded={stage === 'menu'}
        onClick={() => setStage((s) => (s === 'closed' ? 'menu' : 'closed'))}
      >
        <Icon name="kebab" />
      </button>
      {stage === 'menu' && (
        <div role="menu" className="file-menu-popup">
          <button type="button" role="menuitem" className="file-menu-item" onClick={startEdit}>
            <Icon name="skip" />Skip files like this…
          </button>
        </div>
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
