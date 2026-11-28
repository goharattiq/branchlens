import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandHome, isInsideRoots, loadConfig, saveConfig } from '../src/config';

let tmp: string;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lbr-config-')));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('loadConfig / saveConfig', () => {
  it('returns defaults when the file is missing', () => {
    expect(loadConfig(join(tmp, 'nope.json'))).toEqual({ roots: [], gitPath: 'git' });
  });

  it('round-trips and leaves no temp files behind', () => {
    const file = join(tmp, 'sub', 'config.json');
    const cfg = { roots: ['/a', '/b'], gitPath: '/usr/bin/git' };
    saveConfig(file, cfg);
    expect(loadConfig(file)).toEqual(cfg);
    expect(readdirSync(join(tmp, 'sub'))).toEqual(['config.json']);
  });

  it('fills defaults for missing fields', () => {
    const file = join(tmp, 'config.json');
    writeFileSync(file, JSON.stringify({ roots: ['/a'] }));
    expect(loadConfig(file)).toEqual({ roots: ['/a'], gitPath: 'git' });
  });

  it('throws on corrupt JSON rather than silently resetting', () => {
    const file = join(tmp, 'config.json');
    writeFileSync(file, '{ not json');
    expect(() => loadConfig(file)).toThrow();
  });
});

describe('expandHome', () => {
  it('expands a leading ~/', () => {
    expect(expandHome('~/p')).toBe(`${homedir()}/p`);
    expect(expandHome('~')).toBe(homedir());
  });
  it('leaves other paths alone', () => {
    expect(expandHome('/x/~/y')).toBe('/x/~/y');
    expect(expandHome('~other/p')).toBe('~other/p');
  });
});

describe('isInsideRoots', () => {
  it('accepts the root itself and its children', () => {
    mkdirSync(join(tmp, 'root', 'child'), { recursive: true });
    expect(isInsideRoots(join(tmp, 'root'), [join(tmp, 'root')])).toBe(true);
    expect(isInsideRoots(join(tmp, 'root', 'child'), [join(tmp, 'root')])).toBe(true);
  });

  it('rejects dot-dot escapes', () => {
    mkdirSync(join(tmp, 'x'));
    mkdirSync(join(tmp, 'etc'));
    expect(isInsideRoots(join(tmp, 'x', '..', 'etc'), [join(tmp, 'x')])).toBe(false);
  });

  it('rejects a sibling that merely shares a name prefix', () => {
    mkdirSync(join(tmp, 'root'));
    mkdirSync(join(tmp, 'root2'));
    expect(isInsideRoots(join(tmp, 'root2'), [join(tmp, 'root')])).toBe(false);
  });

  it('rejects a symlink inside the root that points outside', () => {
    mkdirSync(join(tmp, 'root'));
    mkdirSync(join(tmp, 'outside'));
    symlinkSync(join(tmp, 'outside'), join(tmp, 'root', 'link'));
    expect(isInsideRoots(join(tmp, 'root', 'link'), [join(tmp, 'root')])).toBe(false);
  });

  it('is false for nonexistent paths and ignores nonexistent roots', () => {
    mkdirSync(join(tmp, 'root'));
    expect(isInsideRoots(join(tmp, 'root', 'missing'), [join(tmp, 'root')])).toBe(false);
    expect(isInsideRoots(join(tmp, 'root'), [join(tmp, 'gone'), join(tmp, 'root')])).toBe(true);
    expect(isInsideRoots(join(tmp, 'root'), [])).toBe(false);
  });

  it('fails closed on empty or relative roots (never the process cwd)', () => {
    const cwdReal = realpathSync(process.cwd());
    for (const roots of [[''], ['.'], ['relative/dir'], ['..']]) {
      expect(isInsideRoots(cwdReal, roots)).toBe(false);
      expect(isInsideRoots(tmp, roots)).toBe(false);
    }
  });

  it('ignores invalid roots but still honours a real one in the same list', () => {
    mkdirSync(join(tmp, 'root'));
    expect(isInsideRoots(join(tmp, 'root'), ['', '.', join(tmp, 'root')])).toBe(true);
  });
});
