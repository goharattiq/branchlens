import type { IconName } from '../ui/Icon';

/**
 * How a file's changes are shown.
 *
 * `unified` and `split` are the two diff layouts. `preflight` is not a layout of the whole diff: it
 * shows only the added lines that trip a pre-flight check (lib/preflight), with a little context, so
 * the branch reads as a list of things to fix before opening the PR.
 */
export type DiffMode = 'unified' | 'split' | 'preflight';

export interface DiffModeOption {
  id: DiffMode;
  label: string;
  icon: IconName;
  /** Tooltip text on the toolbar button. */
  hint: string;
}

export const DIFF_MODES: ReadonlyArray<DiffModeOption> = [
  { id: 'unified', label: 'Unified', icon: 'rows', hint: 'One column: removals above additions' },
  { id: 'split', label: 'Split', icon: 'columns', hint: 'Side by side: base on the left, compare on the right' },
  {
    id: 'preflight',
    label: 'Pre-flight',
    icon: 'shieldCheck',
    hint: 'Only what a reviewer would flag: debug calls, focused tests, conflict markers, secrets, TODOs',
  },
];

export const isDiffMode = (v: unknown): v is DiffMode => v === 'unified' || v === 'split' || v === 'preflight';

/** The row layout a mode uses; pre-flight snippets are laid out like unified rows. */
export const diffLayout = (mode: DiffMode): 'unified' | 'split' => (mode === 'split' ? 'split' : 'unified');
