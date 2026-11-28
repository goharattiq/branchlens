import { useState } from 'react';
import type { Repo } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { storage } from '../lib/storage';

export function ConnectingScreen() {
  return <div className="screen"><p>Connecting to the git helper…</p></div>;
}

export function SetupScreen() {
  return (
    <div className="screen">
      <h1>Install the git helper</h1>
      <p>Local Branch Review needs a small helper program that runs git on your machine. It isn't installed yet.</p>
      <ol>
        <li>In this project folder run <code>./install/install.sh</code></li>
        <li>Reload this page</li>
      </ol>
    </div>
  );
}

export function HostErrorScreen({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <div className="screen">
      <h1>Can't reach the git helper</h1>
      <p>{message}</p>
      <button type="button" className="button" onClick={onRetry}>Retry</button>
    </div>
  );
}

/** First run: no project folders configured yet. */
export function AddRootScreen({ onAdded }: { onAdded(roots: string[]): void }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!path.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const roots = await hostClient.call<string[]>('addRoot', { path: path.trim() });
      const repos = await hostClient.call<Repo[]>('discoverRepos');
      await storage.set('repoCache', { repos, scannedAt: Date.now() });
      onAdded(roots);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      <h1>Add your projects folder</h1>
      <p>Every git repository inside it (up to four levels deep) will be found automatically.</p>
      <form onSubmit={submit} className="root-form">
        <input
          className="text-input" aria-label="Projects folder path" placeholder="~/projects"
          value={path} onChange={(e) => setPath(e.target.value)}
        />
        <button type="submit" className="button primary" disabled={busy || !path.trim()}>
          {busy ? 'Scanning…' : 'Add folder'}
        </button>
      </form>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
    </div>
  );
}
