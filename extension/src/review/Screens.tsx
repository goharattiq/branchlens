import { useState } from 'react';
import type { Repo } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { storage } from '../lib/storage';
import { Blankslate } from '../ui/Blankslate';
import { FolderPathInput } from '../ui/FolderPathInput';
import { Icon } from '../ui/Icon';

export function ConnectingScreen() {
  return (
    <div className="screen blankslate blankslate-spacious" aria-busy="true">
      <span className="spinner" aria-hidden="true" />
      <p className="blankslate-body">Connecting to the git helper…</p>
    </div>
  );
}

export function SetupScreen() {
  return (
    <Blankslate illustration="unplugged" title="Install the git helper" headingLevel={1} spacious>
      <p>BranchLens needs a small helper program that runs git on your machine. It isn't installed yet.</p>
      <ol className="steps">
        <li>
          Get the code from{' '}
          <a href="https://github.com/goharattiq/branchlens#-ignition-sequence" target="_blank" rel="noreferrer">
            github.com/goharattiq/branchlens
          </a>{' '}
          (macOS, Node.js 18+ and git required)
        </li>
        <li>In that folder run <code>npm install</code>, then <code>./install/install.sh</code></li>
        <li>Reload this page</li>
      </ol>
    </Blankslate>
  );
}

export function HostErrorScreen({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <Blankslate
      illustration="broken" title="Can't reach the git helper" headingLevel={1} spacious
      action={<button type="button" className="button primary" onClick={onRetry}><Icon name="sync" />Retry</button>}
    >
      <p>{message}</p>
    </Blankslate>
  );
}

/** First run: no project folders configured yet. */
export function AddRootScreen({ onAdded }: { onAdded(roots: string[]): void }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (typed: string) => {
    const target = typed.trim();
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    try {
      const roots = await hostClient.call<string[]>('addRoot', { path: target });
      const repos = await hostClient.call<Repo[]>('discoverRepos');
      await storage.set('repoCache', { repos, scannedAt: Date.now() });
      onAdded(roots);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Blankslate illustration="folder" title="Add your projects folder" headingLevel={1} spacious>
      <p>Every git repository inside it (up to four levels deep) will be found automatically.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(path); }} className="root-form">
        <FolderPathInput
          value={path} onChange={setPath} onSubmit={(v) => void submit(v)}
          ariaLabel="Projects folder path" placeholder="~/projects"
        />
        <button type="submit" className="button primary" disabled={busy || !path.trim()}>
          {busy ? 'Scanning…' : 'Add folder'}
        </button>
      </form>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
    </Blankslate>
  );
}
