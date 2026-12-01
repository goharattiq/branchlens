import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../src/lib/diffParse';
import { activeChecks, BUILTIN_CHECKS, compilePattern, findingBlocks, scanHunks } from '../src/lib/preflight';

const added = (...lines: string[]) =>
  parseUnifiedDiff([`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`), ''].join('\n')).hunks;

const ids = (path: string, ...lines: string[]) => scanHunks(path, added(...lines), [...BUILTIN_CHECKS]).map((f) => f.checkId);

describe('built-in checks', () => {
  it('flag what a reviewer would', () => {
    expect(ids('a.ts', "console.log('x')")).toEqual(['console']);
    expect(ids('a.ts', 'debugger;')).toEqual(['debugger']);
    expect(ids('a.py', 'import pdb; pdb.set_trace()')).toEqual(['debugger']);
    expect(ids('a.test.ts', "it.only('x', () => {})")).toEqual(['focused-test']);
    expect(ids('a.test.ts', "fdescribe('x', () => {})")).toEqual(['focused-test']);
    expect(ids('a.test.ts', "describe.skip('x', () => {})")).toEqual(['skipped-test']);
    expect(ids('x.txt', '<<<<<<< HEAD')).toEqual(['conflict-marker']);
    expect(ids('x.txt', '>>>>>>> feature')).toEqual(['conflict-marker']);
    expect(ids('x.md', '// TODO: later')).toEqual(['todo']);
    expect(ids('x.md', 'text   ')).toEqual(['trailing-space']);
  });

  it('flag likely secrets', () => {
    for (const line of [
      'const key = "AKIAABCDEFGHIJKLMNOP";',
      '-----BEGIN RSA PRIVATE KEY-----',
      `token = "ghp_${'a'.repeat(36)}"`,
      'stripe = "sk_live_0123456789abcdefABCD"',
      'password: "hunter2hunter2"',
      'API_KEY = "abcd1234efgh5678"',
    ]) expect(ids('config.ts', line), line).toEqual(['secret']);
  });

  it('leave ordinary code alone', () => {
    expect(ids('a.ts',
      'const logger = console;', 'logger.info("x")', 'it("works", () => {})', 'const password = input.value;',
      '=======', 'const debuggerEnabled = true;', 'expect(todos).toHaveLength(0);',
    )).toEqual([]);
  });

  it('only look at code files for code-only checks', () => {
    expect(ids('README.md', "console.log('x')")).toEqual([]);
    expect(ids('notes.txt', 'debugger;')).toEqual([]);
  });

  it('only look at added lines, and report the compare-side line and the matched span', () => {
    const { hunks } = parseUnifiedDiff(['@@ -1,2 +1,2 @@', " console.log('ctx')", "-console.log('old')", "+  console.log('new')", ''].join('\n'));
    const f = scanHunks('a.js', hunks, [...BUILTIN_CHECKS]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ checkId: 'console', line: 2, range: [2, 14] });
  });
});

describe('configuration', () => {
  it('drops disabled built-ins and adds custom checks that compile', () => {
    const checks = activeChecks({
      disabled: ['todo'],
      custom: [
        { id: 'c1', label: 'Localhost', pattern: 'localhost:\\d+', severity: 'error' },
        { id: 'c2', label: 'Broken', pattern: '(', severity: 'info' },
      ],
    });
    expect(checks.some((c) => c.id === 'todo')).toBe(false);
    expect(checks.find((c) => c.id === 'c1')?.custom).toBe(true);
    expect(checks.some((c) => c.id === 'c2')).toBe(false);
    expect(scanHunks('a.ts', added('fetch("http://localhost:3000")'), checks).map((f) => f.label)).toEqual(['Localhost']);
  });

  it('honours ignore case', () => {
    const [c] = activeChecks({ disabled: BUILTIN_CHECKS.map((b) => b.id), custom: [{ id: 'x', label: 'X', pattern: 'nocommit', ignoreCase: true, severity: 'error' }] });
    expect(c.pattern.test('NOCOMMIT')).toBe(true);
  });

  it('explains a bad pattern, including one that would match every line', () => {
    expect(compilePattern('(')).toHaveProperty('error');
    expect((compilePattern('a*') as { error: string }).error).toMatch(/empty lines/);
    expect(compilePattern('  ')).toEqual({ error: 'Enter a pattern.' });
    expect(compilePattern('foo')).toBeInstanceOf(RegExp);
  });
});

describe('findingBlocks', () => {
  it('shows two lines of context and merges findings that are close together', () => {
    const hunks = added('a', "console.log(1)", 'b', 'c', "console.log(2)", 'd', 'e', 'f', 'g', 'h', "console.log(3)");
    const blocks = findingBlocks(hunks, scanHunks('a.js', hunks, [...BUILTIN_CHECKS]));
    expect(blocks.map((b) => [b.findings.map((f) => f.line), b.lines.map((l) => l.newNo)])).toEqual([
      [[2, 5], [1, 2, 3, 4, 5, 6, 7]],
      [[11], [9, 10, 11]],
    ]);
  });
});

describe('focused and skipped tests vs. method calls', () => {
  const hit = (id: string, text: string) => BUILTIN_CHECKS.find((c) => c.id === id)!.pattern.test(text);

  it('does not take a .fit( / .xit( method call for a test', () => {
    expect(hit('focused-test', 'clf.fit(X_train, y_train)')).toBe(false);
    expect(hit('focused-test', 'fitAddon.fit()')).toBe(false);
    expect(hit('skipped-test', 'obj.xit()')).toBe(false);
  });

  it('still flags the real thing', () => {
    expect(hit('focused-test', "fit('saves', () => {})")).toBe(true);
    expect(hit('focused-test', '  fdescribe("x", () => {})')).toBe(true);
    expect(hit('skipped-test', "xit('saves', () => {})")).toBe(true);
  });
});
