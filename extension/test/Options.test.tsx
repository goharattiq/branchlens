import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange, Repo } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { Options } from '../src/options/Options';
import { RpcError } from '../src/lib/hostClient';
import { __resetHostInfo } from '../src/lib/helperInfo';
import { DEFAULT_GLOBAL_RULES } from '../src/lib/rules';

const repo = (name: string): Repo => ({
  id: `/p/${name}/.git`, path: `/p/${name}`, root: '/p', displayName: name, worktrees: [],
});
const alpha = repo('alpha');
const beta = repo('beta');
const file = (path: string): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 0, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40),
});

const INVALID = "Patterns can't be empty, start with ! or start with #";

type Listener = (c: Record<string, { newValue?: unknown }>, area: string) => void;
let local: Record<string, unknown>;
let session: Record<string, unknown>;
let listeners: Listener[];
let roots: string[];

function installChrome(initial: { local?: Record<string, unknown>; session?: Record<string, unknown> } = {}) {
  local = { ...initial.local };
  session = { ...initial.session };
  listeners = [];
  const area = (store: () => Record<string, unknown>, name: string) => ({
    get: async (key: string) => (key in store() ? { [key]: structuredClone(store()[key]) } : {}),
    set: async (items: Record<string, unknown>) => {
      Object.assign(store(), structuredClone(items));
      const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]));
      act(() => { listeners.forEach((l) => l(changes, name)); });
    },
  });
  (globalThis as any).chrome = {
    storage: {
      local: area(() => local, 'local'),
      session: area(() => session, 'session'),
      onChanged: {
        addListener: (l: Listener) => { listeners.push(l); },
        removeListener: (l: Listener) => { listeners = listeners.filter((x) => x !== l); },
      },
    },
  };
}

type Handler = (params: any) => unknown;
function setupHost(over: Record<string, Handler> = {}) {
  roots = ['/Users/me/projects'];
  const handlers: Record<string, Handler> = {
    getRoots: () => [...roots],
    addRoot: ({ path }) => { roots = [...roots, path]; return [...roots]; },
    removeRoot: ({ path }) => { roots = roots.filter((r) => r !== path); return [...roots]; },
    discoverRepos: () => [alpha, beta],
    ...over,
  };
  host.call.mockImplementation(async (method: string, params: unknown) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected host call ${method}`);
    return h(params);
  });
}

const calls = () => host.call.mock.calls.map((c) => c[0] as string);

beforeEach(() => {
  __resetHostInfo();
  installChrome();
  host.call.mockReset();
  setupHost();
});
afterEach(cleanup);

const section = (name: string) => screen.getByRole('heading', { name }).closest('section') as HTMLElement;
const rulesSection = () => section('Skip rules');
const ruleRow = (pattern: string) => within(rulesSection()).getByText(pattern, { selector: 'li code' }).closest('li') as HTMLElement;

/** Renders Settings with every card open; the collapsed defaults have their own tests below. */
async function renderOptions() {
  render(<Options />);
  await screen.findByText('/Users/me/projects');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Expand all' }));
  await within(rulesSection()).findByRole('tab', { name: 'alpha' });
}

/** A card's heading button; the name also carries its aside (a count), so match the start. */
const cardToggle = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('Options: collapsing cards', () => {
  it('opens only Project folders and Skip rules, and leaves the rest closed', async () => {
    render(<Options />);
    await screen.findByText('/Users/me/projects');
    const open = (name: string) => cardToggle(name).getAttribute('aria-expanded');
    expect(open('Project folders')).toBe('true');
    expect(open('Skip rules')).toBe('true');
    expect(open('Repos')).toBe('false');
    expect(open('Appearance')).toBe('false');
    expect(open('Data')).toBe('false');
    expect(screen.queryByRole('heading', { name: 'Theme' })).toBeNull();
  });

  it('opens and closes a card from its heading', async () => {
    const user = userEvent.setup();
    render(<Options />);
    await screen.findByText('/Users/me/projects');
    const heading = cardToggle('Keyboard shortcuts');
    await user.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    await user.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens a card when its side-navigation link is clicked', async () => {
    const user = userEvent.setup();
    render(<Options />);
    await screen.findByText('/Users/me/projects');
    await user.click(screen.getByRole('link', { name: 'Pre-flight checks' }));
    expect(cardToggle('Pre-flight checks').getAttribute('aria-expanded')).toBe('true');
  });

  it('opens and closes every card at once', async () => {
    const user = userEvent.setup();
    render(<Options />);
    await screen.findByText('/Users/me/projects');
    // One button that names what it will do: expand while any card is closed, else collapse.
    expect(screen.queryByRole('button', { name: 'Collapse all' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(cardToggle('Data').getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(cardToggle('Project folders').getAttribute('aria-expanded')).toBe('false');
    expect(cardToggle('Skip rules').getAttribute('aria-expanded')).toBe('false');
    // Opening one card back up still leaves others closed, so the button offers Expand all again.
    await user.click(cardToggle('Data'));
    expect(screen.getByRole('button', { name: 'Expand all' })).toBeTruthy();
  });
});

describe('Options: Project folders', () => {
  it('shows the roots from getRoots under the exact headings', async () => {
    await renderOptions();
    expect(screen.getByRole('heading', { name: 'Project folders' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Repos' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Skip rules' })).toBeTruthy();
    expect(within(section('Project folders')).getByText('/Users/me/projects')).toBeTruthy();
  });

  it('adding ~/code calls addRoot, then discoverRepos, and lists the new folder', async () => {
    const user = userEvent.setup();
    await renderOptions();
    host.call.mockClear();
    const folders = section('Project folders');
    await user.type(within(folders).getByRole('textbox', { name: 'Folder path' }), '~/code');
    await user.click(within(folders).getByRole('button', { name: 'Add' }));
    await within(folders).findByText('~/code');
    expect(calls()).toEqual(['addRoot', 'discoverRepos']);
    expect(host.call.mock.calls[0][1]).toEqual({ path: '~/code' });
    expect((within(folders).getByRole('textbox', { name: 'Folder path' }) as HTMLInputElement).value).toBe('');
  });

  it('with a helper that can list folders, completes a path and adds the highlighted folder', async () => {
    setupHost({
      hostInfo: () => ({ version: '0.3.0', gitVersion: '2.50.1', supportsListDirs: true }),
      listDirs: () => ({ dirs: ['/Users/me/code', '/Users/me/codex'], home: '/Users/me' }),
    });
    const user = userEvent.setup();
    await renderOptions();
    host.call.mockClear();
    const folders = section('Project folders');
    await user.type(await within(folders).findByRole('combobox', { name: 'Folder path' }), '~/co');
    await within(folders).findByRole('option', { name: '~/code' });
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(calls()).toContain('addRoot'));
    expect(host.call.mock.calls.find((c) => c[0] === 'addRoot')![1]).toEqual({ path: '~/code' });
    expect(calls()).toContain('discoverRepos');
  });

  it('adds the typed folder with the Add button when the combobox is showing', async () => {
    setupHost({
      hostInfo: () => ({ version: '0.3.0', gitVersion: '2.50.1', supportsListDirs: true }),
      listDirs: () => ({ dirs: [], home: '/Users/me' }),
    });
    const user = userEvent.setup();
    await renderOptions();
    host.call.mockClear();
    const folders = section('Project folders');
    await user.type(await within(folders).findByRole('combobox', { name: 'Folder path' }), '~/code');
    await user.click(within(folders).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls()).toContain('addRoot'));
    expect(host.call.mock.calls.find((c) => c[0] === 'addRoot')![1]).toEqual({ path: '~/code' });
  });

  it('removing a root calls removeRoot, then discoverRepos', async () => {
    const user = userEvent.setup();
    await renderOptions();
    host.call.mockClear();
    await user.click(screen.getByRole('button', { name: 'Remove /Users/me/projects' }));
    await waitFor(() => expect(screen.queryByText('/Users/me/projects')).toBeNull());
    expect(calls()).toEqual(['removeRoot', 'discoverRepos']);
  });

  it('Rescan calls discoverRepos and refreshes the repo list', async () => {
    const user = userEvent.setup();
    await renderOptions();
    host.call.mockClear();
    setupHost({ discoverRepos: () => [alpha, beta, repo('gamma')] });
    await user.click(within(section('Project folders')).getByRole('button', { name: 'Rescan' }));
    await within(rulesSection()).findByRole('tab', { name: 'gamma' });
    expect(calls()).toEqual(['discoverRepos']);
  });

  it('shows host errors inline and skips the rescan when the change failed', async () => {
    const user = userEvent.setup();
    await renderOptions();
    setupHost({ addRoot: () => { throw new RpcError('NOT_IN_ROOTS', 'No such folder'); } });
    host.call.mockClear();
    const folders = section('Project folders');
    await user.type(within(folders).getByRole('textbox', { name: 'Folder path' }), '/nope');
    await user.click(within(folders).getByRole('button', { name: 'Add' }));
    expect((await within(folders).findByRole('alert')).textContent).toContain('No such folder');
    expect(calls()).toEqual(['addRoot']);
  });

  it('shows a failure to load the roots inline', async () => {
    setupHost({ getRoots: () => { throw new RpcError('GIT_FAILED', 'Native host unavailable: not found'); } });
    render(<Options />);
    expect((await within(section('Project folders')).findByRole('alert')).textContent)
      .toContain('Native host unavailable');
  });
});

describe('Options: Repos', () => {
  it('lists discovered repos, all shown by default', async () => {
    await renderOptions();
    const alphaBox = within(section('Repos')).getByRole('checkbox', { name: /alpha/ }) as HTMLInputElement;
    expect(alphaBox.checked).toBe(true);
    expect((within(section('Repos')).getByRole('checkbox', { name: /beta/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('hiding a repo writes its id to hiddenRepos; showing it again removes it', async () => {
    const user = userEvent.setup();
    await renderOptions();
    const box = within(section('Repos')).getByRole('checkbox', { name: /alpha/ }) as HTMLInputElement;
    await user.click(box);
    await waitFor(() => expect(local.hiddenRepos).toEqual([alpha.id]));
    expect(box.checked).toBe(false);
    await user.click(box);
    await waitFor(() => expect(local.hiddenRepos).toEqual([]));
  });

  it('reflects hidden repos already stored', async () => {
    installChrome({ local: { hiddenRepos: [beta.id] } });
    await renderOptions();
    expect((within(section('Repos')).getByRole('checkbox', { name: /beta/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('shows cached repos while the scan is still running', async () => {
    installChrome({ local: { repoCache: { repos: [alpha], scannedAt: 1 } } });
    setupHost({ discoverRepos: () => new Promise(() => {}) });
    render(<Options />);
    // Skip rules starts open; Repos is opened from its heading.
    expect(await within(rulesSection()).findByRole('tab', { name: 'alpha' })).toBeTruthy();
    await userEvent.setup().click(cardToggle('Repos'));
    expect(within(section('Repos')).getByRole('checkbox', { name: /alpha/ })).toBeTruthy();
  });

  it('reports a failed scan inline', async () => {
    setupHost({ discoverRepos: () => { throw new RpcError('GIT_FAILED', 'scan blew up'); } });
    render(<Options />);
    expect((await within(section('Project folders')).findByRole('alert')).textContent).toContain('scan blew up');
  });
});

describe('Options: Skip rules (Global)', () => {
  it('lists the 11 defaults when rulesGlobal was never set', async () => {
    await renderOptions();
    const items = within(rulesSection()).getAllByRole('listitem');
    expect(items.map((li) => within(li).getByText(/./, { selector: 'code' }).textContent)).toEqual(DEFAULT_GLOBAL_RULES);
    expect(items).toHaveLength(11);
  });

  it('deleting a rule writes rulesGlobal with the other 10', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('button', { name: 'Delete *.map' }));
    await waitFor(() => expect(local.rulesGlobal).toEqual(DEFAULT_GLOBAL_RULES.filter((r) => r !== '*.map')));
    expect((local.rulesGlobal as string[]).length).toBe(10);
    expect(within(rulesSection()).queryByText('*.map', { selector: 'code' })).toBeNull();
  });

  it('adds a valid pattern after the existing rules', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.type(within(rulesSection()).getByRole('textbox', { name: 'New pattern' }), '  *.snap ');
    await user.click(within(rulesSection()).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(local.rulesGlobal).toEqual([...DEFAULT_GLOBAL_RULES, '*.snap']));
    expect(ruleRow('*.snap')).toBeTruthy();
  });

  it.each(['!foo', '#foo', '   '])('rejects %j with an inline error and saves nothing', async (bad) => {
    const user = userEvent.setup();
    await renderOptions();
    const input = within(rulesSection()).getByRole('textbox', { name: 'New pattern' });
    await user.type(input, bad);
    await user.click(within(rulesSection()).getByRole('button', { name: 'Add rule' }));
    expect((await within(rulesSection()).findByRole('alert')).textContent).toBe(INVALID);
    expect(local.rulesGlobal).toBeUndefined();
    expect(within(rulesSection()).getAllByRole('listitem')).toHaveLength(11);
  });

  it('does not add a duplicate', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.type(within(rulesSection()).getByRole('textbox', { name: 'New pattern' }), '*.map');
    await user.click(within(rulesSection()).getByRole('button', { name: 'Add rule' }));
    expect((await within(rulesSection()).findByRole('alert')).textContent).toBe('That pattern is already in the list');
    expect(local.rulesGlobal).toBeUndefined();
  });

  it('edits a rule in place', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('button', { name: 'Edit *.map' }));
    const input = within(rulesSection()).getByRole('textbox', { name: 'Pattern' });
    await user.clear(input);
    await user.type(input, '*.snap');
    await user.click(within(rulesSection()).getByRole('button', { name: 'Save' }));
    const expected = DEFAULT_GLOBAL_RULES.map((r) => (r === '*.map' ? '*.snap' : r));
    await waitFor(() => expect(local.rulesGlobal).toEqual(expected));
    expect(ruleRow('*.snap')).toBeTruthy();
  });

  it('refuses to save an edit to an invalid pattern', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('button', { name: 'Edit *.map' }));
    const input = within(rulesSection()).getByRole('textbox', { name: 'Pattern' });
    await user.clear(input);
    await user.type(input, '!x');
    await user.click(within(rulesSection()).getByRole('button', { name: 'Save' }));
    expect((await within(rulesSection()).findByRole('alert')).textContent).toBe(INVALID);
    expect(local.rulesGlobal).toBeUndefined();
    await user.click(within(rulesSection()).getByRole('button', { name: 'Cancel' }));
    expect(within(rulesSection()).queryByRole('textbox', { name: 'Pattern' })).toBeNull();
    expect(ruleRow('*.map')).toBeTruthy();
  });

  it('Restore defaults writes rulesGlobal = null and brings the defaults back', async () => {
    const user = userEvent.setup();
    installChrome({ local: { rulesGlobal: ['only.txt'] } });
    await renderOptions();
    expect(within(rulesSection()).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(rulesSection()).getByRole('button', { name: 'Restore defaults' }));
    await waitFor(() => expect(local.rulesGlobal).toBeNull());
    expect(within(rulesSection()).getAllByRole('listitem')).toHaveLength(11);
  });

  it('shows a failed save inline', async () => {
    const user = userEvent.setup();
    await renderOptions();
    (globalThis as any).chrome.storage.local.set = async () => { throw new Error('quota exceeded'); };
    await user.click(within(rulesSection()).getByRole('button', { name: 'Delete *.map' }));
    expect((await within(rulesSection()).findByRole('alert')).textContent).toContain('quota exceeded');
    expect(ruleRow('*.map')).toBeTruthy();
  });
});

describe('Options: match counts', () => {
  const current = { repoId: alpha.id, files: [file('package-lock.json'), file('a.min.js'), file('src/x.ts')] };

  it('shows how many files each rule matches in the open comparison', async () => {
    installChrome({ session: { currentFiles: current } });
    await renderOptions();
    await waitFor(() => expect(within(ruleRow('*.min.js')).getByText('1 file')).toBeTruthy());
    expect(within(ruleRow('package-lock.json')).getByText('1 file')).toBeTruthy();
    expect(within(ruleRow('*.map')).getByText('0 files')).toBeTruthy();
  });

  it('pluralises', async () => {
    installChrome({ session: { currentFiles: { repoId: alpha.id, files: [file('a.map'), file('b/c.map')] } } });
    await renderOptions();
    expect(await within(ruleRow('*.map')).findByText('2 files')).toBeTruthy();
  });

  it('hides the counts when nothing is open in the review tab', async () => {
    await renderOptions();
    expect(within(rulesSection()).queryByText(/^\d+ files?$/)).toBeNull();
  });

  it('updates live when the review tab publishes a new comparison', async () => {
    await renderOptions();
    expect(within(rulesSection()).queryByText(/^\d+ files?$/)).toBeNull();
    await act(async () => {
      await (globalThis as any).chrome.storage.session.set({ currentFiles: current });
    });
    expect(await within(ruleRow('*.min.js')).findByText('1 file')).toBeTruthy();
  });

  it('counts a repo tab only against that repo\'s comparison', async () => {
    const user = userEvent.setup();
    installChrome({ local: { rulesRepo: { [alpha.id]: ['src/**'], [beta.id]: ['src/**'] } }, session: { currentFiles: current } });
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('tab', { name: 'alpha' }));
    expect(await within(ruleRow('src/**')).findByText('1 file')).toBeTruthy();
    await user.click(within(rulesSection()).getByRole('tab', { name: 'beta' }));
    expect(within(ruleRow('src/**')).queryByText(/files?$/)).toBeNull();
  });
});

describe('Options: Skip rules (repo tabs)', () => {
  it('has a Global tab and one tab per repo, labelled by display name', async () => {
    await renderOptions();
    expect(within(rulesSection()).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Global', 'alpha', 'beta']);
    expect(within(rulesSection()).getByRole('tab', { name: 'Global' }).getAttribute('aria-selected')).toBe('true');
  });

  it('adds migrations/** to rulesRepo[repoId] without touching global rules', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('tab', { name: 'alpha' }));
    expect(within(rulesSection()).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(rulesSection()).queryByRole('button', { name: 'Restore defaults' })).toBeNull();
    await user.type(within(rulesSection()).getByRole('textbox', { name: 'New pattern' }), 'migrations/**');
    await user.click(within(rulesSection()).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(local.rulesRepo).toEqual({ [alpha.id]: ['migrations/**'] }));
    expect(local.rulesGlobal).toBeUndefined();
    expect(ruleRow('migrations/**')).toBeTruthy();
  });

  it('deleting the last repo rule drops that repo key and keeps the others', async () => {
    const user = userEvent.setup();
    installChrome({ local: { rulesRepo: { [alpha.id]: ['a/**'], [beta.id]: ['b/**'] } } });
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('tab', { name: 'alpha' }));
    await user.click(within(rulesSection()).getByRole('button', { name: 'Delete a/**' }));
    await waitFor(() => expect(local.rulesRepo).toEqual({ [beta.id]: ['b/**'] }));
  });

  it('follows rules added elsewhere (the review tab quick action)', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(rulesSection()).getByRole('tab', { name: 'alpha' }));
    await act(async () => {
      await (globalThis as any).chrome.storage.local.set({ rulesRepo: { [alpha.id]: ['gen/**'] } });
    });
    expect(ruleRow('gen/**')).toBeTruthy();
  });
});

describe('Options: layout', () => {
  it('lists every section in the side navigation and shows the helper status', async () => {
    setupHost({ hostInfo: () => ({ version: '0.2.0', gitVersion: '2.50.1', supportsRemergeDiff: true }) });
    await renderOptions();
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Project folders', 'Repos', 'Skip rules', 'Pre-flight checks', 'Review defaults',
      'Open in editor', 'GitHub', 'Appearance', 'Keyboard shortcuts', 'Data',
    ]);
    for (const a of within(nav).getAllByRole('link')) {
      expect(document.getElementById(a.getAttribute('href')!.slice(1))).toBeTruthy();
    }
    expect(await screen.findByText('Helper 0.2.0 · git 2.50.1')).toBeTruthy();
  });

  it('says when the helper cannot be reached', async () => {
    await renderOptions();
    expect(await screen.findByText('Git helper not reachable')).toBeTruthy();
  });
});

describe('Options: pre-flight checks', () => {
  it('switching a built-in check off stores it as disabled', async () => {
    const user = userEvent.setup();
    await renderOptions();
    const box = within(section('Pre-flight checks')).getByRole('switch', { name: /Debug logging/ });
    expect(box.getAttribute('aria-checked')).toBe('true');
    await user.click(box);
    await waitFor(() => expect(local.preflight).toEqual({ disabled: ['console'], custom: [] }));
    expect(box.getAttribute('aria-checked')).toBe('false');
  });

  it('adds a custom check, explains an invalid pattern, and tries a sample line', async () => {
    const user = userEvent.setup();
    await renderOptions();
    const s = section('Pre-flight checks');
    await user.type(within(s).getByRole('textbox', { name: 'Name' }), 'Localhost');
    const pattern = within(s).getByRole('textbox', { name: 'Pattern (regular expression)' });
    await user.type(pattern, 'localhost:(');
    expect(within(s).getByRole('alert').textContent).toMatch(/Unterminated group|unterminated/i);
    expect((within(s).getByRole('button', { name: 'Add check' }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(pattern);
    await user.type(pattern, 'localhost:\\d+');
    await user.type(within(s).getByRole('textbox', { name: 'Try a line' }), 'fetch("http://localhost:3000")');
    expect(s.querySelector('.try-result mark')?.textContent).toBe('localhost:3000');
    await user.click(within(s).getByRole('radio', { name: 'Error' }));
    await user.click(within(s).getByRole('button', { name: 'Add check' }));
    await waitFor(() => expect((local.preflight as any)?.custom).toHaveLength(1));
    expect((local.preflight as any).custom[0]).toMatchObject({ label: 'Localhost', pattern: 'localhost:\\d+', severity: 'error' });
    await user.click(within(s).getByRole('button', { name: 'Delete Localhost' }));
    await waitFor(() => expect((local.preflight as any).custom).toEqual([]));
  });
});

describe('Options: preferences', () => {
  it('review defaults, editor and GitHub settings write prefs', async () => {
    const user = userEvent.setup();
    await renderOptions();
    await user.click(within(section('Review defaults')).getByRole('radio', { name: 'Pre-flight' }));
    await user.click(within(section('Review defaults')).getByRole('switch', { name: 'Hide whitespace changes' }));
    await user.click(within(section('GitHub')).getByRole('switch', { name: /Review locally/ }));
    await waitFor(() => expect(local.prefs).toMatchObject({ diffMode: 'preflight', ignoreWhitespace: true, githubButton: false }));
  });

  it('a custom editor template is checked before it is used', async () => {
    const user = userEvent.setup();
    await renderOptions();
    const s = section('Open in editor');
    await user.click(within(s).getByRole('radio', { name: 'Custom' }));
    const input = within(s).getByRole('textbox', { name: 'URL template' });
    await user.type(input, 'javascript:alert(1){path}');
    expect(within(s).getByRole('alert').textContent).toContain("can't open an editor");
    await user.click(within(s).getByRole('button', { name: 'JetBrains IDEs' }));
    await waitFor(() => expect((local.prefs as any).editorTemplate).toBe('idea://open?file={path}&line={line}'));
    expect(within(s).getByText(/idea:\/\/open\?file=\/Users\/you\/projects\/app\/src\/app\.ts&line=42/)).toBeTruthy();
  });

  it('recognises a pasted GitHub link and says which local repo it matches', async () => {
    const user = userEvent.setup();
    setupHost({ discoverRepos: () => [{ ...alpha, remotes: ['git@github.com:acme/alpha.git'] }, beta] });
    await renderOptions();
    const s = section('GitHub');
    await user.type(within(s).getByRole('textbox', { name: 'GitHub link' }), 'https://github.com/acme/alpha/compare/main...topic');
    await waitFor(() => expect(within(s).getByRole('status').textContent).toContain('main…topic'));
    expect(within(s).getByRole('status').textContent).toContain('alpha');
    expect((within(s).getByRole('button', { name: 'Open locally' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Options: data', () => {
  it('counts what is stored and clears Viewed ticks after confirming', async () => {
    installChrome({ local: { viewed: { a: '1', b: '2' }, notes: { k: [{ id: 'n' }] } } });
    const user = userEvent.setup();
    await renderOptions();
    const s = section('Data');
    await waitFor(() => expect(within(s).getByText('Viewed ticks').nextElementSibling?.textContent).toBe('2'));
    await user.click(within(s).getAllByRole('button', { name: 'Clear' })[0]);
    expect(within(s).getByRole('alertdialog').textContent).toContain('Clear 2 Viewed ticks');
    await user.click(within(s).getByRole('button', { name: 'Clear ticks' }));
    await waitFor(() => expect(local.viewed).toEqual({}));
    expect(local.notes).toEqual({ k: [{ id: 'n' }] });
  });
});
