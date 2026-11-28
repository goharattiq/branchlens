import type { FileChange } from '../../../shared/types';

/** The comparison open in the review tab, shared with the Options page for live rule match counts. */
export interface CurrentFiles {
  repoId: string;
  files: FileChange[];
}

const KEY = 'currentFiles';

/** Best effort: Options just hides its match counts when this is missing, so failures are not surfaced. */
export async function publishCurrentFiles(repoId: string, files: FileChange[]): Promise<void> {
  try {
    await chrome.storage.session?.set({ [KEY]: { repoId, files } satisfies CurrentFiles });
  } catch {
    // Session storage unavailable or over quota.
  }
}

export async function readCurrentFiles(): Promise<CurrentFiles | null> {
  try {
    const res = await chrome.storage.session?.get(KEY);
    return (res?.[KEY] as CurrentFiles | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Calls back with the new value (null when cleared) on every session-area change of `currentFiles`. */
export function onCurrentFiles(cb: (v: CurrentFiles | null) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'session' || !(KEY in changes)) return;
    cb((changes[KEY].newValue as CurrentFiles | undefined) ?? null);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
