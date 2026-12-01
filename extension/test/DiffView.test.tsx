import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { DiffView, __clearDiffCache, type DiffViewProps } from '../src/review/DiffView';
import { RpcError } from '../src/lib/hostClient';

const REPO = '/p/alpha/.git';
const file = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path, oldPath: null, status: 'M', additions: 2, deletions: 1,
  oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40), ...over,
});

// Hunk 1 covers new lines 1-5, hunk 2 starts at new line 21, so lines 6-20 (15) are hidden between.
const SMALL_GAP = [
  'diff --git a/f.py b/f.py', '--- a/f.py', '+++ b/f.py',
  '@@ -1,4 +1,5 @@',
  ' import os',
  '-x = 1',
  '+def foo():',
  '+    return 1',
  ' a',
  ' b',
  '@@ -20,3 +21,3 @@',
  ' c',
  '-d',
  '+e',
  ' f',
  '',
].join('\n');

const BIG_GAP = [
  '@@ -1,3 +1,3 @@', ' a', '-b', '+c', ' d',
  '@@ -100,3 +100,3 @@', ' e', '-f', '+g', ' h',
  '',
].join('\n');

const content = (n: number) => Array.from({ length: n }, (_, i) => `line${i + 1}`).join('\n') + '\n';

function setup(handlers: Record<string, (p: any) => unknown>) {
  host.call.mockImplementation(async (method: string, params: any) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected ${method}`);
    return h(params);
  });
}
const calls = (m: string) => host.call.mock.calls.filter((c) => c[0] === m);

function renderView(over: Partial<DiffViewProps> = {}) {
  const props: DiffViewProps = {
    repoId: REPO, file: file('f.py'), from: 'FROM', to: 'TO', mode: 'unified', ...over,
  };
  const r = render(<DiffView {...props} />);
  return { ...r, props, again: (o: Partial<DiffViewProps>) => r.rerender(<DiffView {...props} {...o} />) };
}

beforeEach(() => { host.call.mockReset(); __clearDiffCache(); });
afterEach(cleanup);

describe('DiffView: rendering', () => {
  it('renders unified by default and two columns in split', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    const { container, again } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(container.querySelector('.diff-unified')).toBeTruthy();
    expect(container.querySelector('.diff-split')).toBeNull();
    expect(calls('fileDiff')[0][1]).toEqual({ repo: REPO, from: 'FROM', to: 'TO', path: 'f.py' });
    again({ mode: 'split' });
    expect(container.querySelector('.diff-split')).toBeTruthy();
    expect(container.querySelectorAll('.diff-split td.diff-code[data-side="left"]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.diff-split td.diff-code[data-side="right"]').length).toBeGreaterThan(0);
    expect(calls('fileDiff')).toHaveLength(1);
  });

  it('declares column widths through a colgroup (fixed layout ignores later rows)', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    const { container, again } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    const cols = () => [...container.querySelectorAll('table.diff-table > colgroup > col')].map((c) => c.className);
    expect(cols()).toEqual(['diff-col-num', 'diff-col-num', 'diff-col-code']);
    again({ mode: 'split' });
    expect(cols()).toEqual(['diff-col-num', 'diff-col-code', 'diff-col-num', 'diff-col-code']);
    expect(container.querySelector('table.diff-table > colgroup')).toBe(container.querySelector('table.diff-table')!.firstElementChild);
  });

  it('shows add/del rows with both gutter numbers in unified', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    const { container } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    const del = container.querySelector('tr.diff-row.del') as HTMLElement;
    expect([...del.querySelectorAll('td.diff-num')].map((c) => c.textContent)).toEqual(['2', '']);
    const add = container.querySelector('tr.diff-row.add') as HTMLElement;
    expect([...add.querySelectorAll('td.diff-num')].map((c) => c.textContent)).toEqual(['', '2']);
  });

  it('passes oldPath for renames', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    renderView({ file: file('new.py', { oldPath: 'old.py', status: 'R' }) });
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(calls('fileDiff')[0][1]).toMatchObject({ path: 'new.py', oldPath: 'old.py' });
  });

  it('highlights .py lines', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    const { container } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(container.querySelector('.hljs-keyword')).toBeTruthy();
  });

  it('renders markup in file text literally', async () => {
    const t = '@@ -1 +1 @@\n-a\n+<script>alert(1)</script>\n';
    setup({ fileDiff: () => ({ kind: 'diff', text: t, nextChunk: null }) });
    const { container } = renderView();
    await screen.findByText('@@ -1 +1 @@');
    expect(container.querySelector('script')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('renders unknown extensions as plain text', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: '@@ -1 +1 @@\n-a\n+def <b>x</b>\n', nextChunk: null }) });
    const { container } = renderView({ file: file('notes.zzz') });
    await screen.findByText('@@ -1 +1 @@');
    expect(container.querySelector('[class*="hljs-"]')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('def <b>x</b>');
  });
});

describe('DiffView: large, binary, errors', () => {
  it('offers "Large diff — load anyway?" for tooLarge and loads every chunk', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: (p) => {
        if (!p.allowLarge) return { kind: 'tooLarge', bytes: 2_000_000 };
        if (p.chunk === 0) return { kind: 'diff', text: '@@ -1,3 +1,3 @@\n a\n-b\n', nextChunk: 1 };
        if (p.chunk === 1) return { kind: 'diff', text: '+c\n d\n', nextChunk: null };
        throw new Error('too many chunks');
      },
    });
    const { container } = renderView();
    await user.click(await screen.findByRole('button', { name: 'Large diff — load anyway?' }));
    await screen.findByText('@@ -1,3 +1,3 @@');
    const big = calls('fileDiff').filter((c) => c[1].allowLarge);
    expect(big.map((c) => c[1].chunk)).toEqual([0, 1]);
    expect([...container.querySelectorAll('tr.diff-row .diff-code')].map((c) => c.textContent))
      .toEqual([' a', '-b', '+c', ' d']);
  });

  it('starts collapsed with "Load diff" for > 1,500 changed lines and makes no fileDiff call until clicked', async () => {
    const user = userEvent.setup();
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    renderView({ file: file('gen.py', { additions: 1000, deletions: 501 }) });
    const btn = await screen.findByRole('button', { name: 'Load diff' });
    expect(calls('fileDiff')).toHaveLength(0);
    await user.click(btn);
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(calls('fileDiff')).toHaveLength(1);
  });

  it('loads a diff of exactly 1,500 changed lines straight away', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    renderView({ file: file('gen.py', { additions: 1000, deletions: 500 }) });
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(screen.queryByRole('button', { name: 'Load diff' })).toBeNull();
  });

  it('shows "Binary file changed" for null counts and never calls fileDiff', async () => {
    setup({});
    renderView({ file: file('x.png', { additions: null, deletions: null }) });
    expect(await screen.findByText('Binary file changed')).toBeTruthy();
    expect(host.call).not.toHaveBeenCalled();
  });

  it('shows "Binary file changed" when the diff itself says binary', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: 'Binary files a/x and b/x differ\n', nextChunk: null }) });
    renderView();
    expect(await screen.findByText('Binary file changed')).toBeTruthy();
  });

  it('shows the error with Retry, and retry loads the diff', async () => {
    const user = userEvent.setup();
    let n = 0;
    setup({
      fileDiff: () => {
        if (n++ === 0) throw new RpcError('BAD_REF', 'bad things');
        return { kind: 'diff', text: SMALL_GAP, nextChunk: null };
      },
    });
    renderView();
    expect(await screen.findByText("Couldn't load diff: bad things")).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(screen.queryByText(/Couldn't load diff/)).toBeNull();
  });

  it('caches a parsed diff across remounts but not errors', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    const a = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    a.unmount();
    renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(calls('fileDiff')).toHaveLength(1);
  });

  it('uses mergeCommitDiff for a merge source', async () => {
    setup({ mergeCommitDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    renderView({ source: { kind: 'merge', commit: 'abc123' } });
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(calls('fileDiff')).toHaveLength(0);
    expect(calls('mergeCommitDiff')[0][1]).toEqual({ repo: REPO, commit: 'abc123', path: 'f.py' });
  });

  it('passes oldPath for a file renamed in the merge', async () => {
    setup({ mergeCommitDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }) });
    renderView({ source: { kind: 'merge', commit: 'abc123' }, file: file('new.py', { status: 'R', oldPath: 'old.py' }) });
    await screen.findByText('@@ -1,4 +1,5 @@');
    expect(calls('mergeCommitDiff')[0][1]).toEqual({ repo: REPO, commit: 'abc123', path: 'new.py', oldPath: 'old.py' });
  });

  it('says a combined diff (old git --cc fallback) is not supported instead of mis-rendering it', async () => {
    const combined = 'diff --cc f.py\n--- a/f.py\n+++ b/f.py\n@@@ -1,2 -1,2 +1,2 @@@\n  a\n- b\n++c\n';
    setup({ mergeCommitDiff: () => ({ kind: 'diff', text: combined, nextChunk: null }) });
    renderView({ source: { kind: 'merge', commit: 'abc123' } });
    expect(await screen.findByText('Combined diff not supported on this git version')).toBeTruthy();
    expect(screen.queryByText(/@@@/)).toBeNull();
  });

  it('does not treat a normal diff line that merely contains @@@ as combined', async () => {
    const text = '@@ -1,2 +1,2 @@\n a\n-b\n+@@@ c\n';
    setup({ mergeCommitDiff: () => ({ kind: 'diff', text, nextChunk: null }) });
    renderView({ source: { kind: 'merge', commit: 'abc123' } });
    await screen.findByText('@@ -1,2 +1,2 @@');
    expect(screen.queryByText('Combined diff not supported on this git version')).toBeNull();
  });
});

describe('DiffView: expand context', () => {
  it('expands a small gap once, with correct old/new numbers', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }),
      fileContent: () => ({ text: content(23) }),
    });
    const { container } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand/i }));
    const row = (await screen.findByText('line6')).closest('tr') as HTMLElement;
    expect([...row.querySelectorAll('td.diff-num')].map((c) => c.textContent)).toEqual(['5', '6']);
    const last = screen.getByText('line20').closest('tr') as HTMLElement;
    expect([...last.querySelectorAll('td.diff-num')].map((c) => c.textContent)).toEqual(['19', '20']);
    expect(screen.queryByText('line5')).toBeNull();
    expect(screen.queryByText('line21')).toBeNull();
    expect(calls('fileContent')).toHaveLength(1);
    expect(calls('fileContent')[0][1]).toEqual({ repo: REPO, rev: 'TO', path: 'f.py' });
    expect(screen.queryByRole('button', { name: /expand/i })).toBeNull();
    expect(container.querySelectorAll('tr.diff-row.ctx').length).toBeGreaterThanOrEqual(15);
  });

  it('reveals 20 lines per click from the chosen edge and fetches the file only once', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: () => ({ kind: 'diff', text: BIG_GAP, nextChunk: null }),
      fileContent: () => ({ text: content(120) }),
    });
    renderView();
    await screen.findByText('@@ -1,3 +1,3 @@');
    await user.click(screen.getByRole('button', { name: /expand down/i }));
    await screen.findByText('line4');
    expect(screen.getByText('line23')).toBeTruthy();
    expect(screen.queryByText('line24')).toBeNull();
    await user.click(screen.getByRole('button', { name: /expand up/i }));
    await screen.findByText('line99');
    expect(screen.getByText('line80')).toBeTruthy();
    expect(screen.queryByText('line79')).toBeNull();
    await user.click(screen.getByRole('button', { name: /expand down/i }));
    await screen.findByText('line43');
    expect(calls('fileContent')).toHaveLength(1);
  });

  it('keeps expansions when switching mode', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }),
      fileContent: () => ({ text: content(23) }),
    });
    const { again } = renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand/i }));
    await screen.findByText('line6');
    again({ mode: 'split' });
    expect(screen.getAllByText('line6')).toHaveLength(2); // once per column
  });

  it('offers expansion after the last hunk when the hunk does not reach the end of file', async () => {
    const user = userEvent.setup();
    const t = '@@ -1,5 +1,5 @@\n a\n-b\n+c\n d\n e\n f\n';
    setup({ fileDiff: () => ({ kind: 'diff', text: t, nextChunk: null }), fileContent: () => ({ text: content(30) }) });
    renderView();
    await screen.findByText('@@ -1,5 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand down/i }));
    await screen.findByText('line6');
    expect(screen.getByText('line25')).toBeTruthy();
    expect(screen.queryByText('line26')).toBeNull();
  });

  it('says "File too large to expand" when the host reports tooLarge, with no retry', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }),
      fileContent: () => ({ tooLarge: true }),
    });
    renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand/i }));
    expect(await screen.findByText('File too large to expand')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /expand/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows other fileContent failures with their message and a Retry that loads and expands', async () => {
    const user = userEvent.setup();
    let fail = true;
    setup({
      fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }),
      fileContent: () => {
        if (fail) throw new RpcError('GIT_FAILED', 'fatal: bad object');
        return { text: content(23) };
      },
    });
    renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand/i }));
    expect(await screen.findByText("Couldn't load file: fatal: bad object")).toBeTruthy();
    expect(screen.queryByText('File too large to expand')).toBeNull();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('line6')).toBeTruthy();
    expect(screen.queryByText(/Couldn't load file/)).toBeNull();
    expect(calls('fileContent')).toHaveLength(2);
  });

  it('has no expand controls for a deleted file and never reads its content', async () => {
    const t = '@@ -1,2 +0,0 @@\n-a\n-b\n';
    setup({ fileDiff: () => ({ kind: 'diff', text: t, nextChunk: null }) });
    renderView({ file: file('gone.py', { status: 'D', additions: 0, deletions: 2 }) });
    await screen.findByText('@@ -1,2 +0,0 @@');
    expect(screen.queryByRole('button', { name: /expand/i })).toBeNull();
    expect(calls('fileContent')).toHaveLength(0);
  });

  it('has no controls when fileContent reports binary', async () => {
    const user = userEvent.setup();
    setup({
      fileDiff: () => ({ kind: 'diff', text: SMALL_GAP, nextChunk: null }),
      fileContent: () => ({ binary: true }),
    });
    renderView();
    await screen.findByText('@@ -1,4 +1,5 @@');
    await user.click(screen.getByRole('button', { name: /expand/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /expand/i })).toBeNull());
    expect(within(document.body).queryByText('File too large to expand')).toBeNull();
  });
});

describe('DiffView: pre-flight', () => {
  const PRE = ['@@ -1,2 +1,4 @@', ' const a = 1;', '-old();', "+console.log('here');", '+const b = 2;', '+// TODO: tidy', ''].join('\n');
  const findings = [
    { checkId: 'console', label: 'Debug logging', description: 'd', severity: 'warning' as const, line: 2, range: [0, 12] as const },
    { checkId: 'todo', label: 'TODO / FIXME', description: 'd', severity: 'info' as const, line: 4, range: [3, 7] as const },
  ];

  it('shows each finding with its context and marks the matched text', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: PRE, nextChunk: null }) });
    const { container } = renderView({ mode: 'preflight', file: file('a.ts'), findings });
    await waitFor(() => expect(container.querySelector('.diff-preflight')).toBeTruthy());
    // Both findings are within two lines of each other, so they share one block.
    expect(container.querySelectorAll('.diff-finding')).toHaveLength(1);
    expect(container.querySelector('.diff-finding')!.textContent).toContain('Debug logging');
    expect(container.querySelector('.diff-finding')!.textContent).toContain('line 2');
    expect(container.querySelector('.diff-finding')!.textContent).toContain('line 4');
    // Highlighting may split one match into several marks (to keep tags nested); read them per line.
    const flagged = [...container.querySelectorAll('tr.is-flagged')]
      .map((tr) => [...tr.querySelectorAll('mark.diff-flag')].map((m) => m.textContent).join(''));
    expect(flagged).toEqual(['console.log(', 'TODO']);
    expect(container.querySelectorAll('.diff-hunk')).toHaveLength(0);
  });

  it('says so when a file has nothing to flag, and waits while it is being checked', async () => {
    setup({ fileDiff: () => ({ kind: 'diff', text: PRE, nextChunk: null }) });
    const { again } = renderView({ mode: 'preflight', file: file('a.ts') });
    await screen.findByText('Checking…');
    again({ mode: 'preflight', file: file('a.ts'), findings: [] });
    await screen.findByText('Nothing to flag in this file.');
  });
});

describe('DiffView: whitespace and word marks', () => {
  it('asks the helper for -w only when whitespace is hidden, and says when nothing else changed', async () => {
    setup({ fileDiff: (p) => ({ kind: 'diff', text: p.ignoreWhitespace ? 'diff --git a/f.py b/f.py\n' : SMALL_GAP, nextChunk: null }) });
    renderView({ ignoreWhitespace: true });
    await screen.findByText('Only whitespace changed');
    expect(calls('fileDiff')[0][1]).toEqual({ repo: REPO, from: 'FROM', to: 'TO', path: 'f.py', ignoreWhitespace: true });
  });

  it('marks the changed words of a paired line', async () => {
    const text = ['@@ -1,1 +1,1 @@', '-greeting = "hello world"', '+greeting = "hello there"', ''].join('\n');
    setup({ fileDiff: () => ({ kind: 'diff', text, nextChunk: null }) });
    const { container } = renderView({ file: file('notes.txt') });
    await waitFor(() => expect(container.querySelectorAll('mark.diff-word')).toHaveLength(2));
    expect([...container.querySelectorAll('mark.diff-word')].map((m) => m.textContent)).toEqual(['world', 'there']);
  });
});
