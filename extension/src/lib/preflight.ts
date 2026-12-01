import type { DiffLine, Hunk } from './diffParse';

/**
 * Pre-flight checks: the leftovers a reviewer would otherwise point out. Each check looks at the lines
 * the branch *adds* (never at removed or unchanged code), so a finding is always something you wrote.
 */

export type Severity = 'error' | 'warning' | 'info';

export interface Check {
  id: string;
  label: string;
  /** One line on why it matters, shown in Settings and on the finding. */
  description: string;
  severity: Severity;
  pattern: RegExp;
  /** Only files whose path matches; absent means every file. */
  paths?: RegExp;
  /** Built-in checks can be switched off; custom ones are also editable. */
  custom?: boolean;
}

/** Source files where debug calls and focused tests mean something (not docs, not data). */
const CODE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|rb|php|go|rs|java|kt|swift|cs|scala|ex|exs|dart|lua)$/i;

export const BUILTIN_CHECKS: ReadonlyArray<Check> = [
  {
    id: 'conflict-marker',
    label: 'Merge conflict marker',
    description: 'A <<<<<<< or >>>>>>> line left over from resolving a conflict.',
    severity: 'error',
    pattern: /^(<{7}|>{7})(\s|$)/,
  },
  {
    id: 'secret',
    label: 'Possible secret',
    description: 'Looks like a private key, access token or hard-coded password.',
    severity: 'error',
    pattern: new RegExp([
      String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----`,
      String.raw`\bAKIA[0-9A-Z]{16}\b`,
      String.raw`\bgh[pousr]_[A-Za-z0-9]{36,}\b`,
      String.raw`\bgithub_pat_[A-Za-z0-9_]{40,}\b`,
      String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,}`,
      String.raw`\b[rs]k_live_[0-9A-Za-z]{16,}\b`,
      String.raw`\bsk-[A-Za-z0-9_-]{32,}\b`,
      String.raw`\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\b["']?\s*[:=]\s*["'][^"'\s]{8,}["']`,
    ].join('|'), 'i'),
  },
  {
    id: 'focused-test',
    label: 'Focused test',
    description: '.only / fit / fdescribe makes the suite skip every other test.',
    severity: 'error',
    pattern: /\b(?:describe|it|test|context|suite)\.only\s*\(|(?<![.\w$])f(?:it|describe)\s*\(/,
    paths: CODE,
  },
  {
    id: 'debugger',
    label: 'Debugger statement',
    description: 'Pauses execution wherever a debugger is attached.',
    severity: 'warning',
    pattern: /\bdebugger\s*;?\s*$|\b(?:pdb|ipdb)\.set_trace\(|\bbreakpoint\(\)|\bbinding\.pry\b|\bbyebug\b|\bdbg!\(/,
    paths: CODE,
  },
  {
    id: 'console',
    label: 'Debug logging',
    description: 'console.log and friends left in from debugging.',
    severity: 'warning',
    pattern: /\bconsole\.(?:log|debug|trace|dir|table)\s*\(/,
    paths: CODE,
  },
  {
    id: 'skipped-test',
    label: 'Skipped test',
    description: '.skip / xit / xdescribe silently turns a test off.',
    severity: 'warning',
    pattern: /\b(?:describe|it|test|context|suite)\.skip\s*\(|(?<![.\w$])x(?:it|describe|test)\s*\(/,
    paths: CODE,
  },
  {
    id: 'todo',
    label: 'TODO / FIXME',
    description: 'A note to self that may need doing before the PR.',
    severity: 'info',
    pattern: /\b(?:TODO|FIXME|XXX|HACK)\b/,
  },
  {
    id: 'trailing-space',
    label: 'Trailing whitespace',
    description: 'Spaces or tabs at the end of a line.',
    severity: 'info',
    pattern: /(?<=\S)[ \t]+$/,
  },
];

/** A user-defined check, as stored. `pattern` is a JavaScript regular expression source. */
export interface CustomCheck {
  id: string;
  label: string;
  pattern: string;
  /** Match case-insensitively. */
  ignoreCase?: boolean;
  severity: Severity;
}

export interface PreflightConfig {
  /** Ids of built-in checks switched off. */
  disabled: string[];
  custom: CustomCheck[];
}

export const DEFAULT_PREFLIGHT: PreflightConfig = { disabled: [], custom: [] };

/** A custom pattern as a RegExp, or the reason it can't be one. */
export function compilePattern(source: string, ignoreCase = false): RegExp | { error: string } {
  if (!source.trim()) return { error: 'Enter a pattern.' };
  try {
    const re = new RegExp(source, ignoreCase ? 'i' : '');
    // A pattern that matches the empty string would flag every line.
    if (re.test('')) return { error: 'This pattern matches empty lines, so it would flag everything.' };
    return re;
  } catch (e) {
    return { error: e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : 'Invalid pattern.' };
  }
}

/** The checks to run: built-ins not switched off, then custom checks that compile. */
export function activeChecks(cfg: PreflightConfig | null | undefined): Check[] {
  const c = cfg ?? DEFAULT_PREFLIGHT;
  const disabled = new Set(c.disabled);
  const custom = c.custom.flatMap((x): Check[] => {
    const re = compilePattern(x.pattern, x.ignoreCase);
    return re instanceof RegExp
      ? [{ id: x.id, label: x.label || 'Custom check', description: `Matches /${x.pattern}/${x.ignoreCase ? 'i' : ''}`, severity: x.severity, pattern: re, custom: true }]
      : [];
  });
  return [...BUILTIN_CHECKS.filter((b) => !disabled.has(b.id)), ...custom];
}

export interface Finding {
  checkId: string;
  label: string;
  description: string;
  severity: Severity;
  /** Line number on the compare side. */
  line: number;
  /** The matched characters within the line. */
  range: readonly [number, number];
}

/** Findings in one file's added lines, in line order; at most one per check per line. */
export function scanHunks(path: string, hunks: Hunk[], checks: Check[]): Finding[] {
  const applicable = checks.filter((c) => !c.paths || c.paths.test(path));
  if (applicable.length === 0) return [];
  const out: Finding[] = [];
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.type !== 'add' || l.newNo === null) continue;
      for (const c of applicable) {
        const m = c.pattern.exec(l.text);
        if (!m) continue;
        const start = m.index;
        // Zero-width matches (lookarounds) still get one character to point at.
        const end = Math.max(start + m[0].length, Math.min(l.text.length, start + 1));
        out.push({ checkId: c.id, label: c.label, description: c.description, severity: c.severity, line: l.newNo, range: [start, end] });
      }
    }
  }
  return out;
}

export const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Counts per severity, for the summary bar. */
export function countBySeverity(findings: Iterable<Finding>): Record<Severity, number> {
  const out: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const f of findings) out[f.severity]++;
  return out;
}

/** Context lines shown around each finding. */
export const PREFLIGHT_CONTEXT = 2;

/**
 * The lines to show for a file's findings: each finding with PREFLIGHT_CONTEXT lines either side
 * (taken from the hunk, so removed lines nearby show too), nearby findings merged into one block.
 */
export function findingBlocks(hunks: Hunk[], findings: Finding[]): Array<{ findings: Finding[]; lines: DiffLine[] }> {
  const blocks: Array<{ findings: Finding[]; lines: DiffLine[] }> = [];
  for (const h of hunks) {
    const idx = new Map<number, number>(); // newNo -> index in hunk
    h.lines.forEach((l, i) => { if (l.type === 'add' && l.newNo !== null) idx.set(l.newNo, i); });
    const here = findings.filter((f) => idx.has(f.line));
    let cur: { from: number; to: number; findings: Finding[] } | null = null;
    const flush = () => {
      if (cur) blocks.push({ findings: cur.findings, lines: h.lines.slice(cur.from, cur.to + 1) });
      cur = null;
    };
    for (const f of here) {
      const i = idx.get(f.line)!;
      const from = Math.max(0, i - PREFLIGHT_CONTEXT);
      const to = Math.min(h.lines.length - 1, i + PREFLIGHT_CONTEXT);
      if (cur && from <= cur.to + 1) {
        cur.to = Math.max(cur.to, to);
        cur.findings.push(f);
      } else {
        flush();
        cur = { from, to, findings: [f] };
      }
    }
    flush();
  }
  return blocks;
}
