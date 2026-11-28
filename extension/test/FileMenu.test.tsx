import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { suggestRule } from '../src/review/FileMenu';
import { countMatches, effectiveRules, isValidPattern, matchSkip } from '../src/lib/rules';
import { FilesTab } from '../src/review/FilesTab';

const file = (path: string): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 0, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40),
});

const REPO = '/p/alpha/.git';
const files = [file('src/gen/api.py'), file('src/keep.py')];

let data: Record<string, unknown>;
let listeners: Array<(c: Record<string, { newValue?: unknown }>, area: string) => void>;

function installChrome(initial: Record<string, unknown> = {}) {
  data = { ...initial };
  listeners = [];
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
        set: async (items: Record<string, unknown>) => {
          Object.assign(data, structuredClone(items));
          const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]));
          act(() => { listeners.forEach((l) => l(changes, 'local')); });
        },
      },
      onChanged: {
        addListener: (l: any) => { listeners.push(l); },
        removeListener: (l: any) => { listeners = listeners.filter((x) => x !== l); },
      },
    },
  };
}

beforeEach(() => {
  installChrome();
  host.call.mockReset();
  host.call.mockImplementation(() => new Promise(() => {}));
});
afterEach(cleanup);

const row = (path: string) => document.querySelector(`.tree-file[data-path="${path}"]`) as HTMLElement;

async function openEditor(user: ReturnType<typeof userEvent.setup>, path: string) {
  await user.click(await screen.findByRole('button', { name: `Actions for ${path}` }));
  await user.click(screen.getByRole('menuitem', { name: 'Skip files like this…' }));
  return screen.getByRole('textbox', { name: 'Skip rule' }) as HTMLInputElement;
}

describe('suggestRule', () => {
  it('turns compound extensions into a recursive extension rule', () => {
    expect(suggestRule('web/dist/app.min.js')).toBe('**/*.min.js');
    expect(suggestRule('types/index.d.ts')).toBe('**/*.d.ts');
    expect(suggestRule('deps/yarn.lock')).toBe('**/*.lock');
    expect(suggestRule('app.min.js')).toBe('**/*.min.js');
  });

  it('uses the exact path for everything else', () => {
    expect(suggestRule('src/gen/api.py')).toBe('src/gen/api.py');
    expect(suggestRule('a/b.min.css')).toBe('a/b.min.css');
    expect(suggestRule('lib/min.js')).toBe('lib/min.js');
  });

  it('only treats the compound extension as a suffix', () => {
    expect(suggestRule('a.d.ts.map')).toBe('a.d.ts.map');
    expect(suggestRule('x.lock')).toBe('**/*.lock');
  });

  it.each(['app/[id]/page.tsx', 'docs/what?.md', '#notes.txt', '!important.txt', 'a/b*c\\d.txt', 'src/gen/api.py'])(
    'suggests a valid rule that matches exactly %j',
    (path) => {
      const rule = suggestRule(path);
      expect(isValidPattern(rule)).toBe(true);
      const f = file(path);
      expect(matchSkip(f, effectiveRules([rule], undefined))?.pattern).toBe(rule);
      expect(countMatches(rule, [f, file('other/file.txt')])).toBe(1);
    },
  );

  it('leaves ? unescaped, because `ignore` cannot match a literal ? through an escape', () => {
    expect(suggestRule('docs/what?.md')).toBe('docs/what?.md');
  });

  it('does not let an escaped path match its look-alikes', () => {
    expect(countMatches(suggestRule('app/[id]/page.tsx'), [file('app/i/page.tsx'), file('app/d/page.tsx')])).toBe(0);
    expect(countMatches(suggestRule('a/b*c.txt'), [file('a/bXc.txt'), file('a/bc.txt')])).toBe(0);
  });
});

describe('"Skip files like this" in the file tree', () => {
  const renderTab = () =>
    render(<FilesTab files={files} from="m" to="c" repoId={REPO} base="main" compare="feat" />);

  it('opens an editable input prefilled with the suggested rule', async () => {
    const user = userEvent.setup();
    renderTab();
    const input = await openEditor(user, 'src/gen/api.py');
    expect(input.value).toBe('src/gen/api.py');
    await user.clear(input);
    await user.type(input, 'src/gen/**');
    expect(input.value).toBe('src/gen/**');
  });

  it('appends the confirmed rule to rulesRepo[repoId] and skips the file live', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('navigation', { name: 'File tree' });
    expect(row('src/gen/api.py').getAttribute('data-skipped')).toBe('false');
    const input = await openEditor(user, 'src/gen/api.py');
    await user.clear(input);
    await user.type(input, 'src/gen/**');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(data.rulesRepo).toEqual({ [REPO]: ['src/gen/**'] }));
    await waitFor(() => expect(row('src/gen/api.py').getAttribute('data-skipped')).toBe('true'));
    expect(row('src/keep.py').getAttribute('data-skipped')).toBe('false');
    expect(screen.queryByRole('textbox', { name: 'Skip rule' })).toBeNull();
  });

  it('keeps existing repo rules and other repos, and never adds a duplicate', async () => {
    installChrome({ rulesRepo: { [REPO]: ['a/**'], other: ['x'] } });
    const user = userEvent.setup();
    renderTab();
    let input = await openEditor(user, 'src/gen/api.py');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(data.rulesRepo).toEqual({ [REPO]: ['a/**', 'src/gen/api.py'], other: ['x'] }));
    input = await openEditor(user, 'src/gen/api.py');
    expect(input.value).toBe('src/gen/api.py');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Skip rule' })).toBeNull());
    expect((data.rulesRepo as any)[REPO]).toEqual(['a/**', 'src/gen/api.py']);
  });

  it('shows an inline error for an invalid pattern and saves nothing', async () => {
    const user = userEvent.setup();
    renderTab();
    const input = await openEditor(user, 'src/gen/api.py');
    await user.clear(input);
    await user.type(input, '!keep');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Patterns can't be empty, start with ! or start with #");
    expect(data.rulesRepo).toBeUndefined();
    expect(screen.getByRole('textbox', { name: 'Skip rule' })).toBeTruthy();
  });

  it('Cancel and Escape close the editor without saving', async () => {
    const user = userEvent.setup();
    renderTab();
    await openEditor(user, 'src/gen/api.py');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Skip rule' })).toBeNull();
    await openEditor(user, 'src/gen/api.py');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Skip rule' })).toBeNull();
    expect(data.rulesRepo).toBeUndefined();
  });

  it('closes the menu on an outside click', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByRole('button', { name: 'Actions for src/gen/api.py' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('reports a failed save inline and keeps the editor open', async () => {
    const user = userEvent.setup();
    renderTab();
    const input = await openEditor(user, 'src/gen/api.py');
    (globalThis as any).chrome.storage.local.set = async () => { throw new Error('quota exceeded'); };
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect((await screen.findByRole('alert')).textContent).toContain('quota exceeded');
    expect(input.isConnected).toBe(true);
  });
});
