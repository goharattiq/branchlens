import { describe, it, expect, vi, beforeEach } from 'vitest';
import { storage } from '../src/lib/storage';

type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void;

function installChromeStub() {
  const data: Record<string, unknown> = {};
  const listeners: Listener[] = [];
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
        set: async (items: Record<string, unknown>) => {
          const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: data[k], newValue: v };
            data[k] = v;
          }
          listeners.forEach((l) => l(changes, 'local'));
        },
      },
      onChanged: {
        addListener: (l: Listener) => listeners.push(l),
        removeListener: (l: Listener) => listeners.splice(listeners.indexOf(l), 1),
      },
    },
  };
  return { listeners };
}

let stub: ReturnType<typeof installChromeStub>;
beforeEach(() => { stub = installChromeStub(); });

describe('storage', () => {
  it('returns defaults for unset keys', async () => {
    expect(await storage.get('repoCache')).toBeNull();
    expect(await storage.get('hiddenRepos')).toEqual([]);
    expect(await storage.get('repoState')).toEqual({});
    expect(await storage.get('rulesGlobal')).toBeNull();
    expect(await storage.get('rulesRepo')).toEqual({});
    expect(await storage.get('viewed')).toEqual({});
    expect(await storage.get('prefs')).toEqual({ diffMode: 'unified' });
  });

  it('does not share default objects between reads', async () => {
    const a = await storage.get('rulesRepo');
    a.x = ['y'];
    expect(await storage.get('rulesRepo')).toEqual({});
  });

  it('round-trips set then get', async () => {
    await storage.set('hiddenRepos', ['a', 'b']);
    await storage.set('prefs', { diffMode: 'split' });
    expect(await storage.get('hiddenRepos')).toEqual(['a', 'b']);
    expect(await storage.get('prefs')).toEqual({ diffMode: 'split' });
  });

  it('onChange fires for its key only, with the new value', async () => {
    const cb = vi.fn();
    storage.onChange('hiddenRepos', cb);
    await storage.set('viewed', { k: 'sha' });
    expect(cb).not.toHaveBeenCalled();
    await storage.set('hiddenRepos', ['z']);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(['z']);
  });

  it('onChange passes the default when the key is removed', async () => {
    const cb = vi.fn();
    storage.onChange('hiddenRepos', cb);
    stub.listeners.forEach((l) => l({ hiddenRepos: { oldValue: ['a'] } }, 'local'));
    expect(cb).toHaveBeenCalledWith([]);
  });

  it('onChange ignores other storage areas and unsubscribes', async () => {
    const cb = vi.fn();
    const off = storage.onChange('hiddenRepos', cb);
    stub.listeners.forEach((l) => l({ hiddenRepos: { newValue: ['a'] } }, 'sync'));
    expect(cb).not.toHaveBeenCalled();
    off();
    await storage.set('hiddenRepos', ['q']);
    expect(cb).not.toHaveBeenCalled();
  });
});
