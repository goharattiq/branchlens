import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { __clearDiffCache } from '../src/review/DiffView';
import { FilesTab } from '../src/review/FilesTab';
import { viewedKey } from '../src/lib/viewed';

const file = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path, oldPath: null, status: 'M', additions: 3, deletions: 1,
  oldBlob: '1'.repeat(40), newBlob: path === 'src/api/users.py' ? 'a'.repeat(40) : 'b'.repeat(40), ...over,
});

const REPO = '/p/alpha/.git';
const files = [file('src/api/users.py'), file('src/api/auth.py'), file('package-lock.json')];

let data: Record<string, unknown>;
let listeners: Array<(c: Record<string, { newValue?: unknown }>, area: string) => void>;

function installChrome(initial: Record<string, unknown> = {}) {
  data = { ...initial };
  listeners = [];
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
        set: async (items: Record<string, unknown>) => { Object.assign(data, structuredClone(items)); },
      },
      onChanged: {
        addListener: (l: any) => { listeners.push(l); },
        removeListener: (l: any) => { listeners = listeners.filter((x) => x !== l); },
      },
    },
  };
}

/** Simulates another tab changing storage. */
function externalChange(key: string, value: unknown) {
  data[key] = value;
  act(() => { listeners.forEach((l) => l({ [key]: { newValue: value } }, 'local')); });
}

function renderTab(props: Partial<React.ComponentProps<typeof FilesTab>> = {}) {
  return render(
    <FilesTab files={files} from="m" to="c" repoId={REPO} base="main" compare="feat" {...props} />,
  );
}

const card = (path: string) => screen.getByTestId(`card-${path}`);
const body = (path: string) => screen.queryByTestId(`diff-body-${path}`);
const checkbox = (path: string) => within(card(path)).getByRole('checkbox', { name: 'Viewed' }) as HTMLInputElement;

beforeEach(() => {
  installChrome();
  __clearDiffCache();
  // Diffs never settle unless a test says otherwise, so cards stay in their loading state.
  host.call.mockReset();
  host.call.mockImplementation(() => new Promise(() => {}));
});
afterEach(cleanup);

const DIFF = '@@ -1,2 +1,2 @@\n a\n-b\n+c\n';

describe('FilesTab: diff mode toggle', () => {
  it('defaults to unified, writes prefs.diffMode on toggle and renders two columns in split', async () => {
    const user = userEvent.setup();
    host.call.mockResolvedValue({ kind: 'diff', text: DIFF, nextChunk: null });
    const { container } = renderTab();
    await screen.findAllByText('@@ -1,2 +1,2 @@');
    expect(container.querySelector('.diff-unified')).toBeTruthy();
    expect(container.querySelector('.diff-split')).toBeNull();
    expect(screen.getByRole('button', { name: 'Unified' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Split' }));
    await waitFor(() => expect(data.prefs).toEqual({ diffMode: 'split' }));
    expect(container.querySelector('.diff-unified')).toBeNull();
    expect(container.querySelectorAll('.diff-split').length).toBeGreaterThan(0);
    expect(container.querySelector('.diff-split td.diff-code[data-side="left"]')).toBeTruthy();
    expect(container.querySelector('.diff-split td.diff-code[data-side="right"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Split' }).getAttribute('aria-pressed')).toBe('true');
    // Loaded diffs are not fetched again by the switch.
    expect(host.call.mock.calls.filter((c) => c[0] === 'fileDiff')).toHaveLength(2);
  });

  it('starts in the remembered mode', async () => {
    installChrome({ prefs: { diffMode: 'split' } });
    host.call.mockResolvedValue({ kind: 'diff', text: DIFF, nextChunk: null });
    const { container } = renderTab();
    await screen.findAllByText('@@ -1,2 +1,2 @@');
    expect(container.querySelector('.diff-split')).toBeTruthy();
  });

  it('follows a mode change made in another tab', async () => {
    host.call.mockResolvedValue({ kind: 'diff', text: DIFF, nextChunk: null });
    const { container } = renderTab();
    await screen.findAllByText('@@ -1,2 +1,2 @@');
    externalChange('prefs', { diffMode: 'split' });
    await waitFor(() => expect(container.querySelector('.diff-split')).toBeTruthy());
  });
});

describe('FilesTab: diff source', () => {
  it('passes a merge source through to every card', async () => {
    host.call.mockResolvedValue({ kind: 'diff', text: DIFF, nextChunk: null });
    renderTab({ source: { kind: 'merge', commit: 'abc' } });
    await screen.findAllByText('@@ -1,2 +1,2 @@');
    const methods = new Set(host.call.mock.calls.map((c) => c[0]));
    expect(methods).toEqual(new Set(['mergeCommitDiff']));
    expect(host.call.mock.calls[0][1]).toMatchObject({ repo: REPO, commit: 'abc' });
  });
});

describe('FilesTab: filter', () => {
  it('filters the tree and the card list together, case-insensitively', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.type(screen.getByRole('textbox', { name: 'Filter files' }), 'USER');
    const tree = screen.getByRole('navigation', { name: 'File tree' });
    expect(within(tree).getByText('users.py')).toBeTruthy();
    expect(within(tree).queryByText('auth.py')).toBeNull();
    expect(screen.getByTestId('card-src/api/users.py')).toBeTruthy();
    expect(screen.queryByTestId('card-src/api/auth.py')).toBeNull();
    expect(screen.queryByTestId('card-package-lock.json')).toBeNull();
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.type(screen.getByRole('textbox', { name: 'Filter files' }), 'zzz');
    expect(screen.getByText('No files match "zzz".')).toBeTruthy();
  });
});

describe('FilesTab: sidebar grouping', () => {
  const tree = () => screen.getByRole('navigation', { name: 'File tree' });

  it('counts the listed files, and says how many of the whole set they are while filtering', async () => {
    const user = userEvent.setup();
    renderTab();
    expect(await screen.findByText('3 files')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Filter files' }), 'user');
    expect(screen.getByText('1 of 3 files')).toBeTruthy();
  });

  it('regroups the tree from the view menu and remembers the choice', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    expect(within(tree()).getByRole('button', { name: /^src\/api,/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Group and sort files' }));
    const groupBy = within(screen.getByRole('group', { name: 'Group by' }));
    await user.click(groupBy.getByRole('menuitemradio', { name: /^Status/ }));

    expect(within(tree()).getByRole('button', { name: /^Modified, 3 files/ })).toBeTruthy();
    expect(within(tree()).queryByRole('button', { name: /^src\/api,/ })).toBeNull();
    // Whole paths, so two files with the same base name stay apart.
    expect(within(tree()).getByText('users.py').closest('[data-path]')!.textContent).toContain('src/api/users.py');
    await waitFor(() => expect((data.prefs as Record<string, unknown>).treeGroup).toBe('status'));
  });

  it('collapses and expands every folder from one button', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    expect(within(tree()).getByText('users.py')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Collapse all folders' }));
    expect(within(tree()).queryByText('users.py')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Expand all folders' }));
    expect(within(tree()).getByText('users.py')).toBeTruthy();
  });
});

describe('FilesTab: skipped files', () => {
  it('collapses a skipped card, greys it, names the rule, and expands on click', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-package-lock.json');
    const c = card('package-lock.json');
    expect(c.getAttribute('data-skipped')).toBe('true');
    expect(within(c).getByText('Skipped by rule package-lock.json')).toBeTruthy();
    expect(body('package-lock.json')).toBeNull();
    expect(card('src/api/users.py').getAttribute('data-skipped')).toBe('false');
    await user.click(within(c).getByRole('button', { name: /package-lock\.json/ }));
    expect(body('package-lock.json')).toBeTruthy();
    await user.click(within(c).getByRole('button', { name: /package-lock\.json/ }));
    expect(body('package-lock.json')).toBeNull();
  });

  it('shows the skipped icon in the tree', async () => {
    renderTab();
    const tree = await screen.findByRole('navigation', { name: 'File tree' });
    const row = within(tree).getByText('package-lock.json').closest('[data-path]') as HTMLElement;
    expect(within(row).getByLabelText('skipped')).toBeTruthy();
  });

  it('prefers a repo rule and reports its pattern', async () => {
    installChrome({ rulesRepo: { [REPO]: ['src/api/'] } });
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    expect(within(card('src/api/users.py')).getByText('Skipped by rule src/api/')).toBeTruthy();
  });

  it('applies rule changes from storage live', async () => {
    renderTab();
    await screen.findByTestId('card-package-lock.json');
    expect(card('package-lock.json').getAttribute('data-skipped')).toBe('true');
    externalChange('rulesGlobal', []);
    await waitFor(() => expect(card('package-lock.json').getAttribute('data-skipped')).toBe('false'));
    expect(body('package-lock.json')).toBeTruthy();
    externalChange('rulesRepo', { [REPO]: ['auth.py'] });
    await waitFor(() => expect(card('src/api/auth.py').getAttribute('data-skipped')).toBe('true'));
    expect(within(card('src/api/auth.py')).getByText('Skipped by rule auth.py')).toBeTruthy();
  });

  it('keeps a skipped file out of the viewed state icon (skipped wins over viewed)', async () => {
    installChrome({ viewed: { [viewedKey(REPO, 'main', 'feat', 'package-lock.json')]: 'b'.repeat(40) } });
    renderTab();
    const tree = await screen.findByRole('navigation', { name: 'File tree' });
    const row = within(tree).getByText('package-lock.json').closest('[data-path]') as HTMLElement;
    expect(within(row).getByLabelText('skipped')).toBeTruthy();
    expect(within(row).queryByLabelText('viewed')).toBeNull();
  });
});

describe('FilesTab: viewed', () => {
  it('ticking Viewed collapses the card, stores the blob, updates the tree and progress', async () => {
    const onProgress = vi.fn();
    const user = userEvent.setup();
    renderTab({ onProgress });
    await screen.findByTestId('card-src/api/users.py');
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith({ viewed: 0, total: 2 }));
    expect(body('src/api/users.py')).toBeTruthy();

    await user.click(checkbox('src/api/users.py'));

    expect(body('src/api/users.py')).toBeNull();
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith({ viewed: 1, total: 2 }));
    expect(data.viewed).toEqual({ [viewedKey(REPO, 'main', 'feat', 'src/api/users.py')]: 'a'.repeat(40) });
    expect(checkbox('src/api/users.py').checked).toBe(true);
    const tree = screen.getByRole('navigation', { name: 'File tree' });
    const row = within(tree).getByText('users.py').closest('[data-path]') as HTMLElement;
    expect(within(row).getByLabelText('viewed').querySelector('svg')).toBeTruthy();
  });

  it('unticking expands the card again and removes the stored mark', async () => {
    const user = userEvent.setup();
    installChrome({ viewed: { [viewedKey(REPO, 'main', 'feat', 'src/api/users.py')]: 'a'.repeat(40) } });
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    expect(body('src/api/users.py')).toBeNull(); // viewed on load: collapsed
    expect(checkbox('src/api/users.py').checked).toBe(true);
    await user.click(checkbox('src/api/users.py'));
    expect(body('src/api/users.py')).toBeTruthy();
    await waitFor(() => expect(data.viewed).toEqual({}));
  });

  it('does not clobber marks written elsewhere (read-modify-write)', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    data.viewed = { other: 'x' }; // written by another tab, no change event delivered
    await user.click(checkbox('src/api/users.py'));
    await waitFor(() => expect(Object.keys(data.viewed as object)).toHaveLength(2));
    expect((data.viewed as any).other).toBe('x');
  });

  it('shows "changed since viewed" with an unticked box when the blob differs', async () => {
    installChrome({ viewed: { [viewedKey(REPO, 'main', 'feat', 'src/api/users.py')]: 'f'.repeat(40) } });
    const onProgress = vi.fn();
    renderTab({ onProgress });
    await screen.findByTestId('card-src/api/users.py');
    expect(within(card('src/api/users.py')).getByText('changed since viewed')).toBeTruthy();
    expect(checkbox('src/api/users.py').checked).toBe(false);
    expect(body('src/api/users.py')).toBeTruthy();
    const tree = screen.getByRole('navigation', { name: 'File tree' });
    const row = within(tree).getByText('users.py').closest('[data-path]') as HTMLElement;
    expect(within(row).getByLabelText('unreviewed')).toBeTruthy();
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith({ viewed: 0, total: 2 }));
  });

  it('re-ticking a changed-since-viewed file stores the new blob and clears the tag', async () => {
    const user = userEvent.setup();
    const key = viewedKey(REPO, 'main', 'feat', 'src/api/users.py');
    installChrome({ viewed: { [key]: 'f'.repeat(40) } });
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.click(checkbox('src/api/users.py'));
    await waitFor(() => expect((data.viewed as any)[key]).toBe('a'.repeat(40)));
    expect(within(card('src/api/users.py')).queryByText('changed since viewed')).toBeNull();
  });

  it('applies viewed marks changed in another tab live', async () => {
    renderTab();
    await screen.findByTestId('card-src/api/auth.py');
    externalChange('viewed', { [viewedKey(REPO, 'main', 'feat', 'src/api/auth.py')]: 'b'.repeat(40) });
    await waitFor(() => expect(checkbox('src/api/auth.py').checked).toBe(true));
  });

  it('keeps a deleted file (all-zero blob) viewable and tickable', async () => {
    const user = userEvent.setup();
    const del = file('gone.ts', { status: 'D', newBlob: '0'.repeat(40), additions: 0, deletions: 4 });
    renderTab({ files: [del] });
    await screen.findByTestId('card-gone.ts');
    await user.click(checkbox('gone.ts'));
    await waitFor(() => expect(Object.values(data.viewed as object)).toEqual(['0'.repeat(40)]));
    expect(checkbox('gone.ts').checked).toBe(true);
  });
});

describe('FilesTab: cards', () => {
  it('renders renames as old → new, with stats and binary files', async () => {
    const renamed = file('src/new.ts', { status: 'R', oldPath: 'src/old.ts', additions: 5, deletions: 2 });
    const bin = file('img.png', { additions: null, deletions: null });
    renderTab({ files: [renamed, bin] });
    await screen.findByTestId('card-src/new.ts');
    const c = card('src/new.ts');
    expect(within(c).getByText('src/old.ts → src/new.ts')).toBeTruthy();
    expect(c.querySelector('.diff-card-stats')?.textContent).toBe('+5 −2');
    expect(within(card('img.png')).getByText('Binary')).toBeTruthy();
  });

  it('clicking the header toggles the body', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/auth.py');
    const toggle = within(card('src/api/auth.py')).getByRole('button', { name: /src\/api\/auth\.py/ });
    expect(body('src/api/auth.py')).toBeTruthy();
    await user.click(toggle);
    expect(body('src/api/auth.py')).toBeNull();
    await user.click(toggle);
    expect(body('src/api/auth.py')).toBeTruthy();
  });

  it('renders hostile file names as text', async () => {
    const evil = file('<img src=x onerror=alert(1)>.ts');
    const { container } = renderTab({ files: [evil] });
    await screen.findByTestId('card-<img src=x onerror=alert(1)>.ts');
    expect(container.querySelector('img')).toBeNull();
  });

  it('reports progress as null-free totals when everything is skipped', async () => {
    const onProgress = vi.fn();
    renderTab({ files: [file('package-lock.json')], onProgress });
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith({ viewed: 0, total: 0 }));
  });
});

describe('FilesTab: failed viewed writes', () => {
  it('rolls back, shows an inline error, and keeps later writes working', async () => {
    const user = userEvent.setup();
    const onProgress = vi.fn();
    renderTab({ onProgress });
    await screen.findByTestId('card-src/api/users.py');
    const realSet = (globalThis as any).chrome.storage.local.set;
    let fail = true;
    (globalThis as any).chrome.storage.local.set = async (items: Record<string, unknown>) => {
      if (fail) { fail = false; throw new Error('quota'); }
      return realSet(items);
    };
    await user.click(checkbox('src/api/users.py'));
    expect(await within(card('src/api/users.py')).findByRole('alert')).toBeTruthy();
    expect(within(card('src/api/users.py')).getByText("Couldn't save viewed state")).toBeTruthy();
    expect(checkbox('src/api/users.py').checked).toBe(false);
    expect(body('src/api/users.py')).toBeTruthy();
    expect(data.viewed).toBeUndefined();
    await waitFor(() => expect(onProgress).toHaveBeenLastCalledWith({ viewed: 0, total: 2 }));

    await user.click(checkbox('src/api/users.py'));
    await waitFor(() => expect(Object.values(data.viewed as object)).toEqual(['a'.repeat(40)]));
    expect(checkbox('src/api/users.py').checked).toBe(true);
    expect(within(card('src/api/users.py')).queryByRole('alert')).toBeNull();
    expect(body('src/api/users.py')).toBeNull();
  });

  it('survives a failing storage.get as well', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    const realGet = (globalThis as any).chrome.storage.local.get;
    let fail = true;
    (globalThis as any).chrome.storage.local.get = async (k: string) => {
      if (fail) { fail = false; throw new Error('boom'); }
      return realGet(k);
    };
    await user.click(checkbox('src/api/auth.py'));
    expect(await within(card('src/api/auth.py')).findByRole('alert')).toBeTruthy();
    await user.click(checkbox('src/api/auth.py'));
    await waitFor(() => expect(Object.keys(data.viewed as object)).toHaveLength(1));
  });
});

describe('FilesTab: expansion follows derived state', () => {
  const KEY = viewedKey(REPO, 'main', 'feat', 'src/api/users.py');

  it('re-expands a ticked file whose blob changes, with the "changed since viewed" tag', async () => {
    const user = userEvent.setup();
    const view = renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.click(checkbox('src/api/users.py'));
    expect(body('src/api/users.py')).toBeNull();
    const changed = [file('src/api/users.py', { newBlob: 'd'.repeat(40) }), files[1], files[2]];
    view.rerender(<FilesTab files={changed} from="m" to="c2" repoId={REPO} base="main" compare="feat" />);
    await waitFor(() => expect(body('src/api/users.py')).toBeTruthy());
    expect(within(card('src/api/users.py')).getByText('changed since viewed')).toBeTruthy();
    expect(checkbox('src/api/users.py').checked).toBe(false);
  });

  it('expands when the viewed entry is removed from storage elsewhere', async () => {
    installChrome({ viewed: { [KEY]: 'a'.repeat(40) } });
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    expect(body('src/api/users.py')).toBeNull();
    externalChange('viewed', {});
    await waitFor(() => expect(body('src/api/users.py')).toBeTruthy());
  });

  it('drops a manual expand when the file becomes viewed elsewhere', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/auth.py');
    await user.click(within(card('src/api/auth.py')).getByRole('button', { name: /auth\.py/ }));
    expect(body('src/api/auth.py')).toBeNull(); // manually collapsed
    externalChange('viewed', { [viewedKey(REPO, 'main', 'feat', 'src/api/auth.py')]: 'b'.repeat(40) });
    await waitFor(() => expect(checkbox('src/api/auth.py').checked).toBe(true));
    expect(body('src/api/auth.py')).toBeNull();
    await user.click(within(card('src/api/auth.py')).getByRole('button', { name: /auth\.py/ }));
    expect(body('src/api/auth.py')).toBeTruthy(); // manual expand of a viewed card
    externalChange('viewed', {});
    await waitFor(() => expect(checkbox('src/api/auth.py').checked).toBe(false));
    expect(body('src/api/auth.py')).toBeTruthy();
  });

  it('does not revive a manual expand when the file is ticked again (A -> B -> A)', async () => {
    const user = userEvent.setup();
    installChrome({ viewed: { [KEY]: 'a'.repeat(40) } });
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    const toggle = () => within(card('src/api/users.py')).getByRole('button', { name: /users\.py/ });
    expect(body('src/api/users.py')).toBeNull();
    await user.click(toggle());
    expect(body('src/api/users.py')).toBeTruthy();
    await user.click(checkbox('src/api/users.py')); // untick
    expect(body('src/api/users.py')).toBeTruthy();
    await user.click(checkbox('src/api/users.py')); // tick again
    expect(body('src/api/users.py')).toBeNull();
  });

  it('does not revive a manual collapse when ticked and unticked (A -> B -> A)', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.click(within(card('src/api/users.py')).getByRole('button', { name: /users\.py/ }));
    expect(body('src/api/users.py')).toBeNull();
    await user.click(checkbox('src/api/users.py')); // tick
    expect(body('src/api/users.py')).toBeNull();
    await user.click(checkbox('src/api/users.py')); // untick
    expect(body('src/api/users.py')).toBeTruthy();
  });

  it('does not revive a manual expand when the blob changes and changes back', async () => {
    const user = userEvent.setup();
    installChrome({ viewed: { [KEY]: 'a'.repeat(40) } });
    const view = renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.click(within(card('src/api/users.py')).getByRole('button', { name: /users\.py/ }));
    expect(body('src/api/users.py')).toBeTruthy();
    const changed = [file('src/api/users.py', { newBlob: 'd'.repeat(40) }), files[1], files[2]];
    view.rerender(<FilesTab files={changed} from="m" to="c2" repoId={REPO} base="main" compare="feat" />);
    await screen.findByText('changed since viewed');
    view.rerender(<FilesTab files={files} from="m" to="c" repoId={REPO} base="main" compare="feat" />);
    await waitFor(() => expect(checkbox('src/api/users.py').checked).toBe(true));
    expect(body('src/api/users.py')).toBeNull();
  });

  it('collapses an unticked file when a skip rule starts matching it', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByTestId('card-src/api/users.py');
    await user.click(checkbox('src/api/users.py'));
    await user.click(checkbox('src/api/users.py'));
    expect(body('src/api/users.py')).toBeTruthy();
    externalChange('rulesRepo', { [REPO]: ['users.py'] });
    await waitFor(() => expect(card('src/api/users.py').getAttribute('data-skipped')).toBe('true'));
    expect(body('src/api/users.py')).toBeNull();
  });
});

describe('FilesTab: viewedBlobFor', () => {
  const KEY = viewedKey(REPO, 'main', 'feat', 'src/api/users.py');

  it('tracks viewed state against the given blob and writes it when ticking', async () => {
    const user = userEvent.setup();
    installChrome({ viewed: { [KEY]: 'e'.repeat(40) } });
    renderTab({ viewedBlobFor: (f) => (f.path === 'src/api/users.py' ? 'e'.repeat(40) : null) });
    await screen.findByTestId('card-src/api/users.py');
    expect(checkbox('src/api/users.py').checked).toBe(true);
    await user.click(checkbox('src/api/users.py'));
    await waitFor(() => expect(data.viewed).toEqual({}));
    await user.click(checkbox('src/api/users.py'));
    await waitFor(() => expect((data.viewed as Record<string, string>)[KEY]).toBe('e'.repeat(40)));
  });

  it('hides the Viewed checkbox for files without a blob', async () => {
    renderTab({ viewedBlobFor: (f) => (f.path === 'src/api/users.py' ? 'e'.repeat(40) : null) });
    await screen.findByTestId('card-src/api/auth.py');
    expect(within(card('src/api/auth.py')).queryByRole('checkbox')).toBeNull();
    expect(within(card('src/api/users.py')).getByRole('checkbox', { name: 'Viewed' })).toBeTruthy();
  });
});
