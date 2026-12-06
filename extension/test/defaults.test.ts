import { describe, it, expect } from 'vitest';
import { pickDefaults, refExists } from '../src/lib/defaults';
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

  it('falls back to origin/main, origin/master, main, master, develop in that order (spec §7.1)', () => {
    expect(pickDefaults(list(['f', 'develop', 'origin/master', 'origin/main'], 'f', null)).base).toBe('origin/main');
    expect(pickDefaults(list(['f', 'develop', 'main', 'origin/master'], 'f', null)).base).toBe('origin/master');
    expect(pickDefaults(list(['f', 'develop', 'master', 'main'], 'f', null)).base).toBe('main');
    expect(pickDefaults(list(['f', 'develop', 'master'], 'f', null)).base).toBe('master');
    expect(pickDefaults(list(['f', 'develop'], 'f', null)).base).toBe('develop');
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
    expect(pickDefaults(l, { base: 'deleted' }).base).toBe('main');
    expect(pickDefaults(l, { base: 'a' }).base).toBe('main');
  });

  it('repo with no remote: local develop and main -> main, as the spec orders them', () => {
    const l = list(['feature', 'develop', 'main'], 'feature', null);
    expect(pickDefaults(l)).toEqual({ base: 'main', compare: 'feature' });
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

describe('refExists', () => {
  const l = list(['main', 'feat'], 'feat', null);
  it('knows branches, and HEAD only while detached', () => {
    expect(refExists(l, 'main')).toBe(true);
    expect(refExists(l, 'nope')).toBe(false);
    expect(refExists(l, 'HEAD')).toBe(false);
    expect(refExists(list(['main'], null, null), 'HEAD')).toBe(true);
  });

  it('accepts a full 40-hex sha (a detached worktree), but not a short or non-hex string', () => {
    expect(refExists(l, 'a'.repeat(40))).toBe(true);
    expect(refExists(l, 'AbCdEf0123456789'.repeat(2) + '01234567')).toBe(true);
    expect(refExists(l, 'a'.repeat(39))).toBe(false);
    expect(refExists(l, 'a'.repeat(41))).toBe(false);
    expect(refExists(l, 'g'.repeat(40))).toBe(false);
    expect(refExists(l, 'abc1234')).toBe(false);
  });
});
