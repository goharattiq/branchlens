import { describe, expect, it } from 'vitest';
import type { BranchList, Repo } from '../../shared/types';
import { checkoutFor, editorUrl } from '../src/lib/editor';
import { DEFAULT_PREFS, resolvePrefs } from '../src/lib/prefs';

describe('resolvePrefs', () => {
  it('fills defaults for preferences written by an older version', () => {
    expect(resolvePrefs({ diffMode: 'split' })).toEqual({ ...DEFAULT_PREFS, diffMode: 'split' });
    expect(resolvePrefs(undefined)).toEqual(DEFAULT_PREFS);
  });

  it('drops values it does not understand rather than passing them on', () => {
    const odd = { diffMode: 'whole', editor: 'emacs', wrap: 'yes', codeSize: 40, theme: 'dark' } as never;
    expect(resolvePrefs(odd)).toEqual({ ...DEFAULT_PREFS, theme: 'dark' });
  });

  it('keeps every valid choice', () => {
    const all = {
      diffMode: 'preflight', ignoreWhitespace: true, wrap: false, showTree: false, hideViewed: true, editor: 'custom',
      editorTemplate: 'idea://open?file={path}&line={line}', codeSize: 14, githubButton: false,
      treeGroup: 'status', treeSort: 'changes',
    } as const;
    expect(resolvePrefs(all)).toEqual(all);
  });
});

describe('editorUrl', () => {
  it('builds a file URL with the line for VS Code and Cursor', () => {
    expect(editorUrl('vscode', '/Users/me/p/app', 'src/a.ts', 12)).toBe('vscode://file/Users/me/p/app/src/a.ts:12:1');
    expect(editorUrl('cursor', '/Users/me/p/app/', 'a.ts')).toBe('cursor://file/Users/me/p/app/a.ts:1:1');
  });

  it('encodes each path segment but keeps the slashes', () => {
    expect(editorUrl('vscode', '/p/my app', 'dir #1/ü?.txt', 0)).toBe('vscode://file/p/my%20app/dir%20%231/%C3%BC%3F.txt:1:1');
  });

  it('is null when turned off', () => {
    expect(editorUrl('none', '/p', 'a')).toBeNull();
  });

  it('fills a custom template, and refuses an unsafe or incomplete one', () => {
    expect(editorUrl('custom', '/p/my app', 'a.ts', 7, 'idea://open?file={path}&line={line}')).toBe('idea://open?file=/p/my%20app/a.ts&line=7');
    expect(editorUrl('custom', '/p', 'a.ts', 1, 'javascript:alert({path})')).toBeNull();
    expect(editorUrl('custom', '/p', 'a.ts', 1, 'idea://open?line={line}')).toBeNull();
    expect(editorUrl('custom', '/p', 'a.ts', 1, '')).toBeNull();
  });

  it('knows Windsurf and Zed', () => {
    expect(editorUrl('windsurf', '/p', 'a.ts', 3)).toBe('windsurf://file/p/a.ts:3:1');
    expect(editorUrl('zed', '/p', 'a.ts', 3)).toBe('zed://file/p/a.ts:3');
  });
});

describe('checkoutFor', () => {
  const repo: Repo = { id: '/p/r/.git', path: '/p/r', root: '/p', displayName: 'r', worktrees: ['/w/feat'] };
  const list: BranchList = {
    branches: [
      { name: 'feat', kind: 'local', lastCommitTime: 0, worktreePath: '/w/feat' },
      { name: 'main', kind: 'local', lastCommitTime: 0, worktreePath: null },
    ],
    current: 'main', originHead: null,
  };

  it('opens from the worktree that has the compare branch checked out', () => {
    expect(checkoutFor(repo, list, 'feat')).toBe('/w/feat');
  });

  it('falls back to the main working tree', () => {
    expect(checkoutFor(repo, list, 'main')).toBe('/p/r');
    expect(checkoutFor(repo, null, 'feat')).toBe('/p/r');
  });
});
