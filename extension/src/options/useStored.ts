import { useCallback, useEffect, useRef, useState } from 'react';
import { storage, type StorageShape } from '../lib/storage';
import { errorMessage } from './errorMessage';

export interface Stored<T> {
  /** undefined until the first read finishes. */
  value: T | undefined;
  /** Apply a value that was just written, without waiting for the change event. */
  setValue(v: T): void;
  error: string | null;
}

/** One `chrome.storage.local` key, kept in sync with changes made in other tabs. */
export function useStored<K extends keyof StorageShape>(key: K): Stored<StorageShape[K]> {
  const [value, setValue] = useState<StorageShape[K] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const changed = useRef(false);

  useEffect(() => {
    let alive = true;
    changed.current = false;
    storage.get(key).then(
      (v) => { if (alive && !changed.current) setValue(v); },
      (e) => { if (alive) setError(`Couldn't read settings: ${errorMessage(e)}`); },
    );
    const off = storage.onChange(key, (v) => { changed.current = true; setValue(v); });
    return () => { alive = false; off(); };
  }, [key]);

  const apply = useCallback((v: StorageShape[K]) => { changed.current = true; setValue(v); }, []);
  return { value, setValue: apply, error };
}
