import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchList, CompareSummary, FileChange, Repo, Worktree } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn(), status: 'connected' as string | null, onStatus: vi.fn() }));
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
import { DiffCard } from '../src/review/DiffCard';
import { DiffView, __clearDiffCache } from '../src/review/DiffView';
import { formatSummary } from '../src/review/Header';
import { ReviewEnvContext } from '../src/review/ReviewEnv';
import { RpcError } from '../src/lib/hostClient';
import { __resetHostInfo } from '../src/lib/helperInfo';

const NOW = Math.floor(Date.now() / 1000);
const REPO = '/p/alpha/.git';
const WT = '/Users/me/wt/x';
const MB = 'm'.repeat(40);
const CS = 'c'.repeat(40);
const ZERO = '0'.repeat(40);

const repo: Repo = { id: REPO, path: '/p/alpha', root: '/p', displayName: 'alpha', worktrees: [WT] };
const br = (name: string, wt: string | null = null) => ({ name, kind: 'local' as const, lastCommitTime: NOW - 60, worktreePath: wt });
const branches: BranchList = { branches: [br('main'), br('feature', WT)], current: 'main', originHead: null };
const wtRow = (over: Partial<Worktree> = {}): Worktree => ({
  path: WT, isMain: false, branch: 'feature', head: CS, locked: false, lockReason: null, prunable: false,
  missing: false, ahead: 1, behind: 0, changedFiles: 3, lastCommitTime: NOW - 60, ...over,
});

const fc = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 1, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40), ...over,
});
const commit = { sha: CS, parents: ['p'], subject: 's', body: '', authorName: 'me', authorTime: NOW, isMerge: false };
const committed: CompareSummary = { mergeBase: MB, baseSha: 'b'.repeat(40), compareSha: CS, commits: [commit], files: [fc('committed.ts')] };
const withDisk: CompareSummary = {
  ...committed, worktreePath: WT,
  files: [fc('committed.ts'), fc('edited.ts', { uncommitted: 'modified', newBlob: '3'.repeat(40) }), fc('new.ts', { status: 'A', uncommitted: 'untracked' })],
};

type Handler = (params: any) => unknown;
let handlers: Record<string, Handler>;
let data: Record<string, unknown>;
const calls = (m: string) => host.call.mock.calls.filter((c) => c[0] === m);
const KEY = JSON.stringify([REPO, 'feature']);

function setup(opts: { include?: boolean; supports?: boolean } = {}) {
  data = { repoCache: { repos: [repo], scannedAt: 1 }, ...(opts.include ? { includeUncommitted: { [KEY]: true } } : {}) };
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (k: string) => (k in data ? { [k]: structuredClone(data[k]) } : {}),
        set: async (items: Record<string, unknown>) => { Object.assign(data, structuredClone(items)); },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
  };
  handlers = {
    getRoots: () => ['/p'],
    discoverRepos: () => [repo],
    hostInfo: () => ({ version: '0.3.0', gitVersion: '2.50.1', supportsRemergeDiff: true, ...(opts.supports === false ? {} : { supportsWorktrees: true }) }),
    listBranches: () => branches,
    listWorktrees: () => [wtRow({ path: '/p/alpha', isMain: true, branch: 'main', changedFiles: 9 }), wtRow()],
    compareSummary: (p) => (p.worktreePath ? withDisk : committed),
    fileDiff: () => new Promise(() => {}),
  };
  host.call.mockImplementation(async (method: string, params: unknown) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected host call ${method}`);
    return h(params);
  });
  history.replaceState(null, '', `/?repo=${encodeURIComponent(REPO)}&base=main&compare=feature&tab=files`);
}

beforeEach(() => {
  __resetHostInfo();
  __clearDiffCache();
  host.call.mockReset();
  host.onStatus.mockReset();
  host.onStatus.mockImplementation((cb: (s: string) => void) => { cb('connected'); return () => {}; });
});
afterEach(cleanup);

describe('uncommitted: page', () => {
  it('offers the banner, remembers the choice, and the next compareSummary carries worktreePath', async () => {
    setup();
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(`3 files in ${WT} have uncommitted changes.`)).toBeTruthy();
    // Switch off: no request carries worktreePath (an older helper sees the same requests as before).
    expect(host.call.mock.calls.some((c) => c[1] && 'worktreePath' in (c[1] as object))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Include them' }));
    await waitFor(() => expect((data.includeUncommitted as any)?.[KEY]).toBe(true));
    await waitFor(() => expect(calls('compareSummary').at(-1)![1].worktreePath).toBe(WT));
    expect(await screen.findByText('Uncommitted changes included')).toBeTruthy();
    expect(await screen.findByText('3 files changed', { exact: false })).toBeTruthy();
  });

  it('Hide them turns it off again', async () => {
    setup({ include: true });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Hide them' }));
    await waitFor(() => expect((data.includeUncommitted as any)[KEY]).toBe(false));
    await waitFor(() => expect(calls('compareSummary').at(-1)![1].worktreePath).toBeUndefined());
    expect(await screen.findByText(`3 files in ${WT} have uncommitted changes.`)).toBeTruthy();
  });

  it('with the switch already on, the first compareSummary already carries worktreePath', async () => {
    setup({ include: true });
    render(<App />);
    await screen.findByText('Uncommitted changes included');
    expect(calls('compareSummary')).toHaveLength(1);
    expect(calls('compareSummary')[0][1]).toEqual({ repo: REPO, base: 'main', compare: 'feature', worktreePath: WT });
  });

  it('falls back to committed-only with a message when the worktree no longer has compare (BAD_PARAMS)', async () => {
    setup({ include: true });
    handlers.compareSummary = (p) => {
      if (p.worktreePath) throw new RpcError('BAD_PARAMS', 'worktree HEAD is not feature');
      return committed;
    };
    render(<App />);
    expect(await screen.findByText('That worktree no longer has feature checked out.')).toBeTruthy();
    expect(await screen.findByTestId('card-committed.ts')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('any other error from the worktree summary also falls back, says why, and Hide clears the flag', async () => {
    setup({ include: true });
    handlers.compareSummary = (p) => {
      if (p.worktreePath) throw new RpcError('TIMEOUT', 'git status took too long');
      return committed;
    };
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText("Couldn't read uncommitted changes: git status took too long")).toBeTruthy();
    expect(await screen.findByTestId('card-committed.ts')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Hide them' }));
    await waitFor(() => expect((data.includeUncommitted as any)[KEY]).toBe(false));
  });

  it('after a fallback, a focus refresh does not retry the worktree (one summary call, not two)', async () => {
    setup({ include: true });
    handlers.compareSummary = (p) => {
      if (p.worktreePath) throw new RpcError('BAD_PARAMS', 'worktree HEAD is not feature');
      return committed;
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('That worktree no longer has feature checked out.');
    const before = calls('compareSummary').length;
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(calls('compareSummary').length).toBe(before + 1));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls('compareSummary')).toHaveLength(before + 1);
    expect(calls('compareSummary').at(-1)![1].worktreePath).toBeUndefined();
    expect(screen.getByText('That worktree no longer has feature checked out.')).toBeTruthy();
    // An explicit Refresh does try the worktree again.
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(calls('compareSummary').some((c, i) => i >= before + 1 && c[1].worktreePath === WT)).toBe(true));
  });

  it('Include them after a fallback and Hide them tries the worktree again', async () => {
    setup({ include: true });
    handlers.compareSummary = (p) => {
      if (p.worktreePath) throw new RpcError('BAD_PARAMS', 'worktree HEAD is not feature');
      return committed;
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('That worktree no longer has feature checked out.');
    await user.click(screen.getByRole('button', { name: 'Hide them' }));
    const include = await screen.findByRole('button', { name: 'Include them' });
    const before = calls('compareSummary').length;
    await user.click(include);
    await waitFor(() => expect(calls('compareSummary').slice(before).some((c) => c[1].worktreePath === WT)).toBe(true));
  });

  it('offers no Include button when the worktree has more than 3,000 changed files', async () => {
    setup();
    handlers.listWorktrees = () => [wtRow({ path: '/p/alpha', isMain: true, branch: 'main', changedFiles: 9 }), wtRow({ changedFiles: 3001 })];
    render(<App />);
    expect(await screen.findByText('3001 files have uncommitted changes — too many to include')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Include them' })).toBeNull();
    cleanup();

    setup();
    handlers.listWorktrees = () => [wtRow({ changedFiles: 3000 })];
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Include them' })).toBeTruthy();
  });

  it('skips a focus or visibility refresh while a summary request is still in flight', async () => {
    setup({ include: true });
    let finish: (s: CompareSummary) => void = () => {};
    handlers.compareSummary = () => new Promise<CompareSummary>((res) => { finish = res; });
    render(<App />);
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(1));
    fireEvent(window, new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls('compareSummary')).toHaveLength(1);
    finish(withDisk);
    await screen.findByText('Uncommitted changes included');
    handlers.compareSummary = () => withDisk;
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(calls('compareSummary')).toHaveLength(2));
  });

  it('asks for card diffs and file content at the summary compareSha, so a commit after load is caught', async () => {
    setup({ include: true });
    render(<App />);
    await screen.findByTestId('card-edited.ts');
    await waitFor(() => expect(calls('fileDiff').some((c) => c[1].path === 'edited.ts')).toBe(true));
    const edited = calls('fileDiff').find((c) => c[1].path === 'edited.ts')![1];
    expect(edited).toMatchObject({ to: 'WORKTREE', worktreePath: WT, compare: CS });
    expect(calls('compareSummary').at(-1)![1]).toMatchObject({ compare: 'feature', worktreePath: WT });
  });

  it('re-reads the summary on window focus only while the switch is on', async () => {
    setup();
    render(<App />);
    await screen.findByText(`3 files in ${WT} have uncommitted changes.`);
    const before = calls('compareSummary').length;
    fireEvent(window, new Event('focus'));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls('compareSummary')).toHaveLength(before);
    cleanup();

    setup({ include: true });
    render(<App />);
    await screen.findByText('Uncommitted changes included');
    const on = calls('compareSummary').length;
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(calls('compareSummary').length).toBe(on + 1));
    expect(calls('compareSummary').at(-1)![1].worktreePath).toBe(WT);
  });

  it('shows no banner when the helper lacks supportsWorktrees, even with the switch stored on', async () => {
    setup({ supports: false, include: true });
    render(<App />);
    await screen.findByTestId('card-committed.ts');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/have uncommitted changes/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Include them' })).toBeNull();
    expect(host.call.mock.calls.some((c) => c[1] && 'worktreePath' in (c[1] as object))).toBe(false);
  });

  it('a vanished file (status M, all-zero newBlob) renders without a Viewed tick', async () => {
    setup({ include: true });
    handlers.compareSummary = () => ({ ...withDisk, files: [fc('gone.ts', { uncommitted: 'modified', newBlob: ZERO })] });
    render(<App />);
    const card = await screen.findByTestId('card-gone.ts');
    expect(within(card).queryByRole('checkbox', { name: /Viewed/ })).toBeNull();
  });

  it('labels uncommitted files in the tree', async () => {
    setup({ include: true });
    render(<App />);
    const tree = await screen.findByRole('navigation', { name: 'File tree' });
    const row = await within(tree).findByText('edited.ts');
    expect(row.closest('button')!.textContent).toContain('Uncommitted');
    expect(within(tree).getByText('new.ts').closest('button')!.textContent).toContain('Untracked');
  });
});

describe('uncommitted: formatSummary', () => {
  it('appends · N uncommitted', () => {
    expect(formatSummary(withDisk)).toMatch(/ · 2 uncommitted$/);
    expect(formatSummary(committed)).not.toMatch(/uncommitted/);
  });
});

describe('uncommitted: cards', () => {
  const DIFF = { kind: 'diff', text: '@@ -1 +1 @@\n-a\n+b\n', nextChunk: null };
  const refresh = vi.fn();
  function cardHost(over: Record<string, Handler> = {}) {
    const hs: Record<string, Handler> = { fileDiff: () => DIFF, ...over };
    host.call.mockImplementation(async (method: string, params: unknown) => {
      const h = hs[method];
      if (!h) throw new Error(`unexpected host call ${method}`);
      return h(params);
    });
  }
  const card = (file: FileChange) => (
    <ReviewEnvContext.Provider value={{ checkout: null, refresh }}>
      <DiffCard
        file={file} from={MB} to={CS} repoId={REPO} mode="unified" skippedBy={null} viewedState="unviewed"
        onToggleViewed={() => {}} expanded onToggleExpanded={() => {}} registerRef={() => {}}
        worktree={{ path: WT, compare: 'feature' }}
      />
    </ReviewEnvContext.Provider>
  );

  it('a modified card is labelled Uncommitted; the switch moves from to compareSha, to stays WORKTREE', async () => {
    cardHost();
    const user = userEvent.setup();
    render(card(fc('a.ts', { uncommitted: 'modified' })));
    expect(screen.getByText('Uncommitted')).toBeTruthy();
    const sw = screen.getByRole('switch', { name: 'Show only uncommitted' }) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(1));
    expect(calls('fileDiff')[0][1]).toEqual({ repo: REPO, from: MB, to: 'WORKTREE', path: 'a.ts', worktreePath: WT, compare: 'feature' });
    await user.click(sw);
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(2));
    expect(calls('fileDiff')[1][1]).toMatchObject({ from: CS, to: 'WORKTREE', worktreePath: WT, compare: 'feature' });
  });

  it('a reverted card is labelled Reverted with the switch already on', async () => {
    cardHost();
    render(card(fc('a.ts', { uncommitted: 'reverted' })));
    expect(screen.getByText('Reverted')).toBeTruthy();
    expect((screen.getByRole('switch', { name: 'Show only uncommitted' }) as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(1));
    expect(calls('fileDiff')[0][1]).toMatchObject({ from: CS, to: 'WORKTREE' });
  });

  it('an untracked card sends untracked: true and has no switch', async () => {
    cardHost();
    render(card(fc('n.ts', { status: 'A', uncommitted: 'untracked' })));
    expect(screen.getByText('Untracked')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(1));
    expect(calls('fileDiff')[0][1]).toMatchObject({ from: MB, to: 'WORKTREE', untracked: true, worktreePath: WT });
  });

  it('a committed-only file in a worktree summary keeps to = compareSha', async () => {
    cardHost();
    render(card(fc('c.ts')));
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(1));
    expect(calls('fileDiff')[0][1]).toEqual({ repo: REPO, from: MB, to: CS, path: 'c.ts' });
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('the same file with a new newBlob after a refresh fetches again (no stale cache)', async () => {
    cardHost();
    const r = render(card(fc('a.ts', { uncommitted: 'modified' })));
    await screen.findByText('@@ -1 +1 @@');
    r.rerender(card(fc('a.ts', { uncommitted: 'modified', newBlob: '9'.repeat(40) })));
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(2));
  });

  it('BAD_PARAMS from a WORKTREE fileDiff shows "This worktree changed — Refresh", wired to refresh', async () => {
    refresh.mockReset();
    cardHost({ fileDiff: () => { throw new RpcError('BAD_PARAMS', 'worktree moved on'); } });
    const user = userEvent.setup();
    render(card(fc('a.ts', { uncommitted: 'modified' })));
    const note = await screen.findByText(/This worktree changed/);
    expect(note.closest('.diff-note')!.textContent).toBe('This worktree changed — Refresh');
    await user.click(within(note.closest('.diff-note') as HTMLElement).getByRole('button', { name: 'Refresh' }));
    expect(refresh).toHaveBeenCalledTimes(1);
    // The card retries too, so it recovers even when the refresh brings the same newBlob back.
    await waitFor(() => expect(calls('fileDiff')).toHaveLength(2));
  });

  it('BAD_PARAMS from fileContent while expanding keeps the diff and says so in the expand controls', async () => {
    refresh.mockReset();
    const GAP = ['@@ -1,2 +1,2 @@', ' a', '-b', '+c', '@@ -20,2 +20,2 @@', ' d', '-e', '+f', ''].join('\n');
    cardHost({
      fileDiff: () => ({ kind: 'diff', text: GAP, nextChunk: null }),
      fileContent: () => { throw new RpcError('BAD_PARAMS', 'worktree moved on'); },
    });
    const user = userEvent.setup();
    render(card(fc('a.ts', { uncommitted: 'modified' })));
    await screen.findByText('@@ -1,2 +1,2 @@');
    await user.click(screen.getAllByRole('button', { name: /expand/i })[0]);
    const msg = await screen.findByText(/This worktree changed/);
    expect(msg.closest('td')!.textContent).toBe('This worktree changed — Refresh');
    expect(screen.getByText('@@ -1,2 +1,2 @@')).toBeTruthy();
    await user.click(within(msg.closest('td') as HTMLElement).getByRole('button', { name: 'Refresh' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('expanding context reads the file from disk, and again after an on-disk edit (new newBlob)', async () => {
    const GAP = ['@@ -1,2 +1,2 @@', ' a', '-b', '+c', '@@ -20,2 +20,2 @@', ' d', '-e', '+f', ''].join('\n');
    const content = Array.from({ length: 25 }, (_, i) => `line${i + 1}`).join('\n') + '\n';
    cardHost({ fileDiff: () => ({ kind: 'diff', text: GAP, nextChunk: null }), fileContent: () => ({ text: content }) });
    const user = userEvent.setup();
    const props = { repoId: REPO, from: MB, to: CS, mode: 'unified' as const, worktree: { path: WT, compare: 'feature' } };
    const r = render(<DiffView {...props} file={fc('a.ts', { uncommitted: 'modified' })} />);
    await screen.findByText('@@ -1,2 +1,2 @@');
    await user.click(screen.getAllByRole('button', { name: /expand/i })[0]);
    await screen.findByText('line5');
    expect(calls('fileContent')).toHaveLength(1);
    expect(calls('fileContent')[0][1]).toEqual({ repo: REPO, rev: 'WORKTREE', path: 'a.ts', worktreePath: WT, compare: 'feature' });
    r.rerender(<DiffView {...props} file={fc('a.ts', { uncommitted: 'modified', newBlob: '9'.repeat(40) })} />);
    await screen.findByText('@@ -1,2 +1,2 @@');
    await user.click(screen.getAllByRole('button', { name: /expand/i })[0]);
    await waitFor(() => expect(calls('fileContent')).toHaveLength(2));
  });
});
