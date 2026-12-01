import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PREFLIGHT } from '../lib/preflight';
import { storage, type Note, type StorageShape } from '../lib/storage';
import { Icon } from '../ui/Icon';
import { Section } from './controls';
import { errorMessage } from './errorMessage';

/** What an export file holds. Repo-specific state (Viewed ticks, caches) is deliberately left out. */
const EXPORTED = ['prefs', 'rulesGlobal', 'rulesRepo', 'hiddenRepos', 'preflight', 'notes'] as const;
type Exported = (typeof EXPORTED)[number];
export const EXPORT_FORMAT = 'branchlens-settings';

export interface SettingsFile {
  format: typeof EXPORT_FORMAT;
  version: 1;
  exportedAt: string;
  data: Partial<Pick<StorageShape, Exported>>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNote = (v: unknown): v is Note => isObject(v)
  && typeof v.id === 'string' && typeof v.path === 'string' && typeof v.text === 'string' && typeof v.quote === 'string'
  && (v.side === 'old' || v.side === 'new') && isFiniteNumber(v.line) && isFiniteNumber(v.createdAt);

/**
 * Checks an imported file key by key and keeps only well-formed values, so a hand-edited or foreign
 * file can never put something the pages don't expect into storage. Returns what will be written.
 */
export function readSettingsFile(text: string): Partial<Pick<StorageShape, Exported>> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('That file is not JSON.');
  }
  if (!isObject(json) || json.format !== EXPORT_FORMAT || !isObject(json.data)) {
    throw new Error('That is not a BranchLens settings file.');
  }
  const d = json.data;
  const out: Partial<Pick<StorageShape, Exported>> = {};
  // Prefs are normalised when read (lib/prefs resolvePrefs), so unknown values inside are harmless.
  if (isObject(d.prefs)) out.prefs = d.prefs as unknown as StorageShape['prefs'];
  if (d.rulesGlobal === null || isStringArray(d.rulesGlobal)) out.rulesGlobal = d.rulesGlobal as string[] | null;
  if (isObject(d.rulesRepo) && Object.values(d.rulesRepo).every(isStringArray)) out.rulesRepo = d.rulesRepo as Record<string, string[]>;
  if (isStringArray(d.hiddenRepos)) out.hiddenRepos = d.hiddenRepos;
  if (isObject(d.preflight) && isStringArray(d.preflight.disabled) && Array.isArray(d.preflight.custom)) {
    out.preflight = {
      disabled: d.preflight.disabled,
      custom: d.preflight.custom.filter((c: unknown) => isObject(c) && typeof c.id === 'string' && typeof c.pattern === 'string'
        && typeof c.label === 'string' && ['error', 'warning', 'info'].includes(c.severity as string)) as StorageShape['preflight']['custom'],
    };
  }
  if (isObject(d.notes) && Object.values(d.notes).every(Array.isArray)) {
    // Each note is checked too: the review page reads every field of every note.
    const notes: StorageShape['notes'] = {};
    for (const [key, list] of Object.entries(d.notes as Record<string, unknown[]>)) {
      notes[key] = list.filter(isNote);
    }
    out.notes = notes;
  }
  if (Object.keys(out).length === 0) throw new Error('The file has no settings BranchLens can use.');
  return out;
}

interface Stats { viewed: number; notes: number; comparisonsWithNotes: number; bytes: number | null }

async function readStats(): Promise<Stats> {
  const [viewed, notes] = await Promise.all([storage.get('viewed'), storage.get('notes')]);
  let bytes: number | null = null;
  try {
    bytes = await chrome.storage.local.getBytesInUse(null);
  } catch {
    bytes = null;
  }
  const lists = Object.values(notes);
  return {
    viewed: Object.keys(viewed).length,
    notes: lists.reduce((n, l) => n + l.length, 0),
    comparisonsWithNotes: lists.filter((l) => l.length > 0).length,
    bytes,
  };
}

const kb = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(1)} KB`);

type Pending = 'viewed' | 'notes' | 'reset' | null;

export function DataSection() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = () => void readStats().then(setStats, () => {});
  useEffect(() => {
    refresh();
    const offs = [storage.onChange('viewed', refresh), storage.onChange('notes', refresh)];
    return () => offs.forEach((off) => off());
  }, []);

  const run = async (what: string, fn: () => Promise<void>) => {
    setMessage(null);
    try {
      await fn();
      setMessage({ kind: 'ok', text: what });
      refresh();
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setPending(null);
    }
  };

  const exportSettings = () => void run('Settings exported.', async () => {
    const data: SettingsFile['data'] = {};
    for (const k of EXPORTED) (data as Record<string, unknown>)[k] = await storage.get(k);
    const file: SettingsFile = { format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), data };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `branchlens-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const importSettings = (file: File) => void run('Settings imported.', async () => {
    const data = readSettingsFile(await file.text());
    for (const [k, v] of Object.entries(data)) await storage.set(k as Exported, v as never);
  });

  const confirmText: Record<Exclude<Pending, null>, string> = {
    viewed: `Clear ${stats?.viewed ?? 0} Viewed ticks in every repo?`,
    notes: `Delete ${stats?.notes ?? 0} notes in every repo? This can't be undone.`,
    reset: 'Reset view, editor and pre-flight settings to their defaults? Folders, skip rules and notes stay.',
  };
  const doPending = () => {
    if (pending === 'viewed') void run('Viewed ticks cleared.', () => storage.set('viewed', {}));
    if (pending === 'notes') void run('Notes deleted.', () => storage.set('notes', {}));
    if (pending === 'reset') {
      void run('Settings reset.', async () => {
        const theme = (await storage.get('prefs')).theme;
        await storage.set('prefs', { diffMode: 'unified', ...(theme ? { theme } : {}) });
        await storage.set('preflight', DEFAULT_PREFLIGHT);
      });
    }
  };

  return (
    <Section
      id="data" icon="download" title="Data"
      description="Everything BranchLens remembers lives in this browser profile. Nothing is sent anywhere."
    >
      <dl className="stat-grid">
        <div><dt>Viewed ticks</dt><dd>{stats?.viewed ?? '–'}</dd></div>
        <div><dt>Notes</dt><dd>{stats?.notes ?? '–'}{stats && stats.comparisonsWithNotes > 0 ? <span className="muted"> in {stats.comparisonsWithNotes} {stats.comparisonsWithNotes === 1 ? 'branch' : 'branches'}</span> : null}</dd></div>
        <div><dt>Storage used</dt><dd>{stats?.bytes == null ? '–' : kb(stats.bytes)}</dd></div>
      </dl>

      <div className="data-actions">
        <div className="data-action">
          <div><strong>Export settings</strong><p className="muted">Preferences, skip rules, pre-flight checks, hidden repos and notes, as a JSON file.</p></div>
          <button type="button" className="button" onClick={exportSettings}><Icon name="download" />Export</button>
        </div>
        <div className="data-action">
          <div><strong>Import settings</strong><p className="muted">From a file exported here, e.g. on another Mac. Replaces what it contains.</p></div>
          <button type="button" className="button" onClick={() => fileInput.current?.click()}><Icon name="upload" />Import…</button>
          <input
            ref={fileInput} type="file" accept="application/json,.json" hidden aria-label="Settings file"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importSettings(f); }}
          />
        </div>
        <div className="data-action">
          <div><strong>Clear Viewed ticks</strong><p className="muted">Every file shows as unreviewed again.</p></div>
          <button type="button" className="button" disabled={!stats?.viewed} onClick={() => setPending('viewed')}>Clear</button>
        </div>
        <div className="data-action">
          <div><strong>Delete all notes</strong><p className="muted">Export first if you want to keep them.</p></div>
          <button type="button" className="button button-danger" disabled={!stats?.notes} onClick={() => setPending('notes')}>Delete</button>
        </div>
        <div className="data-action">
          <div><strong>Reset settings</strong><p className="muted">View, editor, GitHub and pre-flight settings back to defaults.</p></div>
          <button type="button" className="button button-danger" onClick={() => setPending('reset')}>Reset</button>
        </div>
      </div>

      {pending && (
        <div className="confirm-bar" role="alertdialog" aria-label="Confirm">
          <Icon name="alert" />
          <span className="options-grow">{confirmText[pending]}</span>
          <button type="button" className="button" onClick={() => setPending(null)}>Cancel</button>
          <button type="button" className="button button-danger-solid" autoFocus onClick={doPending}>
            {pending === 'viewed' ? 'Clear ticks' : pending === 'notes' ? 'Delete notes' : 'Reset'}
          </button>
        </div>
      )}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`notice ${message.kind === 'error' ? 'notice-error' : 'notice-success'}`}>
          {message.text}
        </p>
      )}
    </Section>
  );
}
