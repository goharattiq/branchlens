import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Worktree } from '../../shared/types';
import { WorktreesPanel, removeCommand } from '../src/review/WorktreesPanel';
import { supportsWorktrees } from '../src/lib/helperInfo';
import { editorFolderUrl } from '../src/lib/editor';
import { decodeUrlState } from '../src/lib/urlState';

const NOW = Math.floor(Date.now() / 1000);

const wt = (over: Partial<Worktree> = {}): Worktree => ({
  path: '/w/feature', isMain: false, branch: 'feat/tooltips', head: 'a'.repeat(40), locked: false, lockReason: null,
  prunable: false, missing: false, ahead: 2, behind: 0, changedFiles: 1, lastCommitTime: NOW - 7200, ...over,
});

const main = wt({ path: '/p/alpha', isMain: true, branch: 'main', ahead: 0, behind: 0, changedFiles: 0 });
const feature = wt();
const detached = wt({ path: '/w/old', branch: null, head: 'd'.repeat(40), ahead: null, behind: null, changedFiles: 3 });
const missing = wt({
  path: '/w/gone', branch: 'gone-branch', prunable: true, missing: true, ahead: null, behind: null, changedFiles: null, lastCommitTime: null,
});

let data: Record<string, unknown>;
let create: ReturnType<typeof vi.fn>;
beforeEach(() => {
  data = {};
  create = vi.fn();
  (globalThis as any).chrome = {
    tabs: { create },
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
        set: async (items: Record<string, unknown>) => { Object.assign(data, structuredClone(items)); },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
  };
});

/** user-event installs its own clipboard stub on setup, so spy on it afterwards. */
function setupUser() {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  return { user, write };
}
afterEach(cleanup);

const renderPanel = (worktrees: Worktree[] | null, extra: Partial<React.ComponentProps<typeof WorktreesPanel>> = {}) => {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  render(<WorktreesPanel worktrees={worktrees} error={null} repoId="/p/alpha/.git" base="main" onOpen={onOpen} onClose={onClose} {...extra} />);
  return { onOpen, onClose };
};

describe('WorktreesPanel rows', () => {
  it('renders one row per worktree with branch, ahead/behind and change count', () => {
    renderPanel([main, feature]);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('main')).toBeTruthy();
    expect(within(rows[0]).getByText('clean')).toBeTruthy();
    expect(within(rows[1]).getByText('feat/tooltips')).toBeTruthy();
    expect(within(rows[1]).getByText('↑2 ↓0')).toBeTruthy();
    expect(within(rows[1]).getByText('✎ 1')).toBeTruthy();
    expect(within(rows[1]).getByText('/w/feature')).toBeTruthy();
    expect(within(rows[1]).getByText('2h ago')).toBeTruthy();
  });

  it('shows what is loading or wrong without rows', () => {
    renderPanel(null);
    expect(screen.getByText('Loading…')).toBeTruthy();
    cleanup();
    renderPanel(null, { error: 'boom' });
    expect(screen.getByRole('alert').textContent).toContain('boom');
  });

  it('marks locked worktrees', () => {
    renderPanel([wt({ locked: true, lockReason: 'on a USB stick' })]);
    expect(screen.getByText('locked')).toBeTruthy();
  });
});

describe('WorktreesPanel actions', () => {
  it('opens a worktree on a row click and closes the panel', async () => {
    const { onOpen, onClose } = renderPanel([main, feature]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review feat/tooltips' }));
    expect(onOpen).toHaveBeenCalledWith(feature);
    expect(onClose).toHaveBeenCalled();
  });

  it('opens a detached worktree by its head sha', async () => {
    const { onOpen } = renderPanel([detached]);
    expect(screen.getByText('(detached)')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review (detached ddddddd)' }));
    expect(onOpen).toHaveBeenCalledWith(detached);
    expect(onOpen.mock.calls[0][0].head).toBe('d'.repeat(40));
  });

  it('tells detached rows apart by sha, or by path when there is no head', () => {
    renderPanel([detached, wt({ path: '/w/other', branch: null, head: 'e'.repeat(40) }), wt({ path: '/w/nohead', branch: null, head: null })]);
    expect(screen.getByRole('button', { name: 'Review (detached ddddddd)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy path of (detached eeeeeee)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy path of (detached /w/nohead)' })).toBeTruthy();
  });

  it('a missing folder is not openable and offers the prune command to copy', async () => {
    const { onOpen } = renderPanel([missing]);
    expect(screen.getByText('folder missing')).toBeTruthy();
    expect(screen.getByText('prunable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    const { user, write } = setupUser();
    await user.click(screen.getByRole('button', { name: 'Copy git worktree prune' }));
    expect(write).toHaveBeenCalledWith('git worktree prune');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('copies the full path of a worktree', async () => {
    renderPanel([feature]);
    const { user, write } = setupUser();
    await user.click(screen.getByRole('button', { name: 'Copy path of feat/tooltips' }));
    expect(write).toHaveBeenCalledWith('/w/feature');
  });

  it('opens the folder in the chosen editor, and hides the link when the editor is off', async () => {
    renderPanel([feature]);
    const link = await screen.findByRole('link', { name: 'Open feat/tooltips in VS Code' });
    expect(link.getAttribute('href')).toBe('vscode://file/w/feature');
    cleanup();
    data.prefs = { editor: 'none' };
    renderPanel([feature]);
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull());
  });
});

const createdState = () => decodeUrlState(new URL(create.mock.calls[0][0].url).search);

describe('removeCommand', () => {
  it('single-quotes the path, escaping embedded quotes', () => {
    expect(removeCommand('/a/b')).toBe("git worktree remove '/a/b'");
    expect(removeCommand("/a/it's")).toBe("git worktree remove '/a/it'\\''s'");
  });
});

describe('WorktreesPanel new tab and remove command', () => {
  it('copies the remove command of a linked row only', async () => {
    renderPanel([main, wt({ path: "/w/it's" }), missing]);
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).queryByRole('button', { name: 'Copy remove command' })).toBeNull();
    expect(within(rows[2]).queryByRole('button', { name: 'Copy remove command' })).toBeNull();
    expect(within(rows[2]).getByRole('button', { name: 'Copy git worktree prune' })).toBeTruthy();
    const { user, write } = setupUser();
    await user.click(within(rows[1]).getByRole('button', { name: 'Copy remove command' }));
    expect(write).toHaveBeenCalledWith("git worktree remove '/w/it'\\''s'");
  });

  it('opens the review in a new tab with repo, base, compare and the files tab, leaving the panel open', async () => {
    const { onOpen, onClose } = renderPanel([main, feature]);
    await userEvent.setup().click(within(screen.getAllByRole('listitem')[1]).getByRole('button', { name: 'Open review in new tab' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].active).not.toBe(false); // the explicit button may take focus
    expect(createdState()).toEqual({ repo: '/p/alpha/.git', base: 'main', compare: 'feat/tooltips', tab: 'files' });
    expect(new URL(create.mock.calls[0][0].url).pathname).toBe(location.pathname);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the head sha for a detached row, and offers no new tab for a missing one', async () => {
    renderPanel([detached, missing]);
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[1]).queryByRole('button', { name: 'Open review in new tab' })).toBeNull();
    await userEvent.setup().click(within(rows[0]).getByRole('button', { name: 'Open review in new tab' }));
    expect(createdState().compare).toBe('d'.repeat(40));
  });

  it.each([['ctrl', '{Control>}'], ['meta', '{Meta>}']])('%s-click on the row opens a new tab instead', async (_n, key) => {
    const { onOpen, onClose } = renderPanel([feature]);
    const user = userEvent.setup();
    await user.keyboard(key);
    await user.click(screen.getByRole('button', { name: 'Review feat/tooltips' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].active).toBe(false);
    expect(createdState().compare).toBe('feat/tooltips');
    expect(onOpen).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a middle click on the row opens a new tab', () => {
    const { onOpen } = renderPanel([feature]);
    fireEvent(screen.getByRole('button', { name: 'Review feat/tooltips' }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].active).toBe(false);
    expect(createdState().compare).toBe('feat/tooltips');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('describes both new buttons with their row, so identical names can be told apart', () => {
    renderPanel([feature, detached]);
    const described = (row: HTMLElement, name: string) =>
      document.getElementById(within(row).getByRole('button', { name }).getAttribute('aria-describedby') ?? '')?.textContent;
    const [a, b] = screen.getAllByRole('listitem');
    expect(described(a, 'Open review in new tab')).toBe('feat/tooltips');
    expect(described(a, 'Copy remove command')).toBe('feat/tooltips');
    expect(described(b, 'Open review in new tab')).toBe('(detached) ddddddd');
    expect(described(b, 'Copy remove command')).toBe('(detached) ddddddd');
  });

  it('falls back to window.open when there is no tabs API', async () => {
    delete (globalThis as any).chrome.tabs;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderPanel([feature]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open review in new tab' }));
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });
});

describe('capability and editor helpers', () => {
  it('counts only a helper that says so as supporting worktrees', () => {
    expect(supportsWorktrees(null)).toBe(false);
    expect(supportsWorktrees({ version: '0.1.0', gitVersion: '2.50.1', supportsRemergeDiff: true })).toBe(false);
    expect(supportsWorktrees({ version: '0.2.0', gitVersion: '2.50.1', supportsRemergeDiff: true, supportsWorktrees: true })).toBe(true);
  });

  it('builds a folder URL without a line suffix for built-in editors', () => {
    expect(editorFolderUrl('vscode', '/w/my wt/')).toBe('vscode://file/w/my%20wt');
    expect(editorFolderUrl('zed', '/w/x')).toBe('zed://file/w/x');
    expect(editorFolderUrl('custom', '/w/x', 'idea://open?file={path}&line={line}')).toBe('idea://open?file=/w/x&line=1');
    expect(editorFolderUrl('none', '/w/x')).toBeNull();
  });
});
