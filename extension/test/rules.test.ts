import { describe, it, expect } from 'vitest';
import {
  DEFAULT_GLOBAL_RULES,
  effectiveRules,
  matchSkip,
  countMatches,
  isValidPattern,
} from '../src/lib/rules';
import type { FileChange } from '../../shared/types';

function file(path: string, oldPath: string | null = null, overrides: Partial<FileChange> = {}): FileChange {
  return {
    path,
    oldPath,
    status: oldPath ? 'R' : 'M',
    additions: 1,
    deletions: 0,
    oldBlob: 'a'.repeat(40),
    newBlob: 'b'.repeat(40),
    ...overrides,
  };
}

describe('DEFAULT_GLOBAL_RULES', () => {
  it('is the exact seeded list', () => {
    expect(DEFAULT_GLOBAL_RULES).toEqual([
      'package-lock.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'poetry.lock',
      'Pipfile.lock',
      'Cargo.lock',
      'dist/',
      'build/',
      '*.map',
      '*.min.js',
      '*.min.css',
    ]);
  });
});

describe('pattern matching', () => {
  const globals = effectiveRules(null, undefined);

  it('package-lock.json matches at root and in subdirectories', () => {
    expect(matchSkip(file('package-lock.json'), globals)?.pattern).toBe('package-lock.json');
    expect(matchSkip(file('web/package-lock.json'), globals)?.pattern).toBe('package-lock.json');
  });

  it('dist/ matches files under dist at any depth but not similarly named files', () => {
    expect(matchSkip(file('dist/a.js'), globals)?.pattern).toBe('dist/');
    expect(matchSkip(file('pkg/dist/a.js'), globals)?.pattern).toBe('dist/');
    expect(matchSkip(file('distance.js'), globals)).toBeNull();
  });

  it('**/*.min.js matches nested minified files', () => {
    const rules = effectiveRules(['**/*.min.js'], undefined);
    expect(matchSkip(file('a/b/c.min.js'), rules)?.pattern).toBe('**/*.min.js');
  });

  it('migrations/** matches inside the directory only', () => {
    const rules = effectiveRules(['migrations/**'], undefined);
    expect(matchSkip(file('migrations/0001.py'), rules)).not.toBeNull();
    expect(matchSkip(file('app/migrations.py'), rules)).toBeNull();
  });

  it('matches a rename through oldPath', () => {
    const rules = effectiveRules(['gen/**'], undefined);
    const renamed = file('src/x.ts', 'gen/x.ts');
    expect(matchSkip(renamed, rules)).toEqual({ pattern: 'gen/**', level: 'global' });
  });

  it('handles paths with spaces, unicode and quotes', () => {
    const rules = effectiveRules(['dir with space/**'], undefined);
    expect(matchSkip(file('dir with space/ünï "q".txt'), rules)).not.toBeNull();
  });

  it('returns null when nothing matches', () => {
    expect(matchSkip(file('src/index.ts'), globals)).toBeNull();
  });
});

describe('effectiveRules', () => {
  it('null global rules fall back to the defaults', () => {
    const rules = effectiveRules(null, undefined);
    expect(rules.map((r) => r.pattern)).toEqual(DEFAULT_GLOBAL_RULES);
    expect(rules.every((r) => r.level === 'global')).toBe(true);
  });

  it('empty global list (user deleted all) yields no rules', () => {
    expect(effectiveRules([], undefined)).toEqual([]);
  });

  it('puts repo rules before global rules', () => {
    const rules = effectiveRules(['*.map'], ['*.snap']);
    expect(rules).toEqual([
      { pattern: '*.snap', level: 'repo' },
      { pattern: '*.map', level: 'global' },
    ]);
  });

  it('trims patterns and drops empty ones', () => {
    const rules = effectiveRules(['  *.map  ', '   ', ''], ['  *.snap ']);
    expect(rules).toEqual([
      { pattern: '*.snap', level: 'repo' },
      { pattern: '*.map', level: 'global' },
    ]);
  });
});

describe('matchSkip precedence', () => {
  it('reports the repo rule when repo and global both match', () => {
    const rules = effectiveRules(['*.map'], ['maps/**']);
    const hit = matchSkip(file('maps/app.map'), rules);
    expect(hit).toEqual({ pattern: 'maps/**', level: 'repo' });
  });
});

describe('countMatches', () => {
  it('counts files matching the pattern', () => {
    const files = [file('a.map'), file('dir/b.map'), file('c.js'), file('d.js.map', 'old.map')];
    expect(countMatches('*.map', files)).toBe(3);
  });

  it('returns 0 for an invalid pattern', () => {
    expect(countMatches('!keep.map', [file('keep.map')])).toBe(0);
  });
});

describe('isValidPattern', () => {
  it('rejects empty, whitespace-only and negated patterns', () => {
    expect(isValidPattern('')).toBe(false);
    expect(isValidPattern('   ')).toBe(false);
    expect(isValidPattern('!keep.js')).toBe(false);
  });

  it('rejects a leading # (a gitignore comment that would never match)', () => {
    expect(isValidPattern('#notes')).toBe(false);
    expect(isValidPattern('  #notes')).toBe(false);
    expect(isValidPattern('\\#notes')).toBe(true);
  });

  it('accepts ordinary patterns', () => {
    expect(isValidPattern('*.map')).toBe(true);
    expect(isValidPattern('dist/')).toBe(true);
  });
});

describe('padded patterns', () => {
  it('matchSkip and countMatches use the same trimmed pattern that validation accepted', () => {
    const padded = ' *.map ';
    expect(isValidPattern(padded)).toBe(true);
    expect(matchSkip(file('a.map'), [{ pattern: padded, level: 'global' }])).not.toBeNull();
    expect(countMatches(padded, [file('a.map'), file('b.js')])).toBe(1);
  });
});
