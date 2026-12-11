import { useState } from 'react';
import type { Repo } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { storage } from '../lib/storage';
import { Blankslate } from '../ui/Blankslate';
import { CopyButton } from '../ui/CopyButton';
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

/** One paste into Terminal: download the prebuilt helper and register it with Chrome (install/get.sh). */
export const INSTALL_COMMAND =
  'curl -fsSL https://raw.githubusercontent.com/goharattiq/branchlens/main/install/get.sh | bash';

/** First run: the extension is installed but the native helper is not. `onRetry` looks for it again. */
export function SetupScreen({ onRetry }: { onRetry(): void }) {
  return (
    <Blankslate
      illustration="unplugged" title="One more step: install the git helper" headingLevel={1} spacious
      action={<button type="button" className="button" onClick={onRetry}><Icon name="sync" />Check again</button>}
    >
      <p>
        BranchLens reads your repositories through a small helper program that runs git on your Mac.
        Every new install needs it once.
      </p>
      <ol className="steps">
        <li>Open <strong>Terminal</strong> (macOS, with Node.js 18+ and git installed)</li>
        <li>
          Paste this command and press Return:
          <div className="install-command">
            <code>{INSTALL_COMMAND}</code>
            <CopyButton text={INSTALL_COMMAND} label="Copy install command" className="button primary">
              <Icon name="copy" />Copy
            </CopyButton>
          </div>
        </li>
        <li>Come back to this tab. BranchLens connects by itself once the helper is installed.</li>
      </ol>
      <p className="install-help">
        Want to see what it does first? Read{' '}
        <a href="https://github.com/goharattiq/branchlens/blob/main/install/get.sh" target="_blank" rel="noreferrer">
          the install script
        </a>{' '}
        or{' '}
        <a href="https://github.com/goharattiq/branchlens#-install" target="_blank" rel="noreferrer">
          build the helper from source
        </a>.
      </p>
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
