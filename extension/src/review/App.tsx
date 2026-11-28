import { useCallback, useEffect, useState } from 'react';
import { hostClient, type HostStatus } from '../lib/hostClient';
import { AddRootScreen, ConnectingScreen, HostErrorScreen, SetupScreen } from './Screens';
import { ReviewShell } from './ReviewShell';

export function App() {
  const [status, setStatus] = useState<HostStatus | null>(() => hostClient.getStatus());
  const [roots, setRoots] = useState<string[] | null>(null);
  const [rootsError, setRootsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Subscribe first so a failing first call is seen as "notInstalled", not just an error.
  useEffect(() => hostClient.onStatus(setStatus), []);

  useEffect(() => {
    let alive = true;
    setRootsError(null);
    hostClient.call<string[]>('getRoots').then(
      (r) => { if (alive) setRoots(r); },
      (e) => { if (alive) setRootsError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { alive = false; };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (status === 'notInstalled') return <SetupScreen />;
  if (rootsError) return <HostErrorScreen message={rootsError} onRetry={retry} />;
  if (!roots) return <ConnectingScreen />;
  if (roots.length === 0) return <AddRootScreen onAdded={setRoots} />;
  return <ReviewShell />;
}
