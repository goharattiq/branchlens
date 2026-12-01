import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { __clearDiffCache } from '../src/review/DiffView';
import { FilesTab } from '../src/review/FilesTab';

const file = (path: string): FileChange => ({
  path, oldPath: null, status: 'M', additions: 3, deletions: 1, oldBlob: '1'.repeat(40), newBlob: 'b'.repeat(40),
});

const A = 'src/a.ts';
const B = 'src/b.ts';
const C = 'src/c.ts';
const files = [file(A), file(B), file(C)];

let data: Record<string, unknown>;

function installChrome() {
  data = {};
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

const scrolled: string[] = [];
const scrollArgs: unknown[] = [];

async function renderTab(props: Partial<React.ComponentProps<typeof FilesTab>> = {}) {
  const utils = render(
    <FilesTab files={files} from="m" to="c" repoId="/p/.git" base="main" compare="feat" {...props} />,
  );
  await screen.findByRole('textbox', { name: 'Filter files' });
  return utils;
}

const card = (path: string) => screen.getByTestId(`card-${path}`);
const activeCards = () =>
  files.map((f) => f.path).filter((p) => screen.queryByTestId(`card-${p}`)?.getAttribute('aria-current') === 'true');
const checkbox = (path: string) => within(card(path)).getByRole('checkbox', { name: 'Viewed' }) as HTMLInputElement;

beforeEach(() => {
  installChrome();
  __clearDiffCache();
  host.call.mockReset();
  host.call.mockImplementation(() => new Promise(() => {}));
  scrolled.length = 0;
  scrollArgs.length = 0;
  Element.prototype.scrollIntoView = function (this: Element, arg?: unknown) {
    scrolled.push(this.getAttribute('data-path') ?? '');
    scrollArgs.push(arg);
  };
});
afterEach(() => {
  cleanup();
  delete (Element.prototype as any).scrollIntoView;
});

describe('keyboard shortcuts: j / k', () => {
  it('j from no active file goes to the first file, then steps forward and scrolls each into view', async () => {
    const user = userEvent.setup();
    const onActive = vi.fn();
    await renderTab({ onActiveFileChange: onActive });
    await user.keyboard('j');
    expect(activeCards()).toEqual([A]);
    expect(scrolled).toEqual([A]);
    expect(scrollArgs[0]).toEqual({ block: 'start' });
    expect(card(A).classList.contains('is-active')).toBe(true);
    await user.keyboard('j');
    expect(activeCards()).toEqual([B]);
    expect(scrolled).toEqual([A, B]);
    expect(card(A).classList.contains('is-active')).toBe(false);
    expect(onActive).toHaveBeenLastCalledWith(B);
  });

  it('k goes back; k from no active goes to the first file', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('k');
    expect(activeCards()).toEqual([A]);
    await user.keyboard('jj');
    expect(activeCards()).toEqual([C]);
    await user.keyboard('k');
    expect(activeCards()).toEqual([B]);
  });

  it('is a no-op past either end', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('jjj');
    expect(activeCards()).toEqual([C]);
    const n = scrolled.length;
    await user.keyboard('j');
    expect(activeCards()).toEqual([C]);
    expect(scrolled.length).toBe(n);
    await user.keyboard('kk');
    expect(activeCards()).toEqual([A]);
    const m = scrolled.length;
    await user.keyboard('k');
    expect(activeCards()).toEqual([A]);
    expect(scrolled.length).toBe(m);
  });

  it('only walks the files left by the filter', async () => {
    const user = userEvent.setup();
    await renderTab();
    const filter = screen.getByRole('textbox', { name: 'Filter files' });
    await user.type(filter, 'b.ts');
    (document.activeElement as HTMLElement).blur();
    expect(screen.queryByTestId(`card-${A}`)).toBeNull();
    await user.keyboard('jj');
    expect(activeCards()).toEqual([B]);
    // The active file is filtered out, so navigation restarts at the first visible file.
    await user.clear(filter);
    await user.type(filter, 'c.ts');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('k');
    expect(activeCards()).toEqual([C]);
    // Widening the filter keeps the active file, so k steps back from it.
    await user.clear(filter);
    await user.type(filter, 'src/');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('k');
    expect(activeCards()).toEqual([B]);
  });

  it('a tree click sets the active file that j continues from', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.click(within(screen.getByRole('navigation', { name: 'File tree' })).getByText('b.ts'));
    expect(activeCards()).toEqual([B]);
    await user.keyboard('j');
    expect(activeCards()).toEqual([C]);
  });
});

describe('keyboard shortcuts: v', () => {
  it('toggles Viewed on the navigated file', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('j');
    expect(checkbox(A).checked).toBe(false);
    await user.keyboard('v');
    expect(checkbox(A).checked).toBe(true);
    expect(checkbox(B).checked).toBe(false);
    await user.keyboard('v');
    expect(checkbox(A).checked).toBe(false);
  });

  it('with no navigation yet, acts on the topmost card at or below the viewport top', async () => {
    const user = userEvent.setup();
    await renderTab();
    const tops: Record<string, number> = { [A]: -300, [B]: 120, [C]: 900 };
    for (const [path, top] of Object.entries(tops)) {
      vi.spyOn(card(path), 'getBoundingClientRect').mockReturnValue({ top } as DOMRect);
    }
    await user.keyboard('v');
    expect(checkbox(B).checked).toBe(true);
    expect(checkbox(A).checked).toBe(false);
    expect(checkbox(C).checked).toBe(false);
  });

  it('with no card below the viewport top, falls back to the first file', async () => {
    const user = userEvent.setup();
    await renderTab();
    for (const f of files) vi.spyOn(card(f.path), 'getBoundingClientRect').mockReturnValue({ top: -50 } as DOMRect);
    await user.keyboard('v');
    expect(checkbox(A).checked).toBe(true);
  });

  it('is a no-op when the active file shows no Viewed checkbox', async () => {
    const user = userEvent.setup();
    await renderTab({ viewedBlobFor: (f) => (f.path === A ? null : f.newBlob) });
    await user.keyboard('j');
    expect(within(card(A)).queryByRole('checkbox', { name: 'Viewed' })).toBeNull();
    await user.keyboard('v');
    expect(data.viewed).toBeUndefined();
    expect(checkbox(B).checked).toBe(false);
  });
});

describe('keyboard shortcuts: e', () => {
  it('collapses and re-expands the navigated file', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('j');
    expect(card(A).getAttribute('data-expanded')).toBe('true');
    await user.keyboard('e');
    expect(card(A).getAttribute('data-expanded')).toBe('false');
    expect(card(B).getAttribute('data-expanded')).toBe('true');
    await user.keyboard('e');
    expect(card(A).getAttribute('data-expanded')).toBe('true');
  });
});

describe('keyboard shortcuts: filter focus and ignored contexts', () => {
  it('/ focuses the filter box without typing a slash', async () => {
    const user = userEvent.setup();
    await renderTab();
    const input = screen.getByRole('textbox', { name: 'Filter files' }) as HTMLInputElement;
    await user.keyboard('/');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    input.blur();
    const ev = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('typing j, k, v, / and ? inside the filter box is ordinary typing', async () => {
    const user = userEvent.setup();
    await renderTab();
    const input = screen.getByRole('textbox', { name: 'Filter files' }) as HTMLInputElement;
    await user.click(input);
    await user.keyboard('jkv/?');
    expect(input.value).toBe('jkv/?');
    expect(activeCards()).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ignores keys while focus is in a textarea or contenteditable element', async () => {
    const user = userEvent.setup();
    await renderTab();
    const ta = document.createElement('textarea');
    const ce = document.createElement('div');
    ce.setAttribute('contenteditable', 'true');
    ce.tabIndex = 0;
    document.body.append(ta, ce);
    ta.focus();
    await user.keyboard('j');
    ce.focus();
    await user.keyboard('j');
    expect(activeCards()).toEqual([]);
    ta.remove();
    ce.remove();
  });

  it('still works after a Viewed checkbox has been clicked (checkboxes are not text entry)', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.click(checkbox(A));
    await user.keyboard('j');
    expect(activeCards()).toEqual([A]);
  });

  it.each([
    ['ctrl', { ctrlKey: true }], ['meta', { metaKey: true }], ['alt', { altKey: true }], ['shift', { shiftKey: true }],
  ])('ignores j with %s held', async (_n, mods) => {
    await renderTab();
    fireEvent.keyDown(document.body, { key: 'j', ...mods });
    expect(activeCards()).toEqual([]);
  });

  it('ignores ? with ctrl held, and events already default-prevented', async () => {
    await renderTab();
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true, ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    const ev = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true });
    ev.preventDefault();
    document.body.dispatchEvent(ev);
    expect(activeCards()).toEqual([]);
  });
});

describe('keyboard shortcuts: help', () => {
  it('has a toolbar button that opens the sheet', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
  });

  it('? opens a dialog listing every shortcut; Escape closes it', async () => {
    const user = userEvent.setup();
    await renderTab();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('?');
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const rows = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual([
      'jNext file', 'kPrevious file', 'nNext change', 'pPrevious change', 'vToggle viewed',
      'eExpand or collapse file', 'tShow or hide the file tree', '/Filter files', '?Show shortcuts',
    ]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the Close button closes it', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('?');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('j, k and v are ignored while it is open', async () => {
    const user = userEvent.setup();
    await renderTab();
    await user.keyboard('j');
    await user.keyboard('?');
    await user.keyboard('jkv');
    expect(activeCards()).toEqual([A]);
    expect(checkbox(A).checked).toBe(false);
    await user.keyboard('{Escape}');
    await user.keyboard('j');
    expect(activeCards()).toEqual([B]);
  });
});
