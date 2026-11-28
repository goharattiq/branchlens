import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchList, Commit, CompareSummary, FileChange, Repo } from '../../shared/types';
import { viewedKey } from '../src/lib/viewed';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return {
    ...actual,
    hostClient: {
      call: (...a: unknown[]) => host.call(...a),
      onStatus: (cb: (s: string) => void) => { cb('connected'); return () => {}; },
      getStatus: () => 'connected',
    },
  };
});

import { App } from '../src/review/App';
import { __clearDiffCache } from '../src/review/DiffView';
import { MERGE_HINT } from '../src/lib/commitSelection';

const NOW = Math.floor(Date.now() / 1000);
const repo: Repo = { id: '/p/alpha/.git', path: '/p/alpha', root: '/p', displayName: 'alpha', worktrees: [] };
const branches: BranchList = {
  branches: [
    { name: 'feature', kind: 'local', lastCommitTime: NOW, worktreePath: null },
    { name: 'main', kind: 'local', lastCommitTime: NOW, worktreePath: null },
  ],
  current: 'feature', originHead: null,
};

const sha = (s: string) => s.padEnd(40, '0');
const commit = (s: string, over: Partial<Commit> = {}): Commit => ({
  sha: sha(s), parents: [sha('p')], subject: `subject ${s}`, body: '', authorName: 'Ada', authorTime: NOW - 7200,
  isMerge: false, ...over,
});
const file = (path: string, blob = '2'): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 1, oldBlob: '1'.repeat(40), newBlob: blob.repeat(40),
});

// Newest first, a straight first-parent chain (the merge's second parent is off the list).
const c5 = commit('c5', { parents: [sha('a4')] });
const m4 = commit('a4', { subject: 'Merge develop into feature', isMerge: true, parents: [sha('c3'), sha('y')] });
const c3 = commit('c3', { body: 'The long explanation.\nSecond line.', parents: [sha('c2')] });
const c2 = commit('c2', { parents: [sha('c1')] });
const c1 = commit('c1', { subject: '<b>bold</b> subject' });
const summary: CompareSummary = {
  mergeBase: sha('mb'), baseSha: sha('b'), compareSha: sha('cc'),
  commits: [c5, m4, c3, c2, c1],
  files: [file('a.ts'), file('b.ts')],
};

type Handler = (p: any) => unknown;
let handlers: Record<string, Handler>;
let data: Record<string, unknown>;
const calls = (m: string) => host.call.mock.calls.filter((c) => c[0] === m);

function installChrome(initial: Record<string, unknown> = {}) {
  data = { repoCache: { repos: [repo], scannedAt: 1 }, ...initial };
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
        set: async (items: Record<string, unknown>) => { Object.assign(data, structuredClone(items)); },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
  };
}

function setupHost(over: Record<string, Handler> = {}) {
  handlers = {
    getRoots: () => ['/p'],
    discoverRepos: () => [repo],
    listBranches: () => branches,
    compareSummary: () => summary,
    commitRangeSummary: ({ fromCommit, toCommit }) => ({
      files: [file('only-in-commit.ts')], from: `${fromCommit}^`, to: toCommit,
    }),
    mergeCommitDiff: () => ({ files: [] }),
    fileDiff: () => new Promise(() => {}),
    ...over,
  };
  host.call.mockImplementation(async (method: string, params: unknown) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected host call ${method}`);
    return h(params);
  });
}

function open(query = '') {
  history.replaceState(null, '', `/?repo=${encodeURIComponent(repo.id)}&base=main&compare=feature${query}`);
  return render(<App />);
}
const row = (subject: string | RegExp) => screen.getByText(subject).closest('[role="option"]') as HTMLElement;
const urlCommits = () => new URLSearchParams(location.search).get('commits');

beforeEach(() => {
  host.call.mockReset();
  __clearDiffCache();
  installChrome();
  setupHost();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Commits tab: list', () => {
  it('shows subject, author, relative time and a 7-char SHA per commit, newest first', async () => {
    open('&tab=commits');
    await screen.findByText('subject c5');
    const r = row('subject c5');
    expect(within(r).getByText('Ada')).toBeTruthy();
    expect(within(r).getByText('2h ago')).toBeTruthy();
    expect(within(r).getByRole('button', { name: /c500000/ }).textContent).toBe("c500000");
    const subjects = screen.getAllByRole('option').map((o) => within(o).getByTestId('commit-subject').textContent);
    expect(subjects).toEqual(['subject c5', 'Merge develop into feature', 'subject c3', 'subject c2', '<b>bold</b> subject']);
  });

  it('renders commit text as text, never markup', async () => {
    const { container } = open('&tab=commits');
    await screen.findByText('<b>bold</b> subject');
    expect(container.querySelector('b')).toBeNull();
  });

  it('copies the full SHA when the short SHA is clicked, without selecting the commit', async () => {
    const user = userEvent.setup(); // installs its own clipboard stub, so spy afterwards
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    open('&tab=commits');
    await screen.findByText('subject c5');
    await user.click(within(row('subject c5')).getByRole('button', { name: /c500000/ }));
    expect(write).toHaveBeenCalledWith(c5.sha);
    expect(await within(row('subject c5')).findByText('Copied')).toBeTruthy();
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('commits');
    expect(urlCommits()).toBeNull();
  });

  it('survives a missing clipboard', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    open('&tab=commits');
    await screen.findByText('subject c5');
    await user.click(within(row('subject c5')).getByRole('button', { name: /c500000/ }));
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('commits');
  });

  it('expands the body only for commits that have one', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c3');
    expect(within(row('subject c5')).queryByRole('button', { name: 'Show full message' })).toBeNull();
    expect(screen.queryByText(/The long explanation/)).toBeNull();
    await user.click(within(row('subject c3')).getByRole('button', { name: 'Show full message' }));
    expect(screen.getByText(/The long explanation/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide full message' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('commits');
  });

  it('tags merge commits', async () => {
    open('&tab=commits');
    await screen.findByText('subject c5');
    const m = row('Merge develop into feature');
    expect(m.getAttribute('data-merge')).toBe('true');
    expect(within(m).getByText('merge')).toBeTruthy();
    expect(row('subject c5').getAttribute('data-merge')).toBeNull();
  });
});

describe('Commits tab: selection', () => {
  it('clicking a commit switches to Files, writes commits= and shows the single-commit banner', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c2');
    await user.click(screen.getByText('subject c2'));
    await screen.findByTestId('card-only-in-commit.ts');
    expect(urlCommits()).toBe(c2.sha);
    expect(new URLSearchParams(location.search).get('tab')).toBe('files');
    expect(calls('commitRangeSummary')[0][1]).toEqual({ repo: repo.id, fromCommit: c2.sha, toCommit: c2.sha });
    const banner = screen.getByRole('status');
    expect(banner.textContent).toBe('Showing changes from 1 commit · Show all changes');
    // The diff is fetched with the endpoints the host resolved.
    await waitFor(() => expect(calls('fileDiff')[0][1]).toMatchObject({ from: `${c2.sha}^`, to: c2.sha }));
  });

  it('shift-click selects a contiguous range with a "from N commits" banner', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c3');
    await user.click(screen.getByText('subject c2'));
    await screen.findByTestId('card-only-in-commit.ts');
    await user.click(screen.getByRole('button', { name: /Commits/ }));
    expect(row('subject c2').getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('subject c3'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Showing changes from 2 commits · Show all changes'));
    expect(urlCommits()).toBe(`${c3.sha},${c2.sha}`);
    expect(calls('commitRangeSummary').at(-1)![1]).toEqual({ repo: repo.id, fromCommit: c2.sha, toCommit: c3.sha });
  });

  it('a range stops at a merge and the hint stays under the banner until the next click', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c3');
    await user.click(screen.getByText('<b>bold</b> subject'));
    await screen.findByTestId('card-only-in-commit.ts');
    await user.click(screen.getByRole('button', { name: /Commits/ }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('subject c5'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Showing changes from 3 commits · Show all changes'));
    expect(urlCommits()).toBe(`${c3.sha},${c2.sha},${c1.sha}`);
    expect(screen.getByText(MERGE_HINT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Commits/ }));
    await user.click(screen.getByText('subject c2'));
    await screen.findByText('Showing changes from 1 commit ·');
    expect(screen.queryByText(MERGE_HINT)).toBeNull();
  });

  it('shift-click on a merge keeps the selection and the Commits tab, and shows the hint', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c3');
    await user.click(screen.getByText('subject c3'));
    await screen.findByTestId('card-only-in-commit.ts');
    await user.click(screen.getByRole('button', { name: /Commits/ }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('Merge develop into feature'));
    await user.keyboard('{/Shift}');
    expect(screen.getByText(MERGE_HINT)).toBeTruthy();
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('commits');
    expect(urlCommits()).toBe(c3.sha);
  });

  it('a clean merge says so and shows no files', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('Merge develop into feature');
    await user.click(screen.getByText('Merge develop into feature'));
    expect(await screen.findByText('Clean merge — no changes of your own in this commit.')).toBeTruthy();
    expect(calls('mergeCommitDiff')[0][1]).toEqual({ repo: repo.id, commit: m4.sha });
    expect(screen.getByRole('status').textContent).toBe('Showing changes you made while merging · Show all changes');
    expect(screen.queryByRole('group', { name: 'Diff layout' })).toBeNull();
    expect(urlCommits()).toBe(m4.sha);
  });

  it('a merge with its own changes lists them and loads each diff via mergeCommitDiff', async () => {
    handlers.mergeCommitDiff = (p) => (p.path
      ? { kind: 'diff', text: '@@ -1,1 +1,1 @@\n-a\n+b\n', nextChunk: null }
      : { files: [file('conflict.ts')] });
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('Merge develop into feature');
    await user.click(screen.getByText('Merge develop into feature'));
    await screen.findByTestId('card-conflict.ts');
    await waitFor(() => expect(calls('mergeCommitDiff').some((c) => c[1].path === 'conflict.ts')).toBe(true));
  });

  it('"Show all changes" resets to the whole branch and clears commits=', async () => {
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c2');
    await user.click(screen.getByText('subject c2'));
    await screen.findByTestId('card-only-in-commit.ts');
    await user.click(screen.getByRole('button', { name: 'Show all changes' }));
    await screen.findByTestId('card-a.ts');
    expect(urlCommits()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('restores a selection from the URL, and falls back to all for unknown SHAs', async () => {
    open(`&tab=files&commits=${c2.sha}`);
    await screen.findByTestId('card-only-in-commit.ts');
    expect(screen.getByRole('status').textContent).toBe('Showing changes from 1 commit · Show all changes');
    cleanup();
    open('&tab=files&commits=deadbeef');
    await screen.findByTestId('card-a.ts');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows Loading while the commit changes are in flight, and an error with Retry', async () => {
    let attempt = 0;
    handlers.commitRangeSummary = () => {
      attempt++;
      if (attempt === 1) throw new Error('boom');
      return { files: [file('ok.ts')], from: 'f', to: 't' };
    };
    const user = userEvent.setup();
    open(`&tab=files&commits=${c2.sha}`);
    expect(await screen.findByText("Couldn't load changes: boom")).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByTestId('card-ok.ts');
  });

  it('drops a stale response when the selection changes mid-flight', async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    handlers.commitRangeSummary = ({ toCommit }) => new Promise((r) => { pending[toCommit] = r; });
    const user = userEvent.setup();
    open('&tab=commits');
    await screen.findByText('subject c2');
    await user.click(screen.getByText('subject c2'));
    await screen.findByText('Loading…');
    await user.click(screen.getByRole('button', { name: /Commits/ }));
    await user.click(screen.getByText('subject c3'));
    await waitFor(() => expect(pending[c3.sha]).toBeTruthy());
    pending[c3.sha]({ files: [file('from-c3.ts')], from: 'f', to: 't' });
    await screen.findByTestId('card-from-c3.ts');
    pending[c2.sha]({ files: [file('from-c2.ts')], from: 'f', to: 't' });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('card-from-c2.ts')).toBeNull();
    expect(screen.getByTestId('card-from-c3.ts')).toBeTruthy();
  });
});

describe('Commits tab: viewed state and progress in commit views', () => {
  it('reads and writes the branch-level viewed mark, hides the box for files outside the branch diff, and hides progress', async () => {
    handlers.commitRangeSummary = ({ toCommit }) => ({
      files: [file('a.ts', '2'), file('outside.ts')], from: 'f', to: toCommit,
    });
    const key = viewedKey(repo.id, 'main', 'feature', 'a.ts');
    installChrome({ viewed: { [key]: '2'.repeat(40) } });
    const user = userEvent.setup();
    open(`&tab=files&commits=${c2.sha}`);
    const a = await screen.findByTestId('card-a.ts');
    expect((within(a).getByRole('checkbox', { name: 'Viewed' }) as HTMLInputElement).checked).toBe(true);
    expect(within(screen.getByTestId('card-outside.ts')).queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/viewed$/)).toBeNull();
    await user.click(within(a).getByRole('checkbox', { name: 'Viewed' }));
    await waitFor(() => expect((data.viewed as Record<string, string>)[key]).toBeUndefined());
  });
});
