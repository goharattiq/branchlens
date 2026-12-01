import { useCallback, useEffect, useRef, useState } from 'react';
import { isDiffMode } from './diffMode';
import { isTreeGroup, isTreeSort } from './treeView';
import { storage, type Editor, type Prefs } from './storage';

/** Preferences with every default filled in. */
export interface ResolvedPrefs extends Required<Omit<Prefs, 'theme'>> {
  theme?: Prefs['theme'];
}

export const DEFAULT_PREFS: ResolvedPrefs = {
  diffMode: 'unified',
  ignoreWhitespace: false,
  wrap: true,
  showTree: true,
  hideViewed: false,
  treeGroup: 'tree',
  treeSort: 'path',
  editor: 'vscode',
  editorTemplate: '',
  codeSize: 12,
  githubButton: true,
};

export const CODE_SIZES = [11, 12, 13, 14] as const;

const EDITOR_IDS: ReadonlyArray<Editor> = ['vscode', 'cursor', 'windsurf', 'zed', 'custom', 'none'];
const isEditor = (v: unknown): v is Editor => EDITOR_IDS.includes(v as Editor);
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Fills defaults and drops values this version doesn't understand (written by a newer one, say). */
export function resolvePrefs(p: Partial<Prefs> | null | undefined): ResolvedPrefs {
  const src = p ?? {};
  return {
    ...(src.theme ? { theme: src.theme } : {}),
    diffMode: isDiffMode(src.diffMode) ? src.diffMode : DEFAULT_PREFS.diffMode,
    ignoreWhitespace: bool(src.ignoreWhitespace, DEFAULT_PREFS.ignoreWhitespace),
    wrap: bool(src.wrap, DEFAULT_PREFS.wrap),
    showTree: bool(src.showTree, DEFAULT_PREFS.showTree),
    hideViewed: bool(src.hideViewed, DEFAULT_PREFS.hideViewed),
    treeGroup: isTreeGroup(src.treeGroup) ? src.treeGroup : DEFAULT_PREFS.treeGroup,
    treeSort: isTreeSort(src.treeSort) ? src.treeSort : DEFAULT_PREFS.treeSort,
    editor: isEditor(src.editor) ? src.editor : DEFAULT_PREFS.editor,
    editorTemplate: typeof src.editorTemplate === 'string' ? src.editorTemplate : DEFAULT_PREFS.editorTemplate,
    codeSize: (CODE_SIZES as readonly number[]).includes(src.codeSize as number) ? src.codeSize! : DEFAULT_PREFS.codeSize,
    githubButton: bool(src.githubButton, DEFAULT_PREFS.githubButton),
  };
}

/**
 * The stored preferences, kept in sync with other tabs, and a setter that applies a change at once
 * and then persists it with a read-modify-write (so it never clobbers a field another page changed).
 * A failed write only loses persistence; the choice still applies on this page.
 */
export function usePrefs(): { prefs: ResolvedPrefs; ready: boolean; update(patch: Partial<Prefs>): void } {
  const [prefs, setPrefs] = useState<ResolvedPrefs>(DEFAULT_PREFS);
  const [ready, setReady] = useState(false);
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    storage.get('prefs').then(
      (p) => { if (alive) { setPrefs(resolvePrefs(p)); setReady(true); } },
      () => { if (alive) setReady(true); },
    );
    const off = storage.onChange('prefs', (p) => setPrefs(resolvePrefs(p)));
    return () => { alive = false; off(); };
  }, []);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((cur) => resolvePrefs({ ...cur, ...patch }));
    writes.current = writes.current.then(async () => {
      try {
        await storage.set('prefs', { ...(await storage.get('prefs')), ...patch });
      } catch {
        // The choice still applies for this page.
      }
    });
  }, []);

  return { prefs, ready, update };
}
