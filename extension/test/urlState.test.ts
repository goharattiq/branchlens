import { describe, it, expect } from 'vitest';
import { encodeUrlState, decodeUrlState, type UrlState } from '../src/lib/urlState';

describe('urlState', () => {
  it('round-trips slashes in repo and branch names and selected commits (Review Focus 3)', () => {
    const s: UrlState = {
      repo: '/Users/x/p/.git', base: 'origin/feature/a', compare: 'feature/TXT-1',
      tab: 'files', commits: ['abc', 'def'],
    };
    expect(decodeUrlState(encodeUrlState(s))).toEqual(s);
  });

  it('round-trips awkward characters', () => {
    const s: UrlState = { repo: '/a b/ü&=?#/.git', base: 'x+y%z', compare: 'a,b', tab: 'commits' };
    expect(decodeUrlState(encodeUrlState(s))).toEqual(s);
  });

  it('omits unset fields', () => {
    expect(encodeUrlState({ tab: 'commits' })).toBe('tab=commits');
  });

  it('decodes an empty query to the default tab', () => {
    expect(decodeUrlState('')).toEqual({ tab: 'files' });
    expect(decodeUrlState('?')).toEqual({ tab: 'files' });
    expect(decodeUrlState('?tab=commits')).toEqual({ tab: 'commits' });
  });

  it('accepts a leading ? and ignores an unknown tab and empty values', () => {
    expect(decodeUrlState('?tab=bogus&repo=&base=main')).toEqual({ tab: 'files', base: 'main' });
  });

  it('drops empty commit entries', () => {
    expect(decodeUrlState('commits=,a,,b,')).toEqual({ tab: 'files', commits: ['a', 'b'] });
    expect(decodeUrlState('commits=')).toEqual({ tab: 'files' });
  });

  it('round-trips a GitHub hand-off', () => {
    const s: UrlState = { tab: 'files', gh: 'acme/app', ghBase: 'main', ghCompare: 'feature/x' };
    expect(decodeUrlState(encodeUrlState(s))).toEqual(s);
  });

  it('ignores hand-off refs without a repository, and a repository without an owner', () => {
    expect(decodeUrlState('ghBase=main&ghCompare=x')).toEqual({ tab: 'files' });
    expect(decodeUrlState('gh=app&ghBase=main')).toEqual({ tab: 'files' });
  });
});
