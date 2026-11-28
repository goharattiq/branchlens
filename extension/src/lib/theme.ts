import { useEffect, useState } from 'react';
import { storage } from './storage';

export type Theme = 'system' | 'light' | 'dark';

/** Synchronous mirror of `prefs.theme`, so the page paints in the right theme before storage answers. */
const MIRROR_KEY = 'branchlens.theme';

const isTheme = (v: unknown): v is Theme => v === 'system' || v === 'light' || v === 'dark';

/** `system` removes the attribute, which lets the `prefers-color-scheme` rules in tokens.css decide. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(MIRROR_KEY, theme);
  } catch {
    // Without the mirror the next load only flashes the system theme first.
  }
}

function mirrored(): Theme {
  try {
    const v = localStorage.getItem(MIRROR_KEY);
    return isTheme(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

const hasStorage = () => typeof chrome !== 'undefined' && !!chrome.storage?.local;

/**
 * Call once at page start, before React renders: applies the mirrored theme at once, then follows
 * the stored preference (including changes made in another tab).
 */
export function initTheme(): void {
  applyTheme(mirrored());
  if (!hasStorage()) return;
  void storage.get('prefs').then((p) => applyTheme(p.theme ?? 'system'), () => {});
  storage.onChange('prefs', (p) => applyTheme(p.theme ?? 'system'));
}

/** The stored theme and a setter that applies it immediately and then persists it. */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(mirrored);

  useEffect(() => {
    if (!hasStorage()) return;
    let alive = true;
    void storage.get('prefs').then((p) => { if (alive) setTheme(p.theme ?? 'system'); }, () => {});
    const off = storage.onChange('prefs', (p) => setTheme(p.theme ?? 'system'));
    return () => { alive = false; off(); };
  }, []);

  const choose = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
    if (!hasStorage()) return;
    // Read-modify-write so the diff layout preference is never clobbered.
    void storage.get('prefs').then((p) => storage.set('prefs', { ...p, theme: next })).catch(() => {
      // The choice still applies for this page.
    });
  };

  return [theme, choose];
}
