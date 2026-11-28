import { useCallback, useEffect, useState } from 'react';
import type { Repo } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { storage } from '../lib/storage';
import { errorMessage } from './errorMessage';

export interface RepoScan {
  repos: Repo[];
  scanning: boolean;
  scanError: string | null;
  rescan(): Promise<void>;
}

/** Cached repos first (so the page is useful at once), then a fresh scan. */
export function useRepos(): RepoScan {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [scanning, setScanning] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);

  const rescan = useCallback(async () => {
    setScanning(true);
    try {
      const found = await hostClient.call<Repo[]>('discoverRepos');
      setRepos(found);
      setScanError(null);
      // Keep the review page's startup cache fresh; losing this write only costs a slower first paint.
      await storage.set('repoCache', { repos: found, scannedAt: Date.now() }).catch(() => {});
    } catch (e) {
      setScanError(`Couldn't scan for repos: ${errorMessage(e)}`);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const cache = await storage.get('repoCache').catch(() => null);
      // Never replace repos from a scan that finished while the cache was loading.
      if (alive && cache) setRepos((cur) => (cur.length > 0 ? cur : cache.repos));
      if (alive) await rescan();
    })();
    return () => { alive = false; };
  }, [rescan]);

  return { repos, scanning, scanError, rescan };
}
