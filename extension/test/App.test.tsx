import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchList, CompareSummary, Repo } from '../../shared/types';
import { viewedKey } from '../src/lib/viewed';

const host = vi.hoisted(() => ({
  call: vi.fn(),
  status: null as string | null,
  onStatus: vi.fn(),
}));

vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return {
    ...actual,
    hostClient: {
      call: (...a: unknown[]) => host.call(...a),
      onStatus: (cb: (s: string) => void) => host.onStatus(cb),
      getStatus: () => host.status,
    },
  };
});

import { App } from '../src/review/App';
import { RpcError } from '../src/lib/hostClient';
import { __resetHostInfo } from '../src/lib/helperInfo';

const NOW = Math.floor(Date.now() / 1000);

const repoA: Repo = { id: '/p/alpha/.git', path: '/p/alpha', root: '/p', displayName: 'alpha', worktrees: [] };
const repoB: Repo = { id: '/p/beta/.git', path: '/p/beta', root: '/p', displayName: 'beta', worktrees: [] };

const br = (name: string, extra: Partial<{ age: number; wt: string | null }> = {}) => ({
  name, kind: name.startsWith('origin/') ? ('remote' as const) : ('local' as const),
  lastCommitTime: NOW - (extra.age ?? 7200), worktreePath: extra.wt ?? null,
});

const branchesA: BranchList = {
  branches: [br('feature/TXT-1'), br('main'), br('origin/develop'), br('origin/main', { age: 3 * 86400 }), br('wip', { wt: '/w/wip' })],
  current: 'feature/TXT-1', originHead: 'origin/develop',
};
const branchesB: BranchList = {
  branches: [br('beta-feature'), br('origin/main'), br('origin/release')],
  current: 'beta-feature', originHead: 'origin/main',
};

const fileChange = (path: string, a: number | null, d: number | null) => ({
  path, oldPath: null, status: 'M' as const, additions: a, deletions: d, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40),
});
const commit = (sha: string) => ({
  sha, parents: ['p'], subject: 's', body: '', authorName: 'me', authorTime: NOW, isMerge: false,
});
const summary3: CompareSummary = {
  mergeBase: 'm'.repeat(40), baseSha: 'b'.repeat(40), compareSha: 'c'.repeat(40),
  commits: [commit('1'), commit('2'), commit('3')],
  files: [fileChange('a', 10, 2), fileChange('b', 20, 5), fileChange('c', 5, 5), fileChange('img.png', null, null), fileChange('d', 5, 0)],
};

type Handler = (params: any) => unknown;
let handlers: Record<string, Handler>;
let data: Record<string, unknown>;

function installChrome(initial: Record<string, unknown> = {}) {
  data = { ...initial };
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
    addRoot: () => ['/p'],
    discoverRepos: () => [repoA, repoB],
    listBranches: ({ repo }) => (repo === repoA.id ? branchesA : branchesB),
    compareSummary: () => summary3,
    fetch: () => ({ ok: true }),
    // Diff bodies are not under test here; they just stay in their loading state.
    fileDiff: () => new Promise(() => {}),
    ...over,
  };
  host.call.mockImplementation(async (method: string, params: unknown) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected host call ${method}`);
    return h(params);
  });
}

const calls = (method: string) => host.call.mock.calls.filter((c) => c[0] === method);
const SUMMARY = '3 commits · 5 files changed · +40 −12';
const lastRepoState = () => (data.repoState as any) ?? {};

beforeEach(() => {
  __resetHostInfo();
  host.call.mockReset();
  host.onStatus.mockReset();
  host.onStatus.mockImplementation((cb: (s: string) => void) => {
    if (host.status) cb(host.status);
    return () => {};
  });
  host.status = 'connected';
  history.replaceState(null, '', '/');
  installChrome({ repoCache: { repos: [repoA, repoB], scannedAt: 1 } });
  setupHost();
});
afterEach(cleanup);

const pickerButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}:`) });

describe('App: setup screens', () => {
  const notFound = () => { throw new RpcError('GIT_FAILED', 'Native host unavailable: Specified native messaging host not found.'); };

  it('shows a one-line install command to copy when the host is not installed', async () => {
    host.status = 'notInstalled';
    handlers.getRoots = notFound;
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<App />);
    expect(await screen.findByText(/^curl .*install\/get\.sh \| bash$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy install command' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^curl -fsSL https:\/\/\S+\/install\/get\.sh \| bash$/)));
  });

  it('connects by itself when the user returns to the tab after installing the helper', async () => {
    host.status = 'notInstalled';
    handlers.getRoots = notFound;
    let report!: (s: string) => void;
    host.onStatus.mockImplementation((cb: (s: string) => void) => { report = cb; cb('notInstalled'); return () => {}; });
    render(<App />);
    await screen.findByText(/get\.sh \| bash/);
    handlers.getRoots = () => { report('connected'); return ['/p']; };
    fireEvent.focus(window);
    await screen.findByText(SUMMARY);
  });

  it('checks for the helper again on demand and stays on the setup screen while it is missing', async () => {
    host.status = 'notInstalled';
    handlers.getRoots = notFound;
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(calls('getRoots').length).toBe(2));
    expect(screen.getByText(/get\.sh \| bash/)).toBeTruthy();
  });

  it('shows Connecting while nothing is known', async () => {
    let resolve!: (v: string[]) => void;
    handlers.getRoots = () => new Promise<string[]>((r) => { resolve = r; });
    host.status = null;
    render(<App />);
    expect(screen.getByText('Connecting to the git helper…')).toBeTruthy();
    resolve(['/p']);
    await screen.findByText(SUMMARY);
  });

  it('shows a retryable error when the host cannot be reached for another reason', async () => {
    host.status = 'disconnected';
    let fail = true;
    handlers.getRoots = () => {
      if (fail) throw new RpcError('GIT_FAILED', 'Native host unavailable: Native host has exited.');
      return ['/p'];
    };
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/Native host has exited/)).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText(SUMMARY);
  });

  it('asks for a projects folder when there are no roots, then adds it and scans', async () => {
    handlers.getRoots = () => [];
    handlers.addRoot = () => ['/Users/me/projects'];
    handlers.discoverRepos = () => [];
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Add your projects folder')).toBeTruthy();
    await user.type(screen.getByRole('textbox'), '~/projects');
    await user.click(screen.getByRole('button', { name: 'Add folder' }));
    await waitFor(() => expect(calls('addRoot')).toEqual([['addRoot', { path: '~/projects' }]]));
    await waitFor(() => expect(calls('discoverRepos').length).toBeGreaterThan(0));
    expect(await screen.findByText(/No git repositories found/)).toBeTruthy();
  });

  it('completes the first-run folder with the helper and adds the highlighted suggestion', async () => {
    handlers.getRoots = () => [];
    handlers.addRoot = () => ['/Users/me/projects'];
    handlers.discoverRepos = () => [];
    handlers.hostInfo = () => ({ version: '0.3.0', gitVersion: '2.50.1', supportsListDirs: true });
    handlers.listDirs = () => ({ dirs: ['/Users/me/projects'], home: '/Users/me' });
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Add your projects folder')).toBeTruthy();
    await user.type(await screen.findByRole('combobox', { name: 'Projects folder path' }), '~/pro');
    await screen.findByRole('option', { name: '~/projects' });
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(calls('addRoot')).toEqual([['addRoot', { path: '~/projects' }]]));
    await waitFor(() => expect(calls('discoverRepos').length).toBeGreaterThan(0));
  });

  it('shows the host error when adding the folder fails', async () => {
    handlers.getRoots = () => [];
    handlers.addRoot = () => { throw new RpcError('BAD_PARAMS', 'Not a directory: /nope'); };
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByRole('textbox'), '/nope');
    await user.click(screen.getByRole('button', { name: 'Add folder' }));
    expect(await screen.findByText(/Not a directory: \/nope/)).toBeTruthy();
    expect(screen.getByText('Add your projects folder')).toBeTruthy();
  });
});

describe('App: header and defaults', () => {
  it('shows repo, smart-default base and compare, and the summary line', async () => {
    render(<App />);
    expect(await screen.findByText(SUMMARY)).toBeTruthy();
    expect(pickerButton('Repo').textContent).toContain('alpha');
    expect(pickerButton('Base').textContent).toContain('origin/develop');
    expect(pickerButton('Compare').textContent).toContain('feature/TXT-1');
    expect(screen.getByRole('tab', { name: /Commits \(3\)/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Files changed \(5\)/ })).toBeTruthy();
    expect(calls('compareSummary')[0][1]).toEqual({ repo: repoA.id, base: 'origin/develop', compare: 'feature/TXT-1' });
  });

  it('renders cached repos immediately and rediscovers in the background, updating the cache', async () => {
    const repoC: Repo = { ...repoB, id: '/p/gamma/.git', path: '/p/gamma', displayName: 'gamma' };
    handlers.discoverRepos = () => [repoA, repoC];
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await waitFor(() => expect((data.repoCache as any).repos.map((r: Repo) => r.displayName)).toEqual(['alpha', 'gamma']));
    await user.click(pickerButton('Repo'));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['alpha', 'gamma']);
  });

  it('lists branches with relative age and worktree hints', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(pickerButton('Base'));
    const opts = screen.getAllByRole('option').map((o) => o.textContent);
    expect(opts).toContain('origin/main3d ago');
    expect(opts).toContain('wip2h ago · worktree');
  });

  it('hides hidden repos from the picker', async () => {
    installChrome({
      repoCache: { repos: [repoA, repoB], scannedAt: 1 },
      hiddenRepos: [repoA.id],
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(pickerButton('Repo').textContent).toContain('beta');
    await user.click(pickerButton('Repo'));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['beta']);
  });

  it('orders the repo picker by lastOpened descending, ties in discovery order', async () => {
    const repoC: Repo = { ...repoB, id: '/p/gamma/.git', path: '/p/gamma', displayName: 'gamma' };
    const repoD: Repo = { ...repoB, id: '/p/delta/.git', path: '/p/delta', displayName: 'delta' };
    handlers.discoverRepos = () => [repoA, repoB, repoC, repoD];
    installChrome({
      repoCache: { repos: [repoA, repoB, repoC, repoD], scannedAt: 1 },
      repoState: {
        [repoC.id]: { recentBranches: [], lastOpened: 500 },
        [repoB.id]: { recentBranches: [], lastOpened: 100 },
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(pickerButton('Repo'));
    // gamma (500), beta (100) were opened before; alpha/delta never, so they keep discovery order.
    // The page just opened gamma, which stays on top.
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['gamma', 'beta', 'alpha', 'delta']);
  });

  it('opens the most recently used repo', async () => {
    installChrome({
      repoCache: { repos: [repoA, repoB], scannedAt: 1 },
      repoState: { [repoB.id]: { recentBranches: [], lastOpened: 500 }, [repoA.id]: { recentBranches: [], lastOpened: 100 } },
    });
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(pickerButton('Repo').textContent).toContain('beta');
  });

  it('labels a detached HEAD compare', async () => {
    handlers.listBranches = () => ({ ...branchesA, current: null });
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(pickerButton('Compare').textContent).toContain('detached HEAD');
    expect(calls('compareSummary')[0][1]).toMatchObject({ compare: 'HEAD' });
  });

  it('shows the progress slot only when progress is known', async () => {
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(screen.queryByText(/viewed$/)).toBeNull();
  });
});

describe('App: selection, persistence and URL', () => {
  it('restores per-repo base/compare when switching repos and back', async () => {
    installChrome({
      repoCache: { repos: [repoA, repoB], scannedAt: 1 },
      repoState: {
        [repoA.id]: { recentBranches: [], lastOpened: 900 },
        [repoB.id]: { base: 'origin/release', compare: 'beta-feature', recentBranches: [], lastOpened: 100 },
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(pickerButton('Repo').textContent).toContain('alpha');
    // choose a non-default base in A so we can see it restored
    await user.click(pickerButton('Base'));
    await user.click(screen.getByRole('option', { name: /^origin\/main/ }));
    await waitFor(() => expect(pickerButton('Base').textContent).toContain('origin/main'));

    await user.click(pickerButton('Repo'));
    await user.click(screen.getByRole('option', { name: 'beta' }));
    await waitFor(() => expect(pickerButton('Base').textContent).toContain('origin/release'));
    expect(pickerButton('Compare').textContent).toContain('beta-feature');

    await user.click(pickerButton('Repo'));
    await user.click(screen.getByRole('option', { name: 'alpha' }));
    await waitFor(() => expect(pickerButton('Base').textContent).toContain('origin/main'));
    expect(pickerButton('Compare').textContent).toContain('feature/TXT-1');
  });

  it('records the selection in repoState with recents and lastOpened, and in the URL', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(pickerButton('Base'));
    await user.click(screen.getByRole('option', { name: /^main/ }));
    await waitFor(() => expect(lastRepoState()[repoA.id]?.base).toBe('main'));
    const st = lastRepoState()[repoA.id];
    expect(st.compare).toBe('feature/TXT-1');
    expect(st.recentBranches.slice(0, 2)).toEqual(['main', 'feature/TXT-1']);
    expect(st.lastOpened).toBeGreaterThan(0);
    const q = new URLSearchParams(location.search);
    expect(q.get('repo')).toBe(repoA.id);
    expect(q.get('base')).toBe('main');
    expect(q.get('compare')).toBe('feature/TXT-1');
  });

  it('caps recent branches at 8', async () => {
    const many = Array.from({ length: 12 }, (_, i) => br(`b${i}`));
    handlers.listBranches = () => ({ branches: [...many, br('main')], current: 'main', originHead: null });
    installChrome({
      repoCache: { repos: [repoA], scannedAt: 1 },
      repoState: { [repoA.id]: { base: 'b0', compare: 'main', recentBranches: many.map((b) => b.name), lastOpened: 1 } },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(pickerButton('Base'));
    await user.click(screen.getByRole('option', { name: /^b5/ }));
    await waitFor(() => expect(lastRepoState()[repoA.id].base).toBe('b5'));
    expect(lastRepoState()[repoA.id].recentBranches).toHaveLength(8);
    expect(lastRepoState()[repoA.id].recentBranches[0]).toBe('b5');
  });

  it('URL values win over saved repoState when valid, and invalid ones fall back', async () => {
    installChrome({
      repoCache: { repos: [repoA, repoB], scannedAt: 1 },
      repoState: { [repoA.id]: { base: 'origin/develop', compare: 'wip', recentBranches: [], lastOpened: 1 } },
    });
    history.replaceState(null, '', `/?repo=${encodeURIComponent(repoA.id)}&base=main&compare=deleted-branch&tab=files`);
    render(<App />);
    await screen.findByText(SUMMARY);
    // The mock answers compareSummary for any refs, so the summary can show before the invalid compare is repaired.
    await waitFor(() => expect(pickerButton('Compare').textContent).toContain('wip'));
    expect(pickerButton('Base').textContent).toContain('main');
    expect(new URLSearchParams(location.search).get('tab')).toBe('files');
  });

  it('opens on the Files tab by default and switches tabs, keeping the tab in the URL', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('files');
    expect(new URLSearchParams(location.search).get('tab')).toBe('files');
    await user.click(screen.getByRole('tab', { name: /Commits \(3\)/ }));
    expect(new URLSearchParams(location.search).get('tab')).toBe('commits');
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('commits');
    await user.click(screen.getByRole('tab', { name: /Files changed/ }));
    expect(screen.getByTestId('tab-body').getAttribute('data-tab')).toBe('files');
  });

  it('renders the files from the summary and shows viewed progress in the header', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(await screen.findByTestId('card-a')).toBeTruthy();
    expect(await screen.findByText('0/5 viewed')).toBeTruthy();
    await user.click(within(screen.getByTestId('card-a')).getByRole('checkbox', { name: 'Viewed' }));
    expect(await screen.findByText('1/5 viewed')).toBeTruthy();
    expect((data.viewed as Record<string, string>)[viewedKey(repoA.id, 'origin/develop', 'feature/TXT-1', 'a')]).toBe('2'.repeat(40));
    await user.click(screen.getByRole('tab', { name: /Commits \(3\)/ }));
    expect(screen.queryByText(/\/5 viewed/)).toBeNull();
  });

  it('prunes viewed marks for branches that no longer exist', async () => {
    const keep = viewedKey(repoA.id, 'origin/develop', 'feature/TXT-1', 'a.ts');
    const drop = viewedKey(repoA.id, 'origin/develop', 'long-gone', 'a.ts');
    const other = viewedKey(repoB.id, 'x', 'y', 'a.ts');
    installChrome({
      repoCache: { repos: [repoA, repoB], scannedAt: 1 },
      viewed: { [keep]: 'sha1', [drop]: 'sha2', [other]: 'sha3' },
    });
    render(<App />);
    await screen.findByText(SUMMARY);
    await waitFor(() => expect(Object.keys(data.viewed as object).sort()).toEqual([keep, other].sort()));
  });

  it('ignores a stale summary that arrives after the selection changed', async () => {
    const slow = { resolve: (_: CompareSummary) => {} };
    const fast: CompareSummary = { ...summary3, commits: [commit('9')], files: [fileChange('z', 1, 1)] };
    handlers.compareSummary = ({ base }) =>
      base === 'origin/develop'
        ? new Promise<CompareSummary>((r) => { slow.resolve = r; })
        : fast;
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(1));
    await user.click(pickerButton('Base'));
    await user.click(screen.getByRole('option', { name: /^main/ }));
    await screen.findByText('1 commit · 1 file changed · +1 −1');
    slow.resolve(summary3);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(SUMMARY)).toBeNull();
    expect(screen.getByText('1 commit · 1 file changed · +1 −1')).toBeTruthy();
  });
});

describe('App: edge states and errors', () => {
  it('shows nothing-to-review for zero commits', async () => {
    handlers.compareSummary = () => ({ ...summary3, commits: [], files: [] });
    render(<App />);
    expect(await screen.findByText("Nothing to review — this branch has no commits that aren't on base.")).toBeTruthy();
  });

  it('shows nothing-to-review when base equals compare without asking the host', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(pickerButton('Base'));
    await user.click(screen.getByRole('option', { name: /^feature\/TXT-1/ }));
    expect(await screen.findByText("Nothing to review — this branch has no commits that aren't on base.")).toBeTruthy();
    expect(calls('compareSummary')).toHaveLength(1);
  });

  it('asks for a base when none can be chosen', async () => {
    handlers.listBranches = () => ({ branches: [br('main')], current: 'main', originHead: null });
    render(<App />);
    expect(await screen.findByText(/Pick a base branch/)).toBeTruthy();
    expect(calls('compareSummary')).toHaveLength(0);
  });

  it('explains unrelated histories', async () => {
    handlers.compareSummary = () => { throw new RpcError('NO_MERGE_BASE', 'no merge base'); };
    render(<App />);
    expect(await screen.findByText('These branches share no history.')).toBeTruthy();
  });

  it('REPO_NOT_FOUND shows Rescan, which rediscovers repos (Review Focus 5)', async () => {
    handlers.listBranches = () => { throw new RpcError('REPO_NOT_FOUND', 'gone'); };
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Repo not found')).toBeTruthy();
    await waitFor(() => expect(calls('discoverRepos').length).toBeGreaterThanOrEqual(1));
    const before = calls('discoverRepos').length;
    await user.click(screen.getByRole('button', { name: 'Rescan' }));
    await waitFor(() => expect(calls('discoverRepos').length).toBe(before + 1));
  });

  it('REPO_NOT_FOUND: Rescan drops the stale repo when it is gone, and the page recovers', async () => {
    handlers.listBranches = ({ repo }) => {
      if (repo === repoA.id) throw new RpcError('REPO_NOT_FOUND', 'gone');
      return branchesB;
    };
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Repo not found')).toBeTruthy();
    await waitFor(() => expect(calls('discoverRepos').length).toBeGreaterThanOrEqual(1));
    handlers.discoverRepos = () => [repoB];
    await user.click(screen.getByRole('button', { name: 'Rescan' }));
    expect(await screen.findByText(SUMMARY)).toBeTruthy();
    expect(screen.queryByText('Repo not found')).toBeNull();
    expect(pickerButton('Repo').textContent).toContain('beta');
    expect(new URLSearchParams(location.search).get('repo')).toBe(repoB.id);
  });

  it('explains a repo outside the project folders', async () => {
    handlers.listBranches = () => { throw new RpcError('NOT_IN_ROOTS', 'Repository is outside the configured roots: /x'); };
    render(<App />);
    expect(await screen.findByText('This repo is outside your project folders. Add its folder in Settings.')).toBeTruthy();
  });

  it('explains a branch that no longer exists', async () => {
    handlers.compareSummary = () => { throw new RpcError('BAD_REF', 'Unknown or invalid ref: gone'); };
    render(<App />);
    expect(await screen.findByText('Branch not found — pick another branch.')).toBeTruthy();
  });

  it('shows other host errors verbatim', async () => {
    handlers.compareSummary = () => { throw new RpcError('GIT_FAILED', 'fatal: bad object'); };
    render(<App />);
    expect(await screen.findByText(/fatal: bad object/)).toBeTruthy();
  });
});

describe('App: fetch', () => {
  it('fetches the current repo then reloads the summary', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(calls('compareSummary')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(2));
    expect(calls('fetch')).toEqual([['fetch', { repo: repoA.id }]]);
    expect(calls('listBranches')).toHaveLength(2);
    await screen.findByText(SUMMARY);
  });

  it("shows git's message and a hint when fetch fails, keeping the review", async () => {
    handlers.fetch = () => { throw new RpcError('GIT_FAILED', 'fatal: could not read Username'); };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(screen.getByRole('button', { name: 'Fetch' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/fatal: could not read Username/)).toBeTruthy();
    expect(within(alert).getByText(/Try running git fetch in a terminal\./)).toBeTruthy();
    expect(screen.getByText(SUMMARY)).toBeTruthy();
    // Local refs are still re-read after a failed fetch.
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(2));
    expect(calls('listBranches')).toHaveLength(2);
    expect(screen.getByRole('alert')).toBe(alert);
  });
});

describe('App: refresh', () => {
  let visibility: DocumentVisibilityState = 'visible';
  beforeEach(() => {
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  afterEach(() => {
    delete (document as any).visibilityState;
    vi.restoreAllMocks();
  });
  const becomeVisible = (state: DocumentVisibilityState = 'visible') => {
    visibility = state;
    fireEvent(document, new Event('visibilitychange'));
  };

  it('reloads branches and the comparison when the page becomes visible again, at most once per 2 s', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    render(<App />);
    await screen.findByText(SUMMARY);
    expect(calls('compareSummary')).toHaveLength(1);
    expect(calls('listBranches')).toHaveLength(1);

    becomeVisible('hidden');
    await new Promise((r) => setTimeout(r, 20));
    expect(calls('compareSummary')).toHaveLength(1);

    becomeVisible();
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(2));
    expect(calls('listBranches')).toHaveLength(2);

    now += 1500;
    becomeVisible();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls('compareSummary')).toHaveLength(2);

    now += 1000;
    becomeVisible();
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(3));
    expect(calls('fetch')).toHaveLength(0);
    expect(screen.getByText(SUMMARY)).toBeTruthy();
  });

  it('has a Refresh button that reloads without fetching and keeps the selection and the review on screen', async () => {
    handlers.commitRangeSummary = () => ({ files: [fileChange('a', 1, 1)], from: 'f'.repeat(40), to: '2' });
    history.replaceState(null, '', `/?repo=${encodeURIComponent(repoA.id)}&base=origin/develop&compare=feature/TXT-1&tab=files&commits=2`);
    let answer!: (s: CompareSummary) => void;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await screen.findByText(/Showing changes from 1 commit/);
    handlers.compareSummary = () => new Promise<CompareSummary>((r) => { answer = r; });
    const search = location.search;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(2));
    // While the reload is in flight the old review stays up (no "Loading…" flash).
    expect(screen.getByText(SUMMARY)).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    answer({ ...summary3, commits: [commit('0'), ...summary3.commits] });
    expect(await screen.findByText('4 commits · 5 files changed · +40 −12')).toBeTruthy();
    expect(screen.getByText(/Showing changes from 1 commit/)).toBeTruthy();
    expect(calls('listBranches')).toHaveLength(2);
    expect(calls('fetch')).toHaveLength(0);
    expect(location.search).toBe(search);
  });
});

describe('App: GitHub hand-off', () => {
  const withRemote: Repo = { ...repoB, remotes: ['git@github.com:acme/beta-app.git'] };

  it('opens the repo whose remote matches, with the local refs, and drops the hand-off from the URL', async () => {
    handlers.discoverRepos = () => [repoA, withRemote];
    history.replaceState(null, '', '/?gh=acme/beta-app&ghBase=release&ghCompare=beta-feature');
    render(<App />);
    await waitFor(() => expect(pickerButton('Repo').getAttribute('aria-label')).toBe('Repo: beta'));
    await waitFor(() => expect(pickerButton('Base').getAttribute('aria-label')).toBe('Base: origin/release'));
    expect(pickerButton('Compare').getAttribute('aria-label')).toBe('Compare: beta-feature');
    await waitFor(() => expect(location.search).not.toContain('gh='));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says which branch it could not find, and lets the defaults fill in', async () => {
    handlers.discoverRepos = () => [repoA, withRemote];
    history.replaceState(null, '', '/?gh=acme/beta-app&ghBase=main&ghCompare=gone');
    render(<App />);
    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('Branch gone not found locally.');
    await waitFor(() => expect(pickerButton('Compare').getAttribute('aria-label')).toBe('Compare: beta-feature'));
    expect(pickerButton('Base').getAttribute('aria-label')).toBe('Base: origin/main');
  });

  it('reports a repository it cannot find and keeps the usual repo', async () => {
    history.replaceState(null, '', '/?gh=acme/elsewhere&ghBase=main');
    const user = userEvent.setup();
    render(<App />);
    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('No local repository matches acme/elsewhere');
    await screen.findByText(SUMMARY);
    await user.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('App: worktrees', () => {
  const repoW: Repo = { ...repoA, worktrees: ['/w/wip'] };
  const wtRow = {
    path: '/w/wip', isMain: false, branch: 'wip', head: 'a'.repeat(40), locked: false, lockReason: null, prunable: false,
    missing: false, ahead: 2, behind: 0, changedFiles: 1, lastCommitTime: NOW - 7200,
  };
  const withWorktrees = (flag: boolean) => {
    installChrome({ repoCache: { repos: [repoW, repoB], scannedAt: 1 } });
    setupHost({
      discoverRepos: () => [repoW, repoB],
      hostInfo: () => ({ version: '0.2.0', gitVersion: '2.50.1', supportsRemergeDiff: true, ...(flag ? { supportsWorktrees: true } : {}) }),
      listWorktrees: () => [wtRow],
    });
    history.replaceState(null, '', `/?repo=${encodeURIComponent(repoA.id)}&base=origin/develop&compare=feature/TXT-1&tab=commits`);
  };

  it('loads worktrees with the branches, shows the badge, and opening the panel does not refetch', async () => {
    withWorktrees(true);
    const user = userEvent.setup();
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Worktrees (1)' });
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(1));
    expect(calls('listWorktrees')[0][1]).toEqual({ repo: repoA.id, base: 'origin/develop' });
    await user.click(button);
    expect(await screen.findByText('↑2 ↓0')).toBeTruthy();
    expect(calls('listWorktrees')).toHaveLength(1);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(2));
  });

  it('a row switches compare to the branch and shows Files changed', async () => {
    withWorktrees(true);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Worktrees (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Review wip' }));
    await waitFor(() => expect(location.search).toContain('compare=wip'));
    expect(location.search).toContain('tab=files');
  });

  it('Fetch also reloads the worktrees', async () => {
    withWorktrees(true);
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(2));
    expect(calls('fetch')).toHaveLength(1);
  });

  it('selecting a detached worktree row keeps compare on its sha', async () => {
    withWorktrees(true);
    const sha = 'd'.repeat(40);
    handlers.listWorktrees = () => [{ ...wtRow, path: '/w/old', branch: null, head: sha }];
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Worktrees (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Review (detached ddddddd)' }));
    await waitFor(() => expect(location.search).toContain(`compare=${sha}`));
    await waitFor(() => expect(calls('compareSummary').some((c) => c[1].compare === sha)).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(location.search).toContain(`compare=${sha}`);
    expect(location.search).toContain('tab=files');
  });

  it('with no resolvable base, lists worktrees without a base and the panel shows rows', async () => {
    withWorktrees(true);
    // Only one branch: nothing to be a base.
    handlers.listBranches = () => ({ branches: [br('solo')], current: 'solo', originHead: null });
    history.replaceState(null, '', `/?repo=${encodeURIComponent(repoA.id)}&tab=commits`);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Worktrees (1)' }));
    expect(await screen.findByText('/w/wip')).toBeTruthy();
    expect(calls('listWorktrees')).toHaveLength(1);
    expect(calls('listWorktrees')[0][1]).toEqual({ repo: repoA.id });
  });

  it('refetches worktrees when the base changes', async () => {
    withWorktrees(true);
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(1));
    await user.click(pickerButton('Base'));
    await user.click(await screen.findByRole('option', { name: /^main/ }));
    await waitFor(() => expect(calls('listWorktrees')).toHaveLength(2));
    expect(calls('listWorktrees')[1][1]).toEqual({ repo: repoA.id, base: 'main' });
  });

  it('with a helper that lacks supportsWorktrees there is no button and no listWorktrees call', async () => {
    withWorktrees(false);
    render(<App />);
    await screen.findByText(SUMMARY);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /Worktrees/ })).toBeNull();
    expect(calls('listWorktrees')).toHaveLength(0);
  });

  it('a failing listWorktrees leaves the page alone and is shown in the panel', async () => {
    withWorktrees(true);
    handlers.listWorktrees = () => { throw new RpcError('GIT_FAILED', 'worktree list failed'); };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(SUMMARY);
    await user.click(await screen.findByRole('button', { name: 'Worktrees (1)' }));
    expect((await screen.findByRole('alert')).textContent).toContain('worktree list failed');
  });
});
