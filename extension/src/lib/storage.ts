import type { Repo } from '../../../shared/types';

export interface StorageShape {
  repoCache: { repos: Repo[]; scannedAt: number } | null;
  hiddenRepos: string[];
  repoState: Record<string, { base?: string; compare?: string; recentBranches: string[]; lastOpened: number }>;
  rulesGlobal: string[] | null; // null = never set → seed defaults
  rulesRepo: Record<string, string[]>;
  viewed: Record<string, string>; // key from viewedKey() → blob SHA
  /** `theme` is absent until the user picks one; absent means follow the system. */
  prefs: { diffMode: 'split' | 'unified'; theme?: 'system' | 'light' | 'dark' };
}

const defaults: { [K in keyof StorageShape]: () => StorageShape[K] } = {
  repoCache: () => null,
  hiddenRepos: () => [],
  repoState: () => ({}),
  rulesGlobal: () => null,
  rulesRepo: () => ({}),
  viewed: () => ({}),
  prefs: () => ({ diffMode: 'unified' }),
};

async function get<K extends keyof StorageShape>(k: K): Promise<StorageShape[K]> {
  const res = await chrome.storage.local.get(k);
  return k in res ? (res[k] as StorageShape[K]) : defaults[k]();
}

async function set<K extends keyof StorageShape>(k: K, v: StorageShape[K]): Promise<void> {
  await chrome.storage.local.set({ [k]: v });
}

function onChange<K extends keyof StorageShape>(k: K, cb: (v: StorageShape[K]) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !(k in changes)) return;
    const nv = changes[k].newValue;
    cb(nv === undefined ? defaults[k]() : (nv as StorageShape[K]));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export const storage = { get, set, onChange };
