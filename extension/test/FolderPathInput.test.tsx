import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { FolderPathInput } from '../src/ui/FolderPathInput';
import { __resetHostInfo } from '../src/lib/helperInfo';

const HOME = '/Users/me';
type Handler = (params: any) => unknown;
let handlers: Record<string, Handler>;
const calls = (m: string) => host.call.mock.calls.filter((c) => c[0] === m);

function setupHost(supported: boolean, over: Record<string, Handler> = {}) {
  handlers = {
    hostInfo: () => ({ version: '0.3.0', gitVersion: '2.50.1', ...(supported ? { supportsListDirs: true } : {}) }),
    listDirs: ({ prefix }: { prefix: string }) => ({
      dirs: prefix.startsWith('~/p') ? [`${HOME}/projects`, `${HOME}/pictures`] : [],
      home: HOME,
    }),
    ...over,
  };
  host.call.mockImplementation(async (method: string, params: unknown) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected host call ${method}`);
    return h(params);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  // Testing Library only drains its own timers under fake clocks when it can see a `jest` global.
  (globalThis as any).jest = { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) };
  __resetHostInfo();
  host.call.mockReset();
});
afterEach(() => {
  cleanup();
  delete (globalThis as any).jest;
  vi.useRealTimers();
});

function Harness({ onSubmit, initial = '' }: { onSubmit(v: string): void; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <FolderPathInput value={value} onChange={setValue} onSubmit={onSubmit} ariaLabel="Folder path" placeholder="~/projects" />
      <output data-testid="value">{value}</output>
    </>
  );
}

const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const value = () => screen.getByTestId('value').textContent;
const input = () => screen.getByRole('combobox', { name: 'Folder path' });
const optionLabels = () => screen.queryAllByRole('option').map((o) => o.textContent);

async function setup(supported = true, over: Record<string, Handler> = {}, initial = '') {
  setupHost(supported, over);
  const onSubmit = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<Harness onSubmit={onSubmit} initial={initial} />);
  await flush();
  return { onSubmit, user };
}

/** Types into the input and lets the debounce and the answer through. */
async function typeAndWait(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(input(), text);
  await flush(150);
}

describe('FolderPathInput', () => {
  it('looks up a typed prefix once, after 150 ms, and lists the folders with home shown as ~', async () => {
    const { user } = await setup();
    await user.type(input(), '~/pro');
    expect(calls('listDirs')).toHaveLength(0);
    await flush(149);
    expect(calls('listDirs')).toHaveLength(0);
    await flush(1);
    expect(calls('listDirs')).toEqual([['listDirs', { prefix: '~/pro' }]]);
    expect(optionLabels()).toEqual(['~/projects', '~/pictures']);
    expect(input().getAttribute('aria-expanded')).toBe('true');
  });

  it('does not look anything up, or show a list, for a bare ~', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~');
    expect(calls('listDirs')).toHaveLength(0);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('shows no list when nothing matches', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/zzz');
    expect(calls('listDirs')).toHaveLength(1);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('moves with the arrow keys and points aria-activedescendant at the highlighted option', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await user.keyboard('{ArrowDown}');
    const [first, second] = screen.getAllByRole('option');
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(first.id);
    expect(input().getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);
    await user.keyboard('{ArrowDown}');
    expect(second.getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
  });

  it('accepts the highlighted option with Tab as ~/…/ and looks up the next level', async () => {
    const { user } = await setup(true, {
      listDirs: ({ prefix }) => ({
        dirs: prefix === '~/pro' ? [`${HOME}/projects`] : prefix === '~/projects/' ? [`${HOME}/projects/app`] : [],
        home: HOME,
      }),
    });
    await typeAndWait(user, '~/pro');
    await user.keyboard('{ArrowDown}{Tab}');
    expect(value()).toBe('~/projects/');
    await flush(150);
    expect(calls('listDirs').map((c) => c[1])).toEqual([{ prefix: '~/pro' }, { prefix: '~/projects/' }]);
    expect(optionLabels()).toEqual(['~/projects/app']);
    expect(document.activeElement).toBe(input());
  });

  it('accepts with the right arrow at the end of the input', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{ArrowDown}{ArrowRight}');
    expect(value()).toBe('~/projects/');
  });

  it('does not accept with the right arrow while the caret is not at the end', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{ArrowDown}{ArrowLeft}');
    expect(value()).toBe('~/pro');
  });

  it('leaves Tab alone when nothing is highlighted', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{Tab}');
    expect(value()).toBe('~/pro');
    expect(document.activeElement).not.toBe(input());
  });

  it('submits the highlighted option, not the half-typed text, on Enter', async () => {
    const { user, onSubmit } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('~/projects');
  });

  it('submits the typed value on Enter when nothing is highlighted', async () => {
    const { user, onSubmit } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('~/pro');
  });

  it('hovering an option does not change what Enter submits', async () => {
    const { user, onSubmit } = await setup();
    await typeAndWait(user, '~/pro');
    await user.hover(screen.getByRole('option', { name: '~/pictures' }));
    expect(screen.getAllByRole('option').every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('~/pro');
  });

  it('hovering does not make Tab accept', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    await user.hover(screen.getByRole('option', { name: '~/pictures' }));
    await user.keyboard('{Tab}');
    expect(value()).toBe('~/pro');
  });

  it('a keyboard highlight is not moved by a pointer resting on another option', async () => {
    const { user, onSubmit } = await setup();
    await typeAndWait(user, '~/pro');
    await user.keyboard('{ArrowDown}');
    await user.hover(screen.getByRole('option', { name: '~/pictures' }));
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('~/projects');
  });

  it('treats a null answer as no suggestions', async () => {
    const { user } = await setup(true, { listDirs: () => null });
    await typeAndWait(user, '~/pro');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('shows full paths when the answer carries no home', async () => {
    const { user } = await setup(true, { listDirs: () => ({ dirs: ['/Users/me/projects'] }) });
    await typeAndWait(user, '~/pro');
    expect(optionLabels()).toEqual(['/Users/me/projects']);
  });

  it('ignores a slow answer for an older prefix', async () => {
    let releaseSlow!: () => void;
    const slow = new Promise<void>((r) => { releaseSlow = r; });
    const { user } = await setup(true, {
      listDirs: async ({ prefix }) => {
        if (prefix === '~/p') { await slow; return { dirs: [`${HOME}/p-old`], home: HOME }; }
        return { dirs: [`${HOME}/projects`], home: HOME };
      },
    });
    await user.type(input(), '~/p');
    await flush(150);
    await user.type(input(), 'ro');
    await flush(150);
    expect(optionLabels()).toEqual(['~/projects']);
    await act(async () => { releaseSlow(); await vi.advanceTimersByTimeAsync(0); });
    expect(optionLabels()).toEqual(['~/projects']);
  });

  it('hides suggestions for an older prefix while the next answer is on its way', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    expect(optionLabels()).toHaveLength(2);
    await user.type(input(), 'j');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes the list on Escape, and Escape on a closed list does nothing more', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(value()).toBe('~/pro');
  });

  it('accepts an option by clicking it', async () => {
    const { user } = await setup();
    await typeAndWait(user, '~/pro');
    await user.click(screen.getByRole('option', { name: '~/pictures' }));
    expect(value()).toBe('~/pictures/');
  });

  it('without supportsListDirs it is a plain textbox and never calls listDirs', async () => {
    const { user, onSubmit } = await setup(false);
    const box = screen.getByRole('textbox', { name: 'Folder path' });
    expect(screen.queryByRole('combobox')).toBeNull();
    await user.type(box, '~/pro');
    await flush(500);
    expect(calls('listDirs')).toHaveLength(0);
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('~/pro');
  });

  it('is a plain textbox when the helper cannot be reached', async () => {
    const { user } = await setup(true, { hostInfo: () => { throw new Error('down'); } });
    await user.type(screen.getByRole('textbox', { name: 'Folder path' }), '~/pro');
    await flush(500);
    expect(calls('listDirs')).toHaveLength(0);
  });

  it('shows no list when the lookup fails', async () => {
    const { user } = await setup(true, { listDirs: () => { throw new Error('boom'); } });
    await typeAndWait(user, '~/pro');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
