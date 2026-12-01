import { describe, it, expect } from 'vitest';
import type { Commit, CompareSummary, FileChange, FileStatus } from '../../shared/types';
import {
  analyze, categorize, commitStats, reviewMinutes, sizeVerdict, skippedByRules, topFolder,
} from '../src/lib/analytics';
import { effectiveRules } from '../src/lib/rules';

/** A text file change; pass null additions for a binary one. */
function fc(path: string, status: FileStatus, additions: number | null, deletions: number | null): FileChange {
  return { path, oldPath: null, status, additions, deletions, oldBlob: '0'.repeat(40), newBlob: '0'.repeat(40) };
}

function commit(subject: string, over: Partial<Commit> = {}): Commit {
  return {
    sha: Math.random().toString(16).slice(2, 42), parents: [], subject, body: '',
    authorName: 'Ada', authorTime: 1_700_000_000, isMerge: false, ...over,
  };
}

function summary(files: FileChange[], commits: Commit[]): CompareSummary {
  return { mergeBase: 'm', baseSha: 'b', compareSha: 'c', files, commits };
}

describe('sizeVerdict', () => {
  it('maps changed lines to a band at the inclusive upper edge of each', () => {
    expect(sizeVerdict(0).band).toBe('xs');
    expect(sizeVerdict(50).band).toBe('xs');
    expect(sizeVerdict(51).band).toBe('s');
    expect(sizeVerdict(200).band).toBe('s');
    expect(sizeVerdict(201).band).toBe('m');
    expect(sizeVerdict(500).band).toBe('m');
    expect(sizeVerdict(501).band).toBe('l');
    expect(sizeVerdict(1000).band).toBe('l');
    expect(sizeVerdict(1001).band).toBe('xl');
  });

  it('carries a human label and advice', () => {
    expect(sizeVerdict(10).label).toBe('Tiny');
    expect(sizeVerdict(5000).label).toBe('Very large');
    expect(sizeVerdict(5000).advice).toMatch(/split/i);
  });
});

describe('reviewMinutes', () => {
  it('is zero for no change and at least a minute otherwise', () => {
    expect(reviewMinutes(0)).toBe(0);
    expect(reviewMinutes(1)).toBe(1);
  });

  it('scales at 400 changed lines an hour', () => {
    expect(reviewMinutes(400)).toBe(60);
    expect(reviewMinutes(200)).toBe(30);
  });
});

describe('categorize', () => {
  it('counts anything under a test path or named like a test as a test', () => {
    expect(categorize('src/lib/foo.test.ts')).toBe('tests');
    expect(categorize('test/helpers.ts')).toBe('tests');
    expect(categorize('src/__tests__/x.tsx')).toBe('tests');
    expect(categorize('e2e/flow.spec.ts')).toBe('tests');
  });

  it('classifies code, docs, assets and config by extension', () => {
    expect(categorize('src/lib/url.ts')).toBe('code');
    expect(categorize('README.md')).toBe('docs');
    expect(categorize('docs/logo.png')).toBe('assets');
    expect(categorize('package.json')).toBe('config');
    expect(categorize('.eslintrc')).toBe('config');
  });

  it('falls back to other for an unknown, extensionless file', () => {
    expect(categorize('Makefile')).toBe('other');
    expect(categorize('notes.xyz')).toBe('other');
  });
});

describe('topFolder', () => {
  it('is the first path segment, or / at the root', () => {
    expect(topFolder('src/lib/x.ts')).toBe('src');
    expect(topFolder('LICENSE')).toBe('/');
  });
});

describe('commitStats', () => {
  it('separates merges from work and counts the things worth squashing', () => {
    const commits = [
      commit('feat(x): real work', { authorName: 'Ada', authorTime: 1_700_000_000 }),
      commit('fixup! real work', { authorName: 'Ada', authorTime: 1_700_000_100 }),
      commit('Merge branch main', { authorName: 'Bob', authorTime: 1_700_000_200, isMerge: true }),
    ];
    const s = commitStats(commits);
    expect(s.total).toBe(3);
    expect(s.merges).toBe(1);
    expect(s.own).toBe(2);
    expect(s.fixups).toBe(1);
    expect(s.conventional).toBe(1);
    expect(s.authors.map((a) => a.key)).toContain('Ada');
    expect(s.span).toEqual({ first: 1_700_000_000, last: 1_700_000_200 });
  });

  it('has no span and no days for an empty branch', () => {
    const s = commitStats([]);
    expect(s.total).toBe(0);
    expect(s.span).toBeNull();
    expect(s.perDay).toEqual([]);
  });
});

describe('analyze', () => {
  it('sums text churn, leaves binary files out of it, and reads as clear when nothing stands out', () => {
    const a = analyze(summary(
      [fc('src/app.ts', 'M', 10, 2), fc('src/app.test.ts', 'A', 5, 0)],
      [commit('feat: add a thing')],
    ));
    expect(a.files).toBe(2);
    expect(a.additions).toBe(15);
    expect(a.deletions).toBe(2);
    expect(a.churn).toBe(17);
    expect(a.net).toBe(13);
    expect(a.binary).toBe(0);
    expect(a.size.band).toBe('xs');
    expect(a.signals.map((s) => s.id)).toEqual(['clear']);
    expect(a.signals[0].tone).toBe('good');
  });

  it('raises the signals a reviewer would raise on a big, test-less, messy branch', () => {
    const a = analyze(summary(
      [fc('src/big.ts', 'M', 600, 500), fc('docs/shot.png', 'A', null, null)],
      [
        commit('fixup! wip'),
        commit('Merge branch main', { isMerge: true }),
      ],
    ));
    expect(a.churn).toBe(1100); // binary file excluded
    expect(a.binary).toBe(1);
    expect(a.size.band).toBe('xl');
    const ids = a.signals.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['size', 'tests', 'fixups', 'merges', 'binary']));
    expect(ids).not.toContain('clear');
  });

  it('orders byFile by churn, biggest first', () => {
    const a = analyze(summary(
      [fc('small.ts', 'M', 1, 0), fc('big.ts', 'M', 90, 10), fc('mid.ts', 'M', 20, 0)],
      [],
    ));
    expect(a.byFile.map((f) => f.key)).toEqual(['big.ts', 'mid.ts', 'small.ts']);
  });
});

describe('skippedByRules', () => {
  const files = [
    fc('package-lock.json', 'M', 900, 100),
    fc('dist/app.js', 'M', 40, 10),
    fc('dist/app.js.map', 'M', 5, 5),
    fc('src/app.ts', 'M', 30, 10),
    fc('assets/logo.png', 'A', null, null),
  ];

  it('totals the files and lines the rules set aside, and what is left to review', () => {
    const s = skippedByRules(files, effectiveRules(null, undefined));
    expect(s.files).toBe(3);
    expect(s.additions).toBe(945);
    expect(s.deletions).toBe(115);
    expect(s.churn).toBe(1060);
    expect(s.share).toBeCloseTo(1060 / 1100);
    expect(s.left).toEqual({ files: 2, churn: 40 });
  });

  it('counts each file once, under the first rule it matches, so the rows add up', () => {
    // dist/app.js.map matches both dist/ and *.map; dist/ comes first in the defaults.
    const s = skippedByRules(files, effectiveRules(null, undefined));
    expect(s.byRule.map((r) => [r.key, r.files])).toEqual([['package-lock.json', 1], ['dist/', 2]]);
    expect(s.byRule.reduce((n, r) => n + r.files, 0)).toBe(s.files);
  });

  it('reports a repo rule ahead of a global one, with its level', () => {
    const s = skippedByRules(files, effectiveRules(['*.lock'], ['assets/']));
    expect(s.byRule).toEqual([{ key: 'assets/', level: 'repo', files: 1, additions: 0, deletions: 0 }]);
    expect(s.churn).toBe(0);
    expect(s.share).toBe(0);
  });

  it('is empty when no rule matches', () => {
    const s = skippedByRules([fc('src/app.ts', 'M', 3, 1)], effectiveRules([], undefined));
    expect(s).toMatchObject({ files: 0, churn: 0, share: 0, byRule: [], left: { files: 1, churn: 4 } });
  });
});
