import { readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { ListDirsResult } from '../../shared/types';

const MAX_DIRS = 50;

function tryRealpath(p: string): string | null {
  try {
    // native: the C realpath(3) follows symlinks before applying `..`; the JS version resolves `..` textually first.
    return realpathSync.native(p);
  } catch {
    return null;
  }
}

const isUnder = (p: string, root: string): boolean => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`);

/**
 * Same `~` handling as config.expandHome, against an injectable home. Plain concatenation, no normalising:
 * path.join's removal of `..` is textual and is not a security boundary (the caller rejects dot segments).
 */
function expand(prefix: string, home: string): string {
  if (prefix === '~') return home;
  if (prefix.startsWith('~/')) return `${home.replace(/\/+$/, '')}/${prefix.slice(2)}`;
  return prefix;
}

/** True when any directory segment (all but the last, which is the partial name) is `.` or `..`. */
const hasDotSegment = (p: string): boolean => p.split('/').slice(0, -1).some((s) => s === '.' || s === '..');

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
    if (!isAbsolute(expanded) || hasDotSegment(expanded)) return empty;
    const slash = expanded.lastIndexOf('/');
    const parent = expanded.slice(0, slash + 1);
    const partial = expanded.slice(slash + 1);
    const realHome = tryRealpath(home);
    // A home of `/` would make every folder "inside home".
    if (!realHome || realHome === '/') return empty;
    // Resolve only a parent that is already spelled under home: a path outside it (say an automount like
    // /net/<host>/) must never reach the filesystem, not even to be rejected afterwards.
    const spelled = parent.replace(/\/+$/, '');
    if (!isUnder(spelled, home.replace(/\/+$/, '')) && !isUnder(spelled, realHome)) return empty;
    const realParent = tryRealpath(parent);
    if (!realParent || !isUnder(realParent, realHome)) return empty;

    const needle = partial.toLowerCase();
    const showDot = partial.startsWith('.');
    const candidates = readdirSync(realParent, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink())
        && e.name.toLowerCase().startsWith(needle) && (showDot || !e.name.startsWith('.')))
      .sort((a, b) => {
        const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
        return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });

    const dirs: string[] = [];
    for (const e of candidates) {
      if (dirs.length >= MAX_DIRS) break;
      const full = parent + e.name; // typed spelling, for display only
      if (e.isSymbolicLink()) {
        const real = tryRealpath(join(realParent, e.name)); // the directory that was read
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
