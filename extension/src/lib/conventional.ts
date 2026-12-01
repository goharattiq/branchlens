/** Conventional Commits parsing, shared by the commits timeline and its filters. */

/** The types a Conventional Commits subject may start with. */
export const CONVENTIONAL_TYPES = [
  'feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert',
] as const;
export type ConventionalType = (typeof CONVENTIONAL_TYPES)[number];

/** `type(scope)!: subject`. The type becomes a pill and leaves the subject. */
const CONVENTIONAL = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]*\))?(!)?:\s+(.*)$/;

export interface SplitSubject {
  type?: string;
  scope?: string;
  breaking: boolean;
  /** The subject with any `type(scope):` prefix removed. */
  rest: string;
}

export function splitSubject(subject: string): SplitSubject {
  const m = CONVENTIONAL.exec(subject.trim());
  if (!m) return { breaking: false, rest: subject };
  return {
    type: m[1],
    scope: m[2] ? m[2].slice(1, -1) : undefined,
    breaking: m[3] === '!',
    rest: m[4],
  };
}

/** The type a commit sorts under for filtering: its Conventional type, or `other`. */
export const OTHER_TYPE = 'other';
export function subjectType(subject: string): string {
  return splitSubject(subject).type ?? OTHER_TYPE;
}
