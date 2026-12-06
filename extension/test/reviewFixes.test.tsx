/**
 * Regression tests for review findings on the GitHub / pre-flight / analytics branch: each reproduces
 * the failure that was found and checks the fixed behaviour.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Commit, FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { __clearDiffCache, DiffView, loadParsedDiff } from '../src/review/DiffView';
import { FilesTab } from '../src/review/FilesTab';
import { DiffRows } from '../src/review/DiffRows';
import { CommitsTab } from '../src/review/CommitsTab';
import { fillGaps } from '../src/review/AnalyticsTab';
import { initTooltips } from '../src/ui/tooltipLayer';
import { __resetHostInfo, supportsIgnoreWhitespace } from '../src/lib/helperInfo';
import { dayKey } from '../src/lib/time';
import { viewedKey } from '../src/lib/viewed';
import { notesKey } from '../src/lib/notes';
import type { Item } from '../src/review/diffItems';

const REPO = '/p/alpha/.git';
const file = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path, oldPath: null, status: 'M', additions: 3, deletions: 1, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40), ...over,
});

let data: Record<string, unknown>;
function installChrome(initial: Record<string, unknown> = {}) {
  data = { ...initial };
  const listeners: Array<(c: Record<string, { newValue?: unknown }>, area: string) => void> = [];
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
        set: async (items: Record<string, unknown>) => {
          Object.assign(data, structuredClone(items));
          const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]));
          listeners.forEach((l) => l(changes, 'local'));
        },
      },
      onChanged: { addListener: (l: any) => listeners.push(l), removeListener: () => {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://x/${p}` },
  };
}

const renderTab = (files: FileChange[]) =>
  render(<FilesTab files={files} from="m" to="c" repoId={REPO} base="main" compare="feat" />);

beforeEach(() => {
  installChrome();
  __clearDiffCache();
  __resetHostInfo();
  host.call.mockReset();
  host.call.mockImplementation(() => new Promise(() => {}));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('theme tokens', () => {
  it('the forced-dark block defines every token the system-dark block does', () => {
    const css = readFileSync(join(__dirname, '../src/ui/tokens.css'), 'utf8');
    const media = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'));
    const forced = css.slice(css.indexOf(':root[data-theme="dark"]'));
    const vars = (s: string) => [...s.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => `${m[1]}: ${m[2].trim()}`);
    expect(vars(forced).sort()).toEqual(vars(media).sort());
    expect(new Set(vars(media)).size).toBe(vars(media).length); // no duplicate declarations
  });
});

describe('activity chart days', () => {
  const tz = process.env.TZ;
  afterEach(() => { process.env.TZ = tz; });

  it('keys columns by local day east of UTC', () => {
    process.env.TZ = 'Asia/Karachi';
    const day = dayKey(Date.parse('2026-12-01T12:00:00') / 1000);
    expect(fillGaps([{ day, count: 1 }])).toEqual([{ day: '2026-12-01', count: 1 }]);
  });

  it('keeps the newest 60 days of a long branch', () => {
    const cols = fillGaps([{ day: '2026-08-01', count: 1 }, { day: '2026-12-01', count: 2 }]);
    expect(cols).toHaveLength(60);
    expect(cols[cols.length - 1]).toEqual({ day: '2026-12-01', count: 2 });
    expect(cols[0].day).toBe('2026-10-03');
  });
});

describe('commits timeline', () => {
  it('renders a recurring day without duplicate React keys', () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(' ')); });
    const t = (iso: string) => Date.parse(iso) / 1000;
    const c = (sha: string, when: string): Commit => ({ sha, parents: [], subject: `s ${sha}`, body: '', authorName: 'A', authorTime: t(when), isMerge: false });
    render(
      <CommitsTab
        commits={[c('c3', '2026-12-01T12:00:00'), c('c2', '2026-11-28T12:00:00'), c('c1', '2026-12-01T09:00:00')]}
        selection={{ kind: 'all' } as any} hint={null} onSelect={() => {}}
      />,
    );
    expect(errors.filter((e) => /same key/i.test(e))).toEqual([]);
    expect(document.querySelectorAll('.commit-group')).toHaveLength(3);
  });
});

describe('diff rows', () => {
  it('keeps a half-typed note and the rows below when lines are inserted above', () => {
    const line = (n: number) => ({ type: 'ctx' as const, oldNo: n, newNo: n, text: `line ${n}` });
    const items: Item[] = [1, 2, 3].map((n) => ({ kind: 'line', key: `h0-${n}`, line: line(n) }));
    const props = { mode: 'unified' as const, lang: null, onExpand: () => {}, notes: { list: [], add: vi.fn(), edit: vi.fn(), remove: vi.fn() } };
    const { rerender, container } = render(<DiffRows items={items} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note on line 3' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'half-typed draft' } });
    const row3 = [...container.querySelectorAll('tr.diff-row')].at(-1);
    rerender(<DiffRows items={[{ kind: 'line', key: 'e0-0', line: line(0) }, ...items]} {...props} />);
    expect((screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement).value).toBe('half-typed draft');
    expect([...container.querySelectorAll('tr.diff-row')].at(-1)).toBe(row3);
  });
});

describe('tooltips', () => {
  it('a quick pass over a control never leaves its bubble showing', () => {
    vi.useFakeTimers();
    initTooltips();
    const bar = document.createElement('div');
    const btn = document.createElement('button');
    btn.setAttribute('data-tooltip', 'Fetch from remotes');
    bar.append(btn);
    document.body.append(bar);
    btn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    btn.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: bar }));
    bar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(1000);
    expect(document.querySelector('.tip-bubble')!.classList.contains('is-shown')).toBe(false);
    // A real hover still shows it.
    btn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(500);
    expect(document.querySelector('.tip-bubble')!.classList.contains('is-shown')).toBe(true);
  });

  it('typing that removes the hovered control (a picker filter) drops its bubble', () => {
    vi.useFakeTimers();
    initTooltips();
    const input = document.createElement('input');
    const opt = document.createElement('span');
    opt.setAttribute('data-tooltip', 'feat/a-very-long-branch-name');
    document.body.append(input, opt);
    opt.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(1000);
    const shown = () => document.querySelector('.tip-bubble')!.classList.contains('is-shown');
    expect(shown()).toBe(true);
    opt.remove(); // the filter no longer matches it
    input.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(50);
    expect(shown()).toBe(false);
  });
});

describe('pre-flight', () => {
  it('a merge diff from old git is not cached for the card to show as content', async () => {
    host.call.mockResolvedValue({ kind: 'diff', text: 'diff --cc f.txt\n@@@ -1,1 -1,1 +1,2 @@@\n  a\n++b\n', nextChunk: null });
    const props = { repoId: REPO, file: file('f.txt'), from: 'A', to: 'B', mode: 'unified' as const, source: { kind: 'merge' as const, commit: 'M' } };
    expect(await loadParsedDiff(props)).toBe('combined');
    render(<DiffView {...props} />);
    await screen.findByText(/Combined diff not supported/);
  });

  it('a file still waiting to be scanned says it is being checked, not that it is clean', async () => {
    installChrome({ prefs: { diffMode: 'preflight' } });
    // f1..f4 never answer, so all four scan workers stay busy and b.js stays queued.
    host.call.mockImplementation(async (m: string, p: any) => {
      if (m === 'fileDiff' && p.path === 'b.js') return { kind: 'diff', text: '@@ -1,1 +1,2 @@\n x\n+const y = 1;\n', nextChunk: null };
      return new Promise(() => {});
    });
    renderTab(['f1.js', 'f2.js', 'f3.js', 'f4.js', 'b.js'].map((p) => file(p)));
    fireEvent.click(await screen.findByRole('button', { name: /Show 5 clean files/ }));
    const b = await screen.findByTestId('card-b.js');
    await waitFor(() => expect(b.textContent).toContain('Checking…'));
    expect(b.textContent).not.toContain('Nothing to flag');
  });

  it('a file left out of the scan says why instead of reading as clean', async () => {
    installChrome({ prefs: { diffMode: 'preflight' } });
    host.call.mockResolvedValue({ kind: 'diff', text: '@@ -1,1 +1,2 @@\n x\n+const y = 1;\n', nextChunk: null });
    renderTab([file('big.js', { additions: 1600, deletions: 0 }), file('ok.js')]);
    fireEvent.click(await screen.findByRole('button', { name: /Show 2 clean files/ }));
    const big = await screen.findByTestId('card-big.js');
    await waitFor(() => expect(big.textContent).toContain('Not checked: too large to scan.'));
  });
});

describe('revealing a note', () => {
  it('brings back a file hidden as viewed, then goes to it', async () => {
    const a = file('a.py');
    installChrome({
      prefs: { diffMode: 'unified', hideViewed: true },
      viewed: { [viewedKey(REPO, 'main', 'feat', 'a.py')]: a.newBlob },
      notes: { [notesKey(REPO, 'main', 'feat')]: [{ id: 'n1', path: 'a.py', side: 'new', line: 2, text: 'rename this', quote: 'x', createdAt: 1 }] },
    });
    (globalThis as any).CSS ??= { escape: (s: string) => s };
    const scrolled: Array<string | null> = [];
    (Element.prototype as any).scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this.getAttribute('data-testid')); };
    renderTab([a, file('b.py')]);
    await screen.findByTestId('card-b.py');
    expect(screen.queryByTestId('card-a.py')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Notes (1)' }));
    fireEvent.click(await screen.findByText('rename this'));
    await screen.findByTestId('card-a.py');
    await waitFor(() => expect(scrolled).toContain('card-a.py'));
    await waitFor(() => expect((data.prefs as { hideViewed?: boolean }).hideViewed).toBe(false));
  });
});

describe('an older helper', () => {
  it('is recognised by a hostInfo that lacks the whitespace capability', () => {
    expect(supportsIgnoreWhitespace({ version: '0.1.0', gitVersion: '2.50.1', supportsRemergeDiff: true })).toBe(false);
    expect(supportsIgnoreWhitespace({ version: '0.1.0', gitVersion: '2.50.1', supportsRemergeDiff: true, supportsIgnoreWhitespace: true })).toBe(true);
    expect(supportsIgnoreWhitespace(null)).toBe(true); // unreachable: its own errors already show
  });

  it('turns the whitespace toggle off and never sends ignoreWhitespace to it', async () => {
    installChrome({ prefs: { diffMode: 'unified', ignoreWhitespace: true } });
    host.call.mockImplementation(async (m: string) => {
      if (m === 'hostInfo') return { version: '0.1.0', gitVersion: '2.50.1', supportsRemergeDiff: true };
      return { kind: 'diff', text: '@@ -1,1 +1,1 @@\n-a\n+ a\n', nextChunk: null };
    });
    renderTab([file('a.js')]);
    const toggle = await screen.findByRole('button', { name: 'Hide whitespace changes' });
    await waitFor(() => expect(toggle).toHaveProperty('disabled', true));
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.getAttribute('data-tooltip')).toMatch(/Update the BranchLens helper/);
    await waitFor(() => {
      const last = host.call.mock.calls.filter((c) => c[0] === 'fileDiff').at(-1);
      expect(last?.[1]).not.toHaveProperty('ignoreWhitespace');
    });
  });
});
