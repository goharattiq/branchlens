import type { Repo } from '../../../shared/types';
import type { DiffMode } from './diffMode';
import type { PreflightConfig } from './preflight';
import type { TreeGroup, TreeSort } from './treeView';

export interface StorageShape {
  repoCache: { repos: Repo[]; scannedAt: number } | null;
  hiddenRepos: string[];
  repoState: Record<string, { base?: string; compare?: string; recentBranches: string[]; lastOpened: number }>;
  rulesGlobal: string[] | null; // null = never set → seed defaults
  rulesRepo: Record<string, string[]>;
  viewed: Record<string, string>; // key from viewedKey() → blob SHA
  /** `theme` is absent until the user picks one; absent means follow the system. */
  prefs: Prefs;
  /** Private line notes per comparison, keyed by notesKey() (lib/notes). */
  notes: Record<string, Note[]>;
  /** Pre-flight checks switched off, and the user's own checks. */
  preflight: PreflightConfig;
  /** "Include uncommitted changes" per comparison, keyed `JSON.stringify([repoId, compare])`. */
  includeUncommitted: Record<string, boolean>;
}

/** Editors BranchLens can open a file in, through their URL handlers; `custom` uses `editorTemplate`. */
export type Editor = 'vscode' | 'cursor' | 'windsurf' | 'zed' | 'custom' | 'none';

/** Every field but `diffMode` is optional: a preference written by an older version lacks them. */
export interface Prefs {
  diffMode: DiffMode;
  theme?: 'system' | 'light' | 'dark';
  /** `git diff -w`: hide changes that only touch whitespace. */
  ignoreWhitespace?: boolean;
  /** Soft-wrap long lines in diffs (default on). */
  wrap?: boolean;
  /** File tree beside the diffs (default on). */
  showTree?: boolean;
  /** Leave viewed files out of the tree and the card list. */
  hideViewed?: boolean;
  /** How the sidebar arranges the changed files (default the nested folder tree). */
  treeGroup?: TreeGroup;
  /** The order files are listed in within their group (default by path). */
  treeSort?: TreeSort;
  /** Editor for "Open in editor" (default VS Code). */
  editor?: Editor;
  /** URL with `{path}` and `{line}`, used when `editor` is `custom`. */
  editorTemplate?: string;
  /** Diff text size in px (default 12). */
  codeSize?: number;
  /** The "Review locally" button on github.com compare and pull request pages (default on). */
  githubButton?: boolean;
}

/** One private note on a line of the compare (`new`) or base (`old`) side. */
export interface Note {
  id: string;
  path: string;
  side: 'old' | 'new';
  line: number;
  text: string;
  /** The line as it read when the note was written, quoted in the Markdown export. */
  quote: string;
  createdAt: number;
}

const defaults: { [K in keyof StorageShape]: () => StorageShape[K] } = {
  repoCache: () => null,
  hiddenRepos: () => [],
  repoState: () => ({}),
  rulesGlobal: () => null,
  rulesRepo: () => ({}),
  viewed: () => ({}),
  prefs: () => ({ diffMode: 'unified' }),
  notes: () => ({}),
  preflight: () => ({ disabled: [], custom: [] }),
  includeUncommitted: () => ({}),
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
