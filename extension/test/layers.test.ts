import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/review/styles.css'), 'utf8');

/** The z-index of the first rule whose selector is exactly `selector`. */
function zIndexOf(selector: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  const z = rule && /z-index:\s*(-?\d+)/.exec(rule[2]);
  if (!z) throw new Error(`no z-index for ${selector}`);
  return Number(z[1]);
}

describe('floating layers', () => {
  // Both are position: fixed on <body>; a tooltip over an open popover (e.g. on the Worktrees panel's
  // row buttons) must paint on top of it, not behind it.
  it('draws tooltips above popovers', () => {
    expect(zIndexOf('.tip-bubble')).toBeGreaterThan(zIndexOf('.popover'));
  });
});
