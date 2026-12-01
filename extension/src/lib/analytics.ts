/**
 * What a comparison adds up to, worked out from the data the review page already has: the commits
 * and the file list of `compareSummary`. Nothing here calls the helper or the network, so the
 * Analytics tab costs nothing beyond what the Files tab already loaded.
 *
 * The numbers answer one question — "is this branch ready to go up as a pull request?" — rather than
 * measuring anyone's output. Review effort grows with the size of a change, and the usual advice is
 * to keep a change small: Google's guidance calls ~100 lines reasonable and 1,000 too large, and the
 * widely repeated 200–400 line ceiling comes from Cisco's peer-review study. Both are rules of
 * thumb, so the bands below are advice, not a verdict. See docs/feature-research.md.
 */
import type { Commit, CompareSummary, FileChange, FileStatus } from '../../../shared/types';
import { matchSkip, type EffectiveRule } from './rules';
import { dayKey } from './time';

/** How much of a change a reviewer is being asked to read. */
export type SizeBand = 'xs' | 's' | 'm' | 'l' | 'xl';

export interface SizeVerdict {
  band: SizeBand;
  label: string;
  /** One line of advice for this band. */
  advice: string;
}

/** Changed lines (added + deleted) at or below which each band applies. */
const BANDS: ReadonlyArray<{ upTo: number; band: SizeBand; label: string; advice: string }> = [
  { upTo: 50, band: 'xs', label: 'Tiny', advice: 'Quick to review — go ahead.' },
  { upTo: 200, band: 's', label: 'Small', advice: 'A comfortable size for one pass of review.' },
  { upTo: 500, band: 'm', label: 'Medium', advice: 'Still reviewable in one sitting; a clear description helps.' },
  { upTo: 1000, band: 'l', label: 'Large', advice: 'Past the point where reviewers catch much — consider splitting it.' },
  { upTo: Infinity, band: 'xl', label: 'Very large', advice: 'Hard to review in one go. Split it, or point reviewers at the commits.' },
];

export function sizeVerdict(churn: number): SizeVerdict {
  const { band, label, advice } = BANDS.find((b) => churn <= b.upTo)!;
  return { band, label, advice };
}

/**
 * A rough reading time for the diff, at 400 changed lines an hour — the inspection rate careful
 * review is usually quoted at. It is an order of magnitude, not a promise.
 */
export const LINES_PER_HOUR = 400;
export const reviewMinutes = (churn: number) => (churn === 0 ? 0 : Math.max(1, Math.round((churn / LINES_PER_HOUR) * 60)));

/** What kind of file changed. Tests win over everything, so a `.ts` test counts as a test. */
export type FileCategory = 'tests' | 'code' | 'docs' | 'config' | 'assets' | 'other';

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  code: 'Code', tests: 'Tests', docs: 'Docs', config: 'Config', assets: 'Assets', other: 'Other',
};

const CODE_EXT = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cc',
  'cpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'html', 'css', 'scss', 'vue', 'svelte', 'dart', 'lua',
  'ex', 'exs', 'm', 'mm', 'scala', 'clj', 'erl', 'hs', 'pl', 'r',
]);
const DOC_EXT = new Set(['md', 'mdx', 'txt', 'rst', 'adoc']);
const ASSET_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif', 'mp4', 'mov', 'pdf', 'woff', 'woff2', 'ttf', 'otf']);
const CONFIG_EXT = new Set(['json', 'yml', 'yaml', 'toml', 'ini', 'lock', 'env', 'xml', 'conf', 'cfg', 'properties']);

const TEST_DIR = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|fixtures)(\/|$)/i;
const TEST_FILE = /(^|[./_-])(test|tests|spec|specs)([./_-]|$)/i;

export function categorize(path: string): FileCategory {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dir = path.slice(0, path.lastIndexOf('/'));
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  if (TEST_DIR.test(dir) || TEST_FILE.test(base)) return 'tests';
  if (DOC_EXT.has(ext)) return 'docs';
  if (ASSET_EXT.has(ext)) return 'assets';
  if (CODE_EXT.has(ext)) return 'code';
  if (CONFIG_EXT.has(ext) || base.startsWith('.')) return 'config';
  return 'other';
}

export interface Churn { additions: number; deletions: number; files: number }

export interface Slice<K> extends Churn { key: K }

const churnOf = (f: FileChange) => (f.additions ?? 0) + (f.deletions ?? 0);
const empty = (): Churn => ({ additions: 0, deletions: 0, files: 0 });

function add(into: Churn, f: FileChange): void {
  into.additions += f.additions ?? 0;
  into.deletions += f.deletions ?? 0;
  into.files += 1;
}

/** Groups files by a key, biggest churn first; ties keep the key's own order. */
function groupBy<K extends string>(files: FileChange[], keyOf: (f: FileChange) => K): Slice<K>[] {
  const out = new Map<K, Slice<K>>();
  for (const f of files) {
    const key = keyOf(f);
    const slot = out.get(key) ?? { key, ...empty() };
    add(slot, f);
    out.set(key, slot);
  }
  return [...out.values()].sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions));
}

/** The top-level folder a file sits in; files at the root are grouped under `/`. */
export function topFolder(path: string): string {
  const cut = path.indexOf('/');
  return cut === -1 ? '/' : path.slice(0, cut);
}

export interface CommitStats {
  total: number;
  merges: number;
  /** Commits that are not merges, i.e. the work itself. */
  own: number;
  authors: Slice<string>[];
  /** `fixup!` / `squash!` / `wip` subjects, which usually want squashing before the PR. */
  fixups: number;
  /** Subjects over 72 characters, which git tools truncate. */
  longSubjects: number;
  /** Commits whose subject follows the Conventional Commits shape. */
  conventional: number;
  /** Oldest and newest commit times (seconds), or null with no commits. */
  span: { first: number; last: number } | null;
  /** Commits per calendar day, oldest first. */
  perDay: Array<{ day: string; count: number }>;
}

const FIXUP = /^(fixup!|squash!|amend!|wip\b|wip:)/i;
const CONVENTIONAL = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]*\))?!?: .+/;

export function commitStats(commits: Commit[]): CommitStats {
  const own = commits.filter((c) => !c.isMerge);
  const byAuthor = new Map<string, Slice<string>>();
  for (const c of commits) {
    const slot = byAuthor.get(c.authorName) ?? { key: c.authorName, ...empty() };
    slot.files += 1;
    byAuthor.set(c.authorName, slot);
  }
  const days = new Map<string, number>();
  for (const c of commits) {
    const key = dayKey(c.authorTime);
    days.set(key, (days.get(key) ?? 0) + 1);
  }
  const times = commits.map((c) => c.authorTime).filter((t) => t > 0);
  return {
    total: commits.length,
    merges: commits.length - own.length,
    own: own.length,
    authors: [...byAuthor.values()].sort((a, b) => b.files - a.files),
    fixups: own.filter((c) => FIXUP.test(c.subject.trim())).length,
    longSubjects: own.filter((c) => c.subject.length > 72).length,
    conventional: own.filter((c) => CONVENTIONAL.test(c.subject.trim())).length,
    span: times.length > 0 ? { first: Math.min(...times), last: Math.max(...times) } : null,
    perDay: [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, count]) => ({ day, count })),
  };
}

/** Something worth doing before the branch goes up, or worth saying in the description. */
export interface Signal {
  id: string;
  tone: 'warn' | 'info' | 'good';
  text: string;
}

export interface BranchAnalytics {
  files: number;
  additions: number;
  deletions: number;
  /** Added + deleted lines, binary files aside. */
  churn: number;
  net: number;
  binary: number;
  size: SizeVerdict;
  minutes: number;
  byStatus: Array<Slice<FileStatus>>;
  byCategory: Array<Slice<FileCategory>>;
  byFolder: Array<Slice<string>>;
  /** Every file, biggest churn first. */
  byFile: Array<Slice<string>>;
  commits: CommitStats;
  signals: Signal[];
}

export function analyze(summary: CompareSummary): BranchAnalytics {
  const files = summary.files;
  const text = files.filter((f) => f.additions !== null && f.deletions !== null);
  const additions = text.reduce((n, f) => n + (f.additions ?? 0), 0);
  const deletions = text.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const churn = additions + deletions;
  const commits = commitStats(summary.commits);

  const byCategory = groupBy(files, (f) => categorize(f.path));
  const code = byCategory.find((c) => c.key === 'code');
  const tests = byCategory.find((c) => c.key === 'tests');

  const signals: Signal[] = [];
  const size = sizeVerdict(churn);
  if (size.band === 'l' || size.band === 'xl') {
    signals.push({ id: 'size', tone: 'warn', text: `${churn.toLocaleString()} changed lines — past the size reviewers read closely in one pass.` });
  }
  if (code && !tests) {
    signals.push({ id: 'tests', tone: 'warn', text: 'Code changed, but no test file did.' });
  }
  if (commits.fixups > 0) {
    signals.push({ id: 'fixups', tone: 'warn', text: `${commits.fixups} WIP or fixup ${commits.fixups === 1 ? 'commit' : 'commits'} — squash before pushing.` });
  }
  if (commits.merges > 0) {
    signals.push({ id: 'merges', tone: 'info', text: `${commits.merges} merge ${commits.merges === 1 ? 'commit' : 'commits'} on the branch — a rebase would read more cleanly.` });
  }
  const binary = files.length - text.length;
  if (binary > 0) {
    signals.push({ id: 'binary', tone: 'info', text: `${binary} binary ${binary === 1 ? 'file' : 'files'} — no diff to review.` });
  }
  if (signals.length === 0 && files.length > 0) {
    signals.push({ id: 'clear', tone: 'good', text: 'Nothing stands out: a reviewable size, tests touched, and a clean commit history.' });
  }

  return {
    files: files.length,
    additions,
    deletions,
    churn,
    net: additions - deletions,
    binary,
    size,
    minutes: reviewMinutes(churn),
    byStatus: groupBy(files, (f) => f.status),
    byCategory,
    byFolder: groupBy(files, (f) => topFolder(f.path)),
    byFile: files
      .map((f): Slice<string> => ({ key: f.path, additions: f.additions ?? 0, deletions: f.deletions ?? 0, files: 1 }))
      .sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions) || (a.key < b.key ? -1 : 1)),
    commits,
    signals,
  };
}

/** One skip rule and what it set aside. */
export interface SkipRuleSlice extends Slice<string> {
  level: EffectiveRule['level'];
}

/** What the Skip rules take out of the review: files collapsed and left out of Viewed progress. */
export interface SkippedStats extends Churn {
  /** Added + deleted lines in skipped files, binary files aside. */
  churn: number;
  /** Skipped lines as a share (0–1) of every changed line in the comparison. */
  share: number;
  /** Files and lines still to read once the skipped files are set aside. */
  left: { files: number; churn: number };
  /** Per rule, biggest first. Each file counts once, under the first rule it matches, so rows add up. */
  byRule: SkipRuleSlice[];
}

export function skippedByRules(files: FileChange[], rules: EffectiveRule[]): SkippedStats {
  const total = empty();
  const byRule = new Map<string, SkipRuleSlice>();
  let allChurn = 0;
  for (const f of files) {
    allChurn += churnOf(f);
    const rule = matchSkip(f, rules);
    if (!rule) continue;
    add(total, f);
    const id = `${rule.level}\0${rule.pattern}`;
    const slot = byRule.get(id) ?? { key: rule.pattern, level: rule.level, ...empty() };
    add(slot, f);
    byRule.set(id, slot);
  }
  const churn = total.additions + total.deletions;
  return {
    ...total,
    churn,
    share: allChurn === 0 ? 0 : churn / allChurn,
    left: { files: files.length - total.files, churn: allChurn - churn },
    byRule: [...byRule.values()].sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions) || b.files - a.files),
  };
}

export { churnOf };
