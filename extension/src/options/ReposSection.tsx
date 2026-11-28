import { useState } from 'react';
import type { Repo } from '../../../shared/types';
import { storage } from '../lib/storage';
import { Icon } from '../ui/Icon';
import { errorMessage } from './errorMessage';
import { useStored } from './useStored';

export function ReposSection({ repos, scanning }: { repos: Repo[]; scanning: boolean }) {
  const hidden = useStored('hiddenRepos');
  const [error, setError] = useState<string | null>(null);

  const setShown = async (id: string, shown: boolean) => {
    setError(null);
    try {
      // Read-modify-write so a stale copy never clobbers a change made in another tab.
      const current = await storage.get('hiddenRepos');
      const next = shown ? current.filter((h) => h !== id) : [...new Set([...current, id])];
      await storage.set('hiddenRepos', next);
      hidden.setValue(next);
    } catch (e) {
      setError(`Couldn't save: ${errorMessage(e)}`);
    }
  };

  const hiddenIds = hidden.value ?? [];
  return (
    <section className="options-section">
      <div className="options-section-header">
        <h2><Icon name="repo" />Repos</h2>
        <p className="muted">Untick a repo to hide it from the review page.</p>
      </div>
      <div className="options-section-body">
      {repos.length === 0 && (
        <p className="muted">{scanning ? 'Scanning for repositories…' : 'No git repositories found.'}</p>
      )}
      <ul className="options-list">
        {repos.map((repo) => (
          <li key={repo.id}>
            <label className="options-row options-check">
              <input
                type="checkbox" checked={!hiddenIds.includes(repo.id)} disabled={hidden.value === undefined}
                onChange={(e) => void setShown(repo.id, e.target.checked)}
              />
              <span className="options-repo-name">{repo.displayName}</span>
              <span className="muted options-path">{repo.path}</span>
            </label>
          </li>
        ))}
      </ul>
      {(error ?? hidden.error) && <p role="alert" className="notice notice-error">{error ?? hidden.error}</p>}
      </div>
    </section>
  );
}
