import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import type { FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { DiffCard } from '../src/review/DiffCard';
import { __clearDiffCache } from '../src/review/DiffView';

const f: FileChange = {
  path: 'a.py', oldPath: null, status: 'M', additions: 1, deletions: 1,
  oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40),
};

const renderCard = () =>
  render(
    <DiffCard
      file={f} from="F" to="T" repoId="/r/.git" mode="unified" skippedBy={null} viewedState="unviewed"
      onToggleViewed={() => {}} expanded onToggleExpanded={() => {}} registerRef={() => {}}
    />,
  );

beforeEach(() => {
  host.call.mockReset();
  host.call.mockResolvedValue({ kind: 'diff', text: '@@ -1 +1 @@\n-a\n+b\n', nextChunk: null });
  __clearDiffCache();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('DiffCard lazy mount', () => {
  it('does not load the diff until the card nears the viewport (rootMargin 800px)', async () => {
    let trigger: (e: Array<{ isIntersecting: boolean }>) => void = () => {};
    let opts: IntersectionObserverInit | undefined;
    class IO {
      constructor(cb: any, o?: IntersectionObserverInit) { trigger = cb; opts = o; }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', IO);
    renderCard();
    expect(host.call).not.toHaveBeenCalled();
    expect(opts?.rootMargin).toBe('800px');
    act(() => trigger([{ isIntersecting: false }]));
    expect(host.call).not.toHaveBeenCalled();
    act(() => trigger([{ isIntersecting: true }]));
    await screen.findByText('@@ -1 +1 @@');
    expect(host.call).toHaveBeenCalledTimes(1);
  });

  it('mounts immediately when IntersectionObserver is unavailable', async () => {
    renderCard();
    await waitFor(() => expect(host.call).toHaveBeenCalledTimes(1));
    await screen.findByText('@@ -1 +1 @@');
  });
});
