import { readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { ListDirsResult } from '../../shared/types';

const MAX_DIRS = 50;

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

const isUnder = (p: string, root: string): boolean => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`);

/** Same `~` handling as config.expandHome, against an injectable home. */
function expand(prefix: string, home: string): string {
  if (prefix === '~') return home;
  if (prefix.startsWith('~/')) return join(home, prefix.slice(2)) + (prefix === '~/' ? '/' : ''); // join drops the slash of a bare `~/`
  return prefix;
}

/**
 * Folder-path autocomplete: directory names only (never files or contents), and only where the parent's
 * realpath is at or under realpath(home). A symlinked entry counts only if it resolves to a directory at or
 * under home. Dot-folders stay hidden unless the typed partial starts with `.`. Never throws.
 */
export function listDirs(prefix: string, home: string): ListDirsResult {
  const empty: ListDirsResult = { dirs: [], home };
  try {
    if (prefix.includes('\0')) return empty;
    const expanded = expand(prefix, home);
    if (!isAbsolute(expanded)) return empty;
    const slash = expanded.lastIndexOf('/');
    const parent = expanded.slice(0, slash + 1);
    const partial = expanded.slice(slash + 1);
    const realHome = tryRealpath(home);
    const realParent = tryRealpath(parent);
    if (!realHome || !realParent || !isUnder(realParent, realHome)) return empty;

    const needle = partial.toLowerCase();
    const showDot = partial.startsWith('.');
    const candidates = readdirSync(parent, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink())
        && e.name.toLowerCase().startsWith(needle) && (showDot || !e.name.startsWith('.')))
      .sort((a, b) => {
        const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
        return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });

    const dirs: string[] = [];
    for (const e of candidates) {
      if (dirs.length >= MAX_DIRS) break;
      const full = parent + e.name;
      if (e.isSymbolicLink()) {
        const real = tryRealpath(full);
        if (!real || !isUnder(real, realHome)) continue;
        try {
          if (!statSync(real).isDirectory()) continue;
        } catch {
          continue;
        }
      }
      dirs.push(full);
    }
    return { dirs, home };
  } catch {
    return empty;
  }
}
