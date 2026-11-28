import { useState } from 'react';
import { INVALID_PATTERN_MESSAGE } from '../lib/ruleStore';
import { isValidPattern } from '../lib/rules';
import { Icon } from '../ui/Icon';
import { errorMessage } from './errorMessage';

interface Props {
  rules: string[];
  /** Files matched by a pattern in the open comparison; null hides the counts. */
  countFor: ((pattern: string) => number) | null;
  /** Persists the new list; rejects when it could not be saved. */
  onChange(next: string[]): Promise<void>;
  emptyText: string;
}

const plural = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

/** Editable list of skip patterns: add, edit in place, delete. */
export function RuleList({ rules, countFor, onChange, emptyText }: Props) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Validates `pattern` against the other rules, then saves; true when saved. */
  const save = async (next: string[], pattern: string | null, others: string[]): Promise<boolean> => {
    setError(null);
    if (pattern !== null) {
      if (!isValidPattern(pattern)) { setError(INVALID_PATTERN_MESSAGE); return false; }
      if (others.some((r) => r.trim() === pattern)) { setError('That pattern is already in the list'); return false; }
    }
    setSaving(true);
    try {
      await onChange(next);
      return true;
    } catch (e) {
      setError(`Couldn't save: ${errorMessage(e)}`);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = draft.trim();
    if (await save([...rules, pattern], pattern, rules)) setDraft('');
  };

  const saveEdit = async (e: React.FormEvent, index: number) => {
    e.preventDefault();
    const pattern = editDraft.trim();
    const others = rules.filter((_, i) => i !== index);
    if (await save(rules.map((r, i) => (i === index ? pattern : r)), pattern, others)) setEditing(null);
  };

  const remove = (index: number) => save(rules.filter((_, i) => i !== index), null, []);

  const startEdit = (index: number) => {
    setError(null);
    setEditing(index);
    setEditDraft(rules[index]);
  };

  return (
    <div>
      {rules.length === 0 && <p className="muted">{emptyText}</p>}
      <ul className="options-list">
        {rules.map((rule, i) => (
          <li key={`${i}:${rule}`} className="options-row">
            {editing === i ? (
              <form className="options-form options-grow" onSubmit={(e) => void saveEdit(e, i)}>
                <input
                  type="text" className="text-input options-grow" aria-label="Pattern" value={editDraft} autoFocus
                  onChange={(e) => { setEditDraft(e.target.value); setError(null); }}
                  onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }}
                />
                <button type="submit" className="button primary" disabled={saving}>Save</button>
                <button type="button" className="button" onClick={() => setEditing(null)}>Cancel</button>
              </form>
            ) : (
              <>
                <code className="options-grow">{rule}</code>
                {countFor && <span className="muted rule-count">{plural(countFor(rule))}</span>}
                <button type="button" className="button" aria-label={`Edit ${rule}`} onClick={() => startEdit(i)}><Icon name="pencil" />Edit</button>
                <button
                  type="button" className="button button-danger" aria-label={`Delete ${rule}`} disabled={saving}
                  onClick={() => void remove(i)}
                ><Icon name="trash" />Delete</button>
              </>
            )}
          </li>
        ))}
      </ul>
      <form className="options-form" onSubmit={(e) => void add(e)}>
        <input
          type="text" className="text-input options-grow" aria-label="New pattern" placeholder="e.g. migrations/**"
          value={draft} onChange={(e) => { setDraft(e.target.value); setError(null); }}
        />
        <button type="submit" className="button primary" disabled={saving}><Icon name="plus" />Add rule</button>
      </form>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
    </div>
  );
}
