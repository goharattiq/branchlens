import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import type { CompareSummary, FileChange } from '../../shared/types';

const host = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/lib/hostClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/hostClient')>();
  return { ...actual, hostClient: { call: (...a: unknown[]) => host.call(...a) } };
});

import { FilesPane } from '../src/review/FilesPane';
import type { CommitView } from '../src/review/useCommitView';
import { onCurrentFiles, publishCurrentFiles, readCurrentFiles } from '../src/lib/currentFiles';

const file = (path: string): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 0, oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40),
});
const REPO = '/p/alpha/.git';
const summaryOf = (...paths: string[]): CompareSummary => ({
  mergeBase: 'm', baseSha: 'b', compareSha: 'c', commits: [], files: paths.map(file),
});
const allView: CommitView = {
  selection: { kind: 'all' }, hint: null, data: null, select: () => {}, showAll: () => {}, retry: () => {},
};

let session: Record<string, unknown>;
let sessionSet: ReturnType<typeof vi.fn>;
let listeners: Array<(c: Record<string, { newValue?: unknown }>, area: string) => void>;

function installChrome(withSession = true) {
  session = {};
  listeners = [];
  sessionSet = vi.fn(async (items: Record<string, unknown>) => { Object.assign(session, structuredClone(items)); });
  (globalThis as any).chrome = {
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      ...(withSession
        ? { session: { get: async (k: string) => (k in session ? { [k]: session[k] } : {}), set: sessionSet } }
        : {}),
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

describe('currentFiles helpers', () => {
  it('round-trips through session storage', async () => {
    expect(await readCurrentFiles()).toBeNull();
    await publishCurrentFiles(REPO, [file('a.ts')]);
    expect(await readCurrentFiles()).toEqual({ repoId: REPO, files: [file('a.ts')] });
  });

  it('never throws when session storage is missing or rejects', async () => {
    installChrome(false);
    await expect(publishCurrentFiles(REPO, [])).resolves.toBeUndefined();
    expect(await readCurrentFiles()).toBeNull();
    installChrome();
    sessionSet.mockRejectedValue(new Error('quota'));
    await expect(publishCurrentFiles(REPO, [])).resolves.toBeUndefined();
  });

  it('notifies only for session-area changes of currentFiles; null when cleared', () => {
    const cb = vi.fn();
    const off = onCurrentFiles(cb);
    listeners.forEach((l) => l({ currentFiles: { newValue: { repoId: REPO, files: [] } } }, 'local'));
    listeners.forEach((l) => l({ other: { newValue: 1 } }, 'session'));
    expect(cb).not.toHaveBeenCalled();
    listeners.forEach((l) => l({ currentFiles: { newValue: { repoId: REPO, files: [] } } }, 'session'));
    expect(cb).toHaveBeenLastCalledWith({ repoId: REPO, files: [] });
    listeners.forEach((l) => l({ currentFiles: {} }, 'session'));
    expect(cb).toHaveBeenLastCalledWith(null);
    off();
    expect(listeners).toHaveLength(0);
  });
});

describe('FilesPane publishes the open comparison', () => {
  const pane = (summary: CompareSummary, view: CommitView = allView) => (
    <FilesPane summary={summary} repoId={REPO} base="main" compare="feat" view={view} onProgress={() => {}} />
  );

  it('writes { repoId, files } for the full-branch view and again when the file list changes', async () => {
    const s1 = summaryOf('a.ts', 'b.ts');
    const { rerender } = render(pane(s1));
    await waitFor(() => expect(session.currentFiles).toEqual({ repoId: REPO, files: s1.files }));
    const s2 = summaryOf('a.ts', 'b.ts', 'c.ts');
    rerender(pane(s2));
    await waitFor(() => expect(session.currentFiles).toEqual({ repoId: REPO, files: s2.files }));
    expect(sessionSet).toHaveBeenCalledTimes(2);
  });

  it('does not rewrite on an unrelated re-render', async () => {
    const s1 = summaryOf('a.ts');
    const { rerender } = render(pane(s1));
    await waitFor(() => expect(sessionSet).toHaveBeenCalledTimes(1));
    rerender(pane(s1, { ...allView, hint: 'x' }));
    expect(sessionSet).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite it with a commit view', async () => {
    const view: CommitView = {
      ...allView, selection: { kind: 'commit', sha: 'abc' },
      data: { status: 'ready', files: [file('only.ts')], from: 'f', to: 't' },
    };
    render(pane(summaryOf('a.ts', 'b.ts'), view));
    await new Promise((r) => setTimeout(r, 20));
    expect(sessionSet).not.toHaveBeenCalled();
  });

  it('renders without session storage', () => {
    installChrome(false);
    expect(() => render(pane(summaryOf('a.ts')))).not.toThrow();
  });
});
