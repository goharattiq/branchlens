import { describe, it, expect } from 'vitest';
import { dayKey, dayLabel, relativeTime } from '../src/lib/time';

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

describe('dayKey', () => {
  it('is the local calendar day as YYYY-MM-DD', () => {
    const d = new Date(2026, 10, 24, 10, 30, 0); // 24 Nov 2026, local
    expect(dayKey(d.getTime() / 1000)).toBe('2026-11-24');
  });

  it('pads single-digit months and days', () => {
    const d = new Date(2026, 0, 5, 1, 0, 0); // 5 Jan 2026, local
    expect(dayKey(d.getTime() / 1000)).toBe('2026-01-05');
  });
});

describe('dayLabel', () => {
  const NOW = new Date(2026, 10, 24, 12, 0, 0).getTime(); // midday, 24 Nov 2026

  it('names today and yesterday', () => {
    expect(dayLabel(dayKey(NOW / 1000), NOW)).toBe('Today');
    expect(dayLabel(dayKey(NOW / 1000 - 86400), NOW)).toBe('Yesterday');
  });

  it('gives an older day a short date, not Today or Yesterday', () => {
    const label = dayLabel(dayKey(NOW / 1000 - 5 * 86400), NOW);
    expect(label).not.toBe('Today');
    expect(label).not.toBe('Yesterday');
    expect(label).toMatch(/Nov/);
  });
});
