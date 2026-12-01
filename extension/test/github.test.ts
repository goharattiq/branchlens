import { describe, expect, it } from 'vitest';
import {
  comparisonLabel,
  detectComparison,
  parseGitHubUrl,
  splitCompareSpec,
  stripForkPrefix,
} from '../src/lib/github';

const GH = 'https://github.com';

describe('parseGitHubUrl', () => {
  it('reads a three-dot comparison', () => {
    expect(parseGitHubUrl(`${GH}/goharattiq/branchlens/compare/main...feature/x`)).toEqual({
      slug: 'goharattiq/branchlens', kind: 'compare', base: 'main', compare: 'feature/x',
    });
  });

  it('reads a two-dot comparison and a single branch', () => {
    expect(parseGitHubUrl(`${GH}/o/r/compare/main..topic`)).toEqual({
      slug: 'o/r', kind: 'compare', base: 'main', compare: 'topic',
    });
    expect(parseGitHubUrl(`${GH}/o/r/compare/topic`)).toEqual({ slug: 'o/r', kind: 'compare', compare: 'topic' });
  });

  it('strips a fork owner from either side', () => {
    expect(parseGitHubUrl(`${GH}/o/r/compare/upstream:main...fork:feature`)).toEqual({
      slug: 'o/r', kind: 'compare', base: 'main', compare: 'feature',
    });
  });

  it('decodes escaped slashes and keeps dots in branch names', () => {
    expect(parseGitHubUrl(`${GH}/o/r/compare/release%2F1.2...fix%2Fv1.2.3`)).toEqual({
      slug: 'o/r', kind: 'compare', base: 'release/1.2', compare: 'fix/v1.2.3',
    });
  });

  it('keeps the query and fragment out of the refs', () => {
    expect(parseGitHubUrl(`${GH}/o/r/compare/main...topic?expand=1#diff-1`)).toEqual({
      slug: 'o/r', kind: 'compare', base: 'main', compare: 'topic',
    });
  });

  it('reads a pull request and its sub-pages, without refs', () => {
    expect(parseGitHubUrl(`${GH}/o/r/pull/42`)).toEqual({ slug: 'o/r', kind: 'pull', pull: 42 });
    expect(parseGitHubUrl(`${GH}/o/r/pull/42/files`)).toEqual({ slug: 'o/r', kind: 'pull', pull: 42 });
  });

  it('is null for pages that are not a comparison', () => {
    for (const url of [
      `${GH}/o/r`, `${GH}/o/r/tree/main`, `${GH}/o/r/issues/3`, `${GH}/o/r/pull/abc`, `${GH}/o/r/pull/0`,
      `${GH}/orgs/acme/projects/1`, `${GH}/notifications`, `${GH}/o`,
      'https://gitlab.com/o/r/compare/main...x', 'http://github.com/o/r/compare/main...x',
      'https://github.example.com/o/r/compare/main...x', 'not a url',
    ]) {
      expect(parseGitHubUrl(url), url).toBeNull();
    }
  });

  it('accepts the www host and the empty compare spec', () => {
    expect(parseGitHubUrl('https://www.github.com/o/r/compare/')).toEqual({ slug: 'o/r', kind: 'compare' });
  });
});

describe('splitCompareSpec', () => {
  it('splits on the first separator so dotted branch names survive', () => {
    expect(splitCompareSpec('v1.0...v2.0')).toEqual({ base: 'v1.0', compare: 'v2.0' });
    expect(splitCompareSpec('a...b...c')).toEqual({ base: 'a', compare: 'b...c' });
  });

  it('has nothing to say about an empty spec', () => {
    expect(splitCompareSpec('')).toEqual({});
  });

  it('leaves a leading separator alone rather than inventing an empty base', () => {
    expect(splitCompareSpec('...topic')).toEqual({ compare: '...topic' });
  });
});

describe('stripForkPrefix', () => {
  it('keeps plain names and drops the owner', () => {
    expect(stripForkPrefix('main')).toBe('main');
    expect(stripForkPrefix('fork:feature/x')).toBe('feature/x');
    // A fork with its own repo name: owner:repo:branch, as github.com accepts in compare URLs.
    expect(stripForkPrefix('alice:r-fork:feature')).toBe('feature');
    expect(parseGitHubUrl('https://github.com/o/r/compare/main...alice:r-fork:feature')?.compare).toBe('feature');
  });
});

describe('detectComparison', () => {
  const doc = (html: string): Document => {
    const d = document.implementation.createHTMLDocument('t');
    d.body.innerHTML = html;
    return d;
  };

  it('fills a pull request\'s refs from the page header', () => {
    const d = doc('<span class="base-ref">main</span><span class="head-ref">fork:feature/x</span>');
    expect(detectComparison(`${GH}/o/r/pull/7/files`, d)).toEqual({
      slug: 'o/r', kind: 'pull', pull: 7, base: 'main', compare: 'feature/x',
    });
  });

  it('degrades to the repository when the header is not there', () => {
    expect(detectComparison(`${GH}/o/r/pull/7`, doc(''))).toEqual({ slug: 'o/r', kind: 'pull', pull: 7 });
  });

  it('takes a compare page\'s refs from the URL, not the DOM', () => {
    const d = doc('<span class="base-ref">wrong</span><span class="head-ref">wrong</span>');
    expect(detectComparison(`${GH}/o/r/compare/main...topic`, d)).toEqual({
      slug: 'o/r', kind: 'compare', base: 'main', compare: 'topic',
    });
  });
});

describe('comparisonLabel', () => {
  it('prefers both refs, then the branch, then the pull request number', () => {
    expect(comparisonLabel({ slug: 'o/r', kind: 'compare', base: 'main', compare: 'x' })).toBe('main…x');
    expect(comparisonLabel({ slug: 'o/r', kind: 'compare', compare: 'x' })).toBe('x');
    expect(comparisonLabel({ slug: 'o/r', kind: 'pull', pull: 9 })).toBe('#9');
    expect(comparisonLabel({ slug: 'o/r', kind: 'compare' })).toBe('o/r');
  });
});
