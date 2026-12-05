import { useEffect, useMemo, useState } from 'react';
import type { FileChange } from '../../../shared/types';
import { activeChecks, DEFAULT_PREFLIGHT, scanHunks, type Check, type Finding, type PreflightConfig } from '../lib/preflight';
import { storage } from '../lib/storage';
import { loadParsedDiff } from './DiffView';

/** Files scanned at a time; each is one request to the helper. */
const CONCURRENCY = 4;
/** Above this many changed lines a file is not scanned (its card offers to load it instead). */
const MAX_SCAN_LINES = 1500;
/** At most this many files are scanned; the summary says when the branch is bigger. */
export const MAX_SCAN_FILES = 400;

export type ScanResult =
  | { kind: 'pending' }
  | { kind: 'done'; findings: Finding[] }
  /** Not scanned: binary, deleted, skipped by a rule, too large, or past the file cap. */
  | { kind: 'skipped'; reason: string }
  | { kind: 'error'; message: string };

export interface Preflight {
  results: Map<string, ScanResult>;
  checks: Check[];
  scanned: number;
  total: number;
  done: boolean;
}

/** The stored pre-flight settings, kept in sync with the Settings page. */
export function usePreflightConfig(): PreflightConfig {
  const [cfg, setCfg] = useState<PreflightConfig>(DEFAULT_PREFLIGHT);
  useEffect(() => {
    let alive = true;
    storage.get('preflight').then((c) => { if (alive) setCfg(c); }, () => {});
    const off = storage.onChange('preflight', setCfg);
    return () => { alive = false; off(); };
  }, []);
  return cfg;
}

function skipReason(f: FileChange, skipped: boolean): string | null {
  if (f.additions === null) return 'binary file';
  if (f.status === 'D' || f.additions === 0) return 'no added lines';
  if (skipped) return 'skipped by a rule';
  if ((f.additions ?? 0) + (f.deletions ?? 0) > MAX_SCAN_LINES) return 'too large to scan';
  return null;
}

/**
 * Runs the pre-flight checks over every file of the comparison while `enabled`, a few files at a
 * time, reusing the diff cache the cards read from. Results arrive per file, so the summary fills in
 * as it goes; a new comparison, check set or whitespace setting starts over.
 */
export function usePreflight(opts: {
  enabled: boolean;
  files: FileChange[];
  repoId: string;
  from: string;
  to: string;
  source?: { kind: 'merge'; commit: string };
  /** Set when `files` include a worktree's uncommitted changes: those are scanned as combined diffs. */
  worktree?: { path: string; compare: string };
  ignoreWhitespace: boolean;
  isSkipped(f: FileChange): boolean;
}): Preflight {
  const { enabled, files, repoId, from, to, source, worktree, ignoreWhitespace, isSkipped } = opts;
  const cfg = usePreflightConfig();
  const checks = useMemo(() => activeChecks(cfg), [cfg]);
  const [results, setResults] = useState<Map<string, ScanResult>>(new Map());

  // Skip-rule state as a stable string, so the scan only restarts when it really changes.
  const skippedKey = files.filter(isSkipped).map((f) => f.path).join('\0');

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const initial = new Map<string, ScanResult>();
    const queue: FileChange[] = [];
    files.forEach((f, i) => {
      const reason = i >= MAX_SCAN_FILES ? 'past the scan limit' : skipReason(f, isSkipped(f));
      if (reason) initial.set(f.path, { kind: 'skipped', reason });
      else { initial.set(f.path, { kind: 'pending' }); queue.push(f); }
    });
    setResults(initial);

    const settle = (path: string, r: ScanResult) => {
      if (!live) return;
      setResults((cur) => new Map(cur).set(path, r));
    };
    const worker = async () => {
      for (let f = queue.shift(); f && live; f = queue.shift()) {
        try {
          const parsed = await loadParsedDiff({ repoId, file: f, from, to, source, worktree, ignoreWhitespace });
          if (parsed === 'tooLarge') settle(f.path, { kind: 'skipped', reason: 'too large to scan' });
          else if (parsed === 'combined') settle(f.path, { kind: 'skipped', reason: 'combined merge diff (needs git 2.36+)' });
          else settle(f.path, { kind: 'done', findings: scanHunks(f.path, parsed.hunks, checks) });
        } catch (e) {
          settle(f.path, { kind: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    for (let i = 0; i < CONCURRENCY; i++) void worker();
    return () => { live = false; };
    // isSkipped is represented by skippedKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, files, repoId, from, to, source?.commit, worktree?.path, worktree?.compare, ignoreWhitespace, checks, skippedKey]);

  const counts = useMemo(() => {
    let scanned = 0;
    let total = 0;
    for (const r of results.values()) {
      if (r.kind === 'skipped') continue;
      total++;
      if (r.kind !== 'pending') scanned++;
    }
    return { scanned, total };
  }, [results]);

  // Until the scan effect has queued every file, an empty map would read as "nothing left to scan".
  const started = results.size === files.length;
  return { results, checks, ...counts, done: started && counts.scanned === counts.total };
}
