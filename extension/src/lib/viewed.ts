import type { FileChange } from '../../../shared/types';
import { isFullSha } from './defaults';

export type ViewedState = 'unviewed' | 'viewed' | 'changedSinceViewed';

export function viewedKey(repoId: string, base: string, compare: string, path: string): string {
  return JSON.stringify([repoId, base, compare, path]);
}

export function viewedStateFor(
  store: Record<string, string>,
  key: string,
  currentBlob: string,
): ViewedState {
  if (!Object.prototype.hasOwnProperty.call(store, key)) return 'unviewed';
  return store[key] === currentBlob ? 'viewed' : 'changedSinceViewed';
}

export function markViewed(
  store: Record<string, string>,
  key: string,
  blob: string,
): Record<string, string> {
  return { ...store, [key]: blob };
}

export function unmarkViewed(store: Record<string, string>, key: string): Record<string, string> {
  const next = { ...store };
  delete next[key];
  return next;
}

export function progress(
  files: FileChange[],
  isSkipped: (f: FileChange) => boolean,
  stateOf: (f: FileChange) => ViewedState,
): { viewed: number; total: number } {
  let viewed = 0;
  let total = 0;
  for (const f of files) {
    if (isSkipped(f)) continue;
    total++;
    if (stateOf(f) === 'viewed') viewed++;
  }
  return { viewed, total };
}

function parseKey(key: string): [string, string, string, string] | null {
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      parsed.length === 4 &&
      parsed.every((v) => typeof v === 'string')
    ) {
      return parsed as [string, string, string, string];
    }
    return null;
  } catch {
    return null;
  }
}

export function pruneViewed(
  store: Record<string, string>,
  repoId: string,
  existingBranches: Set<string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, blob] of Object.entries(store)) {
    const parts = parseKey(key);
    if (!parts) {
      next[key] = blob;
      continue;
    }
    const [keyRepo, base, compare] = parts;
    if (keyRepo !== repoId) {
      next[key] = blob;
      continue;
    }
    const baseExists = existingBranches.has(base);
    const compareExists = compare === 'HEAD' || isFullSha(compare) || existingBranches.has(compare);
    if (baseExists && compareExists) next[key] = blob;
  }
  return next;
}
