import { describe, it, expect } from 'vitest';
import { relativeTime } from '../src/lib/time';

const NOW = 1_800_000_000_000;
const ago = (sec: number) => relativeTime(NOW / 1000 - sec, NOW);

describe('relativeTime', () => {
  it('formats seconds, minutes, hours, days, months, years', () => {
    expect(ago(5)).toBe('just now');
    expect(ago(60)).toBe('1m ago');
    expect(ago(59 * 60)).toBe('59m ago');
    expect(ago(2 * 3600)).toBe('2h ago');
    expect(ago(23 * 3600)).toBe('23h ago');
    expect(ago(3 * 86400)).toBe('3d ago');
    expect(ago(29 * 86400)).toBe('29d ago');
    expect(ago(65 * 86400)).toBe('2mo ago');
    expect(ago(800 * 86400)).toBe('2y ago');
  });

  it('treats future timestamps as just now', () => {
    expect(ago(-500)).toBe('just now');
  });
});
