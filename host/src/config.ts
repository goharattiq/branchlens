import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';

export interface HostConfig {
  roots: string[];
  gitPath: string;
}

const DEFAULTS: HostConfig = { roots: [], gitPath: 'git' };

/** Reads the config file. A missing file yields defaults; a corrupt file throws so we never overwrite it silently. */
export function loadConfig(file: string): HostConfig {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULTS, roots: [] };
    throw e;
  }
  const raw = JSON.parse(text) as Partial<HostConfig> | null;
  return {
    roots: Array.isArray(raw?.roots) ? raw.roots.filter((r): r is string => typeof r === 'string') : [],
    gitPath: typeof raw?.gitPath === 'string' && raw.gitPath ? raw.gitPath : DEFAULTS.gitPath,
  };
}

/** Atomic write: temp file in the same directory, then rename over the target. */
export function saveConfig(file: string, c: HostConfig): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + '\n');
  renameSync(tmp, file);
}

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * Canonical form of a configured root, or null if it cannot serve as one. Fails closed: empty or relative
 * entries are rejected (realpath('') and realpath('.') would silently mean the host's working directory).
 */
export function resolveRoot(root: string): string | null {
  const expanded = expandHome(root);
  return isAbsolute(expanded) ? tryRealpath(expanded) : null;
}

/** True when `p` (after resolving symlinks) is a root or lies beneath one. Nonexistent paths and roots never match. */
export function isInsideRoots(p: string, roots: string[]): boolean {
  const real = tryRealpath(p);
  if (real === null) return false;
  return roots.some((root) => {
    const r = resolveRoot(root);
    if (r === null) return false;
    const prefix = r.endsWith(sep) ? r : r + sep;
    return real === r || real.startsWith(prefix);
  });
}
