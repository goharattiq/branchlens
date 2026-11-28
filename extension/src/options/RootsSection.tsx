import { useEffect, useState } from 'react';
import { hostClient } from '../lib/hostClient';
import { Icon } from '../ui/Icon';
import { errorMessage } from './errorMessage';

interface Props {
  scanning: boolean;
  scanError: string | null;
  /** Rediscover repos; reports its own failures through `scanError`. */
  onRescan(): Promise<void>;
}

export function RootsSection({ scanning, scanError, onRescan }: Props) {
  const [roots, setRoots] = useState<string[] | null>(null);
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    hostClient.call<string[]>('getRoots').then(
      (r) => { if (alive) setRoots(r); },
      (e) => { if (alive) { setRoots([]); setError(errorMessage(e)); } },
    );
    return () => { alive = false; };
  }, []);

  /** Runs a roots change, and only rescans when it succeeded. */
  const change = async (method: 'addRoot' | 'removeRoot', target: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setRoots(await hostClient.call<string[]>(method, { path: target }));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      return false;
    }
    await onRescan();
    setBusy(false);
    return true;
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = path.trim();
    if (!target) return;
    if (await change('addRoot', target)) setPath('');
  };

  const rescan = async () => {
    setBusy(true);
    setError(null);
    await onRescan();
    setBusy(false);
  };

  const message = error ?? scanError;
  return (
    <section className="options-section">
      <div className="options-section-header">
        <h2><Icon name="folder" />Project folders</h2>
        <p className="muted">Every git repo inside these folders is found automatically (up to 4 levels deep).</p>
      </div>
      <div className="options-section-body">
      {roots === null && <p className="muted">Loading…</p>}
      {roots?.length === 0 && <p className="muted">No folders yet. Add the folder that holds your projects.</p>}
      {roots && roots.length > 0 && (
        <ul className="options-list">
          {roots.map((root) => (
            <li key={root} className="options-row">
              <Icon name="folder" className="muted" />
              <code className="options-grow">{root}</code>
              <button
                type="button" className="button button-danger" aria-label={`Remove ${root}`} disabled={busy}
                onClick={() => void change('removeRoot', root)}
              >Remove</button>
            </li>
          ))}
        </ul>
      )}
      <form className="options-form" onSubmit={(e) => void add(e)}>
        <input
          type="text" className="text-input options-grow" aria-label="Folder path" placeholder="~/projects"
          value={path} onChange={(e) => setPath(e.target.value)}
        />
        <button type="submit" className="button primary" disabled={busy || !path.trim()}>Add</button>
        <button type="button" className="button" disabled={busy || scanning} onClick={() => void rescan()}>
          <Icon name="sync" className={scanning ? 'is-busy' : undefined} />{scanning ? 'Scanning…' : 'Rescan'}
        </button>
      </form>
      {message && <p role="alert" className="notice notice-error">{message}</p>}
      </div>
    </section>
  );
}
