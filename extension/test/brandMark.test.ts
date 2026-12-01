import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND_MARK_SVG } from '../src/github/brandMark';

/** The shapes of an SVG, ignoring ids, comments and the outer element's size. */
const shapes = (svg: string) => (svg.match(/<(rect|circle|path)\b[^>]*>/g) ?? [])
  .map((tag) => tag.replace(/url\(#[^)]+\)/g, 'url(#)').replace(/\s*\/?>$/, ''));

describe('brand mark', () => {
  it('the github.com pill draws the same mark as extension/icon.svg', () => {
    const icon = readFileSync(join(__dirname, '..', 'icon.svg'), 'utf8');
    expect(shapes(BRAND_MARK_SVG)).toEqual(shapes(icon));
    expect(shapes(icon).length).toBeGreaterThan(5);
  });
});
