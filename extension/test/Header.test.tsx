import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Header, type HeaderProps } from '../src/review/Header';
import type { Repo, Worktree } from '../../shared/types';

afterEach(cleanup);

describe('Header settings button', () => {
  it('opens the options page', async () => {
    const openOptionsPage = vi.fn();
    (globalThis as any).chrome = { runtime: { openOptionsPage } };
    render(
      <Header
        repos={[]} branches={null} currentRepo={null} recent={[]} summary={null} tab="files" progress={null}
        fetching={false} refreshing={false} fetchError={null} onRepo={() => {}} onBase={() => {}} onCompare={() => {}}
        onTab={() => {}} onFetch={() => {}} onRefresh={() => {}}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Settings' }));
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
  });
});

describe('Header worktrees button', () => {
  const repo = (worktrees: string[]): Repo => ({ id: '/p/a/.git', path: '/p/a', root: '/p', displayName: 'a', worktrees });
  const wt: Worktree = {
    path: '/w/f', isMain: false, branch: 'feat', head: 'a'.repeat(40), locked: false, lockReason: null, prunable: false,
    missing: false, ahead: 1, behind: 0, changedFiles: 0, lastCommitTime: 1,
  };
  const props = (over: Partial<HeaderProps>): HeaderProps => ({
    repos: [], branches: null, currentRepo: null, recent: [], summary: null, tab: 'commits', progress: null,
    fetching: false, refreshing: false, fetchError: null, onRepo: () => {}, onBase: () => {}, onCompare: () => {},
    onTab: () => {}, onFetch: () => {}, onRefresh: () => {}, ...over,
  });
  beforeEach(() => {
    (globalThis as any).chrome = { runtime: {}, storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {}, removeListener: () => {} } } };
  });

  it('shows a Worktrees button with the linked worktree count', () => {
    render(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: true, worktrees: [wt] })} />);
    const b = screen.getByRole('button', { name: 'Worktrees (1)' });
    expect(b.textContent).toContain('1');
  });

  it('counts the loaded linked worktrees once listed, not the page-load scan', () => {
    const main: Worktree = { ...wt, path: '/p/a', isMain: true, branch: 'main' };
    const second: Worktree = { ...wt, path: '/w/g', branch: 'other' };
    const { rerender } = render(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: true, worktrees: null })} />);
    expect(screen.getByRole('button', { name: 'Worktrees (1)' })).toBeTruthy(); // not loaded yet: the scan's count
    rerender(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: true, worktrees: [main, wt, second] })} />);
    expect(screen.getByRole('button', { name: 'Worktrees (2)' })).toBeTruthy();
    rerender(<Header {...props({ currentRepo: repo([]), worktreesSupported: true, worktrees: [main, wt] })} />);
    expect(screen.getByRole('button', { name: 'Worktrees (1)' })).toBeTruthy(); // added since the scan
    rerender(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: true, worktrees: [main] })} />);
    expect(screen.queryByRole('button', { name: /Worktrees/ })).toBeNull(); // removed since the scan
  });

  it('has no button when the repo has no linked worktrees, or the helper predates the feature', () => {
    const { rerender } = render(<Header {...props({ currentRepo: repo([]), worktreesSupported: true })} />);
    expect(screen.queryByRole('button', { name: /Worktrees/ })).toBeNull();
    rerender(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: false })} />);
    expect(screen.queryByRole('button', { name: /Worktrees/ })).toBeNull();
  });

  it('opens the panel, and a row switches compare and goes to Files changed', async () => {
    const onCompare = vi.fn();
    const onTab = vi.fn();
    render(<Header {...props({ currentRepo: repo(['/w/f']), worktreesSupported: true, worktrees: [wt], base: 'main', onCompare, onTab })} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Worktrees (1)' }));
    await user.click(screen.getByRole('button', { name: 'Review feat' }));
    expect(onCompare).toHaveBeenCalledWith('feat');
    expect(onTab).toHaveBeenCalledWith('files');
    expect(screen.queryByRole('dialog', { name: 'Worktrees' })).toBeNull();
  });
});
