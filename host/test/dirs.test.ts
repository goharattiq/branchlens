import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listDirs } from '../src/dirs';
import { createHandlers } from '../src/methods';

let base: string;
let home: string;
let outside: string;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'bl-dirs-')));
  home = join(base, 'home');
  outside = join(base, 'outside');
  mkdirSync(home);
  mkdirSync(join(outside, 'secret'), { recursive: true });
  for (const d of ['projects', 'prototypes', 'Photos', '.config', '.cache', 'docs']) mkdirSync(join(home, d));
  writeFileSync(join(home, 'profile.txt'), 'x');
  // many matching subfolders
  for (let i = 0; i < 120; i++) mkdirSync(join(home, 'docs', `d${String(i).padStart(3, '0')}`));
  // symlinks
  symlinkSync(outside, join(home, 'out'));
  symlinkSync(join(home, 'projects'), join(home, 'linkdir'));
  symlinkSync(join(home, 'profile.txt'), join(home, 'linkfile'));
  symlinkSync(join(home, 'nonexistent'), join(home, 'linkbroken'));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('listDirs', () => {
  it("lists matching directories as absolute paths, not files", () => {
    const r = listDirs('~/pro', home);
    expect(r.dirs).toEqual([join(home, 'projects'), join(home, 'prototypes')]);
    expect(r.home).toBe(home);
  });

  it('hides dot-folders unless the partial starts with a dot', () => {
    expect(listDirs('~/', home).dirs).not.toContain(join(home, '.config'));
    expect(listDirs('~/', home).dirs).toContain(join(home, 'projects'));
    expect(listDirs('~/.c', home).dirs).toEqual([join(home, '.cache'), join(home, '.config')]);
  });

  it('matches case-insensitively', () => {
    expect(listDirs('~/PRO', home).dirs).toEqual([join(home, 'projects'), join(home, 'prototypes')]);
    expect(listDirs('~/pho', home).dirs).toEqual([join(home, 'Photos')]);
  });

  it('caps at 50 results, sorted', () => {
    const r = listDirs('~/docs/', home);
    expect(r.dirs).toHaveLength(50);
    expect(r.dirs[0]).toBe(join(home, 'docs', 'd000'));
    expect(r.dirs[49]).toBe(join(home, 'docs', 'd049'));
    expect(r.dirs).toEqual([...r.dirs].sort());
  });

  it('accepts an absolute path inside home and a bare ~', () => {
    expect(listDirs(`${home}/pro`, home).dirs).toEqual([join(home, 'projects'), join(home, 'prototypes')]);
    expect(listDirs('~', home).dirs).toEqual([]);
  });

  it('suggests nothing outside home', () => {
    expect(listDirs('/etc/', home).dirs).toEqual([]);
    expect(listDirs('/', home).dirs).toEqual([]);
    expect(listDirs(`${base}/`, home).dirs).toEqual([]);
    expect(listDirs(`${home}/../outside/`, home).dirs).toEqual([]);
  });

  it('suggests nothing through a symlink that leaves home', () => {
    expect(listDirs('~/out/', home).dirs).toEqual([]);
    expect(listDirs('~/out/se', home).dirs).toEqual([]);
  });

  it('lists a symlink to a directory inside home, but not to a file, outside home, or broken', () => {
    const dirs = listDirs('~/l', home).dirs;
    expect(dirs).toEqual([join(home, 'linkdir')]);
    expect(listDirs('~/o', home).dirs).toEqual([]);
  });

  it('returns nothing for missing parents, relative prefixes, or an empty prefix', () => {
    expect(listDirs('~/nope/x', home).dirs).toEqual([]);
    expect(listDirs('projects/', home).dirs).toEqual([]);
    expect(listDirs('', home).dirs).toEqual([]);
    expect(listDirs('~/pro', join(base, 'missing-home')).dirs).toEqual([]);
    expect(listDirs('~/pro\0x', home).dirs).toEqual([]);
  });

  it('keeps the typed parent spelling', () => {
    expect(listDirs('~/linkdir/', home).dirs).toEqual([]);
    mkdirSync(join(home, 'projects', 'alpha'), { recursive: true });
    expect(listDirs('~/linkdir/a', home).dirs).toEqual([join(home, 'linkdir', 'alpha')]);
  });
});

describe('listDirs dot segments and symlink + ..', () => {
  it('never lists through a symlink followed by ..', () => {
    const deep = join(outside, 'deep', 'er');
    mkdirSync(deep, { recursive: true });
    symlinkSync(deep, join(home, 'deeplink'));
    mkdirSync(join(home, 'a', 'b'), { recursive: true });
    symlinkSync(deep, join(home, 'a', 'b', 'link'));
    expect(listDirs(`${home}/deeplink/../`, home).dirs).toEqual([]);
    expect(listDirs(`${home}/deeplink/../d`, home).dirs).toEqual([]);
    expect(listDirs(`${home}/a/b/link/../../../`, home).dirs).toEqual([]);
    expect(listDirs('~/deeplink/../', home).dirs).toEqual([]);
    expect(listDirs('~/out/../', home).dirs).toEqual([]);
  });

  it('rejects any . or .. directory segment, even harmless ones', () => {
    expect(listDirs(`${home}/./pro`, home).dirs).toEqual([]);
    expect(listDirs(`${home}/projects/../pro`, home).dirs).toEqual([]);
    expect(listDirs('~/./pro', home).dirs).toEqual([]);
  });

  it('a case-variant of the home path leaks nothing', () => {
    // On a case-insensitive filesystem (macOS default) the variant resolves to home and may list its folders;
    // on a case-sensitive one it does not exist. Either way every result stays under home.
    const variant = `${home.slice(0, home.length - 'home'.length)}HOME/`;
    const dirs = listDirs(`${variant}pro`, home).dirs;
    for (const d of dirs) expect(d.toLowerCase().startsWith(home.toLowerCase() + '/')).toBe(true);
    expect(listDirs(`${base.toUpperCase()}/outside/`, home).dirs).toEqual([]);
  });
});

describe('listDirs home boundary', () => {
  it('suggests nothing when home resolves to the filesystem root', () => {
    expect(listDirs('/', '/').dirs).toEqual([]);
    expect(listDirs('/e', '/').dirs).toEqual([]);
    expect(listDirs('~/', '/').dirs).toEqual([]);
    expect(listDirs('/', '/').home).toBe('/');
  });

  it('never resolves a typed parent that is not textually under home', () => {
    const spy = vi.spyOn(realpathSync, 'native');
    try {
      expect(listDirs('/net/somehost/x', home).dirs).toEqual([]);
      expect(listDirs('/etc/', home).dirs).toEqual([]);
      expect(listDirs(`${base}/outside/`, home).dirs).toEqual([]);
      expect(listDirs(`${home}-sibling/`, home).dirs).toEqual([]);
      const resolved = spy.mock.calls.map((c) => String(c[0]));
      expect(resolved.every((p) => p === home)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('still resolves a parent under home', () => {
    const spy = vi.spyOn(realpathSync, 'native');
    try {
      expect(listDirs('~/pro', home).dirs).toHaveLength(2);
      expect(spy.mock.calls.some((c) => String(c[0]).startsWith(`${home}/`))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('listDirs RPC', () => {
  it('rejects a non-string prefix and a NUL byte', async () => {
    const h = createHandlers({ configFile: join(base, 'config.json') });
    await expect(h.listDirs({ prefix: 123 })).rejects.toMatchObject({ code: 'BAD_PARAMS' });
    await expect(h.listDirs({})).rejects.toMatchObject({ code: 'BAD_PARAMS' });
    await expect(h.listDirs({ prefix: 'a\0b' })).rejects.toMatchObject({ code: 'BAD_PARAMS' });
    await expect(h.listDirs(null)).rejects.toMatchObject({ code: 'BAD_PARAMS' });
  });

  it('answers with a result shape for an empty prefix', async () => {
    const h = createHandlers({ configFile: join(base, 'config.json') });
    const r = (await h.listDirs({ prefix: '' })) as { dirs: string[]; home: string };
    expect(r.dirs).toEqual([]);
    expect(typeof r.home).toBe('string');
  });
});
