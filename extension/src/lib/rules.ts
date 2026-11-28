import ignore, { type Ignore } from 'ignore';
import type { FileChange } from '../../../shared/types';

export const DEFAULT_GLOBAL_RULES: string[] = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'Pipfile.lock',
  'Cargo.lock',
  'dist/',
  'build/',
  '*.map',
  '*.min.js',
  '*.min.css',
];

export interface EffectiveRule {
  pattern: string;
  level: 'global' | 'repo';
}

const matcherCache = new Map<string, Ignore>();

/** Returns a compiled matcher for a valid pattern, or null if the pattern is invalid. */
function matcherFor(raw: string): Ignore | null {
  // Validation trims, so matching must compile the very same string.
  const pattern = raw.trim();
  const cached = matcherCache.get(pattern);
  if (cached) return cached;
  if (!isValidPattern(pattern)) return null;
  try {
    const matcher = ignore().add(pattern);
    matcherCache.set(pattern, matcher);
    return matcher;
  } catch {
    return null;
  }
}

/**
 * Negation (leading `!`), comments (leading `#`, inert in gitignore), empty and whitespace-only
 * patterns are unsupported in v1.
 */
export function isValidPattern(p: string): boolean {
  const trimmed = p.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith('!') || trimmed.startsWith('#')) return false;
  try {
    ignore().add(trimmed).ignores('probe');
    return true;
  } catch {
    return false;
  }
}

/** Repo rules come first so that a repo rule is reported when both levels match. */
export function effectiveRules(
  globalRules: string[] | null,
  repoRules: string[] | undefined,
): EffectiveRule[] {
  const globals = globalRules ?? DEFAULT_GLOBAL_RULES;
  const repo = (repoRules ?? []).map((pattern) => ({ pattern: pattern.trim(), level: 'repo' as const }));
  const global = globals.map((pattern) => ({ pattern: pattern.trim(), level: 'global' as const }));
  return [...repo, ...global].filter((rule) => rule.pattern.length > 0);
}

function pathMatches(pattern: string, path: string): boolean {
  const matcher = matcherFor(pattern);
  if (!matcher) return false;
  try {
    return matcher.ignores(path);
  } catch {
    return false;
  }
}

function fileMatches(pattern: string, file: Pick<FileChange, 'path' | 'oldPath'>): boolean {
  if (pathMatches(pattern, file.path)) return true;
  return file.oldPath !== null && pathMatches(pattern, file.oldPath);
}

/** First matching rule wins; tested against `path`, then `oldPath`. */
export function matchSkip(
  file: Pick<FileChange, 'path' | 'oldPath'>,
  rules: EffectiveRule[],
): EffectiveRule | null {
  for (const rule of rules) {
    if (fileMatches(rule.pattern, file)) return { pattern: rule.pattern, level: rule.level };
  }
  return null;
}

export function countMatches(pattern: string, files: FileChange[]): number {
  return files.reduce((count, file) => (fileMatches(pattern, file) ? count + 1 : count), 0);
}
