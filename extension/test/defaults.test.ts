import { describe, it, expect } from 'vitest';
import { pickDefaults } from '../src/lib/defaults';
import type { Branch, BranchList } from '../../shared/types';

const b = (name: string, kind: Branch['kind'] = name.includes('origin/') ? 'remote' : 'local'): Branch => ({
  name, kind, lastCommitTime: 0, worktreePath: null,
});
const list = (names: string[], current: string | null, originHead: string | null): BranchList => ({
  branches: names.map((n) => b(n)), current, originHead,
});

describe('pickDefaults', () => {
  it('uses current as compare and originHead as base', () => {
    const l = list(['feature/x', 'main', 'origin/develop', 'origin/main'], 'feature/x', 'origin/develop');
    expect(pickDefaults(l)).toEqual({ base: 'origin/develop', compare: 'feature/x' });
  });

  it('falls back to origin/main, origin/master, develop, main, master in that order', () => {
    expect(pickDefaults(list(['f', 'origin/master', 'origin/main'], 'f', null)).base).toBe('origin/main');
    expect(pickDefaults(list(['f', 'origin/master', 'develop'], 'f', null)).base).toBe('origin/master');
    expect(pickDefaults(list(['f', 'main', 'master'], 'f', null)).base).toBe('main');
    expect(pickDefaults(list(['f', 'master'], 'f', null)).base).toBe('master');
  });

  it('ignores an originHead that is not a known branch', () => {
    expect(pickDefaults(list(['f', 'origin/main'], 'f', 'origin/gone')).base).toBe('origin/main');
  });

  it('saved values win when still present', () => {
    const l = list(['a', 'b', 'main', 'origin/main'], 'a', 'origin/main');
    expect(pickDefaults(l, { base: 'main', compare: 'b' })).toEqual({ base: 'main', compare: 'b' });
  });

  it('falls back to current when the saved compare was deleted', () => {
    const l = list(['a', 'main'], 'a', null);
    expect(pickDefaults(l, { base: 'main', compare: 'deleted' })).toEqual({ base: 'main', compare: 'a' });
  });

  it('falls back to the default base when the saved base was deleted or equals compare', () => {
    const l = list(['a', 'main', 'develop'], 'a', null);
    expect(pickDefaults(l, { base: 'deleted' }).base).toBe('develop');
    expect(pickDefaults(l, { base: 'a' }).base).toBe('develop');
  });

  it('repo with no remote: local develop and main -> develop (Review Focus 2)', () => {
    const l = list(['feature', 'develop', 'main'], 'feature', null);
    expect(pickDefaults(l)).toEqual({ base: 'develop', compare: 'feature' });
  });

  it('base is null when compare is the only candidate', () => {
    expect(pickDefaults(list(['main'], 'main', null))).toEqual({ base: null, compare: 'main' });
  });

  it('detached HEAD defaults compare to HEAD', () => {
    const l = list(['main', 'origin/main'], null, 'origin/main');
    expect(pickDefaults(l)).toEqual({ base: 'origin/main', compare: 'HEAD' });
  });

  it('keeps a saved compare of HEAD only while still detached', () => {
    expect(pickDefaults(list(['main'], null, null), { compare: 'HEAD' }).compare).toBe('HEAD');
    expect(pickDefaults(list(['main', 'f'], 'f', null), { compare: 'HEAD' }).compare).toBe('f');
  });
});
