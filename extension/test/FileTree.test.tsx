import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';
import { buildNodes, buildTree, dirPaths, filterFiles, FileTree, type TreeNode } from '../src/review/FileTree';
import { FilesTab } from '../src/review/FilesTab';

const file = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path, oldPath: null, status: 'M', additions: 1, deletions: 0,
  oldBlob: '1'.repeat(40), newBlob: '2'.repeat(40), ...over,
});

function installChrome(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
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

beforeEach(() => installChrome());
afterEach(cleanup);

describe('buildTree', () => {
  it('compacts single-child directory chains', () => {
    const tree = buildTree([file('src/api/users.py'), file('src/api/auth.py')]);
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe('src/api');
    expect(tree[0].path).toBe('src/api');
    expect(tree[0].children!.map((c) => c.name)).toEqual(['auth.py', 'users.py']);
    expect(tree[0].children![0].file!.path).toBe('src/api/auth.py');
  });

  it('keeps a directory that branches, and lists directories before files', () => {
    const tree = buildTree([file('README.md'), file('src/a.ts'), file('src/api/b.ts'), file('src/api/c.ts')]);
    expect(tree.map((n) => n.name)).toEqual(['src', 'README.md']);
    const src = tree[0];
    expect(src.children!.map((n) => n.name)).toEqual(['api', 'a.ts']);
  });

  it('does not merge a directory with a single file child into the file', () => {
    const tree = buildTree([file('docs/guide.md')]);
    expect(tree[0].name).toBe('docs');
    expect(tree[0].children![0].name).toBe('guide.md');
  });

  it('handles paths with spaces and unicode', () => {
    const tree = buildTree([file('dir with space/ünï "q".txt')]);
    expect(tree[0].name).toBe('dir with space');
    expect(tree[0].children![0].name).toBe('ünï "q".txt');
  });
});

describe('filterFiles', () => {
  const files = [
    file('src/api/users.py'),
    file('src/api/auth.py'),
    file('new/name.ts', { status: 'R', oldPath: 'old/Legacy.ts' }),
  ];
  it('is a case-insensitive substring match on path', () => {
    expect(filterFiles(files, 'USER').map((f) => f.path)).toEqual(['src/api/users.py']);
  });
  it('also matches the old path of a rename', () => {
    expect(filterFiles(files, 'legacy').map((f) => f.path)).toEqual(['new/name.ts']);
  });
  it('returns everything for an empty or blank query', () => {
    expect(filterFiles(files, '')).toHaveLength(3);
    expect(filterFiles(files, '  ')).toHaveLength(3);
  });
});

describe('FileTree', () => {
  const files = [file('src/api/users.py'), file('src/api/auth.py'), file('package-lock.json'), file('z.txt')];
  const stateFor = (f: FileChange) =>
    f.path === 'package-lock.json' ? 'skipped' : f.path === 'src/api/auth.py' ? 'viewed' : 'unreviewed';

  it('shows status icons by label: unreviewed, viewed, skipped (skipped greyed)', () => {
    const nodes: TreeNode[] = buildTree(files);
    render(<FileTree nodes={nodes} stateFor={stateFor} activePath={null} onSelect={() => {}} />);
    const row = (name: string) => screen.getByText(name).closest('[data-path]') as HTMLElement;
    expect(within(row('users.py')).getByLabelText('unreviewed').querySelector('svg')).toBeTruthy();
    expect(within(row('auth.py')).getByLabelText('viewed').querySelector('svg')).toBeTruthy();
    expect(within(row('package-lock.json')).getByLabelText('skipped').querySelector('svg')).toBeTruthy();
    expect(row('package-lock.json').getAttribute('data-skipped')).toBe('true');
  });

  it('renders the compacted directory name and collapses on click', async () => {
    const user = userEvent.setup();
    render(<FileTree nodes={buildTree(files)} stateFor={stateFor} activePath={null} onSelect={() => {}} />);
    // The leading folders are dimmed in their own span, so the row is matched by its label.
    const dir = () => screen.getByRole('button', { name: /^src\/api,/ });
    expect(dir().textContent).toContain('src/api');
    expect(screen.getByText('users.py')).toBeTruthy();
    await user.click(dir());
    expect(screen.queryByText('users.py')).toBeNull();
    await user.click(dir());
    expect(screen.getByText('users.py')).toBeTruthy();
  });

  it('shows a rename as old → new', () => {
    const renamed = file('src/new.ts', { status: 'R', oldPath: 'src/old.ts' });
    render(<FileTree nodes={buildTree([renamed, file('src/x.ts')])} stateFor={() => 'unreviewed'} activePath={null} onSelect={() => {}} />);
    expect(screen.getByText('old.ts → new.ts')).toBeTruthy();
  });

  it('shows full paths for a rename across directories', () => {
    const renamed = file('b/new.ts', { status: 'R', oldPath: 'a/old.ts' });
    render(<FileTree nodes={buildTree([renamed])} stateFor={() => 'unreviewed'} activePath={null} onSelect={() => {}} />);
    expect(screen.getByText('a/old.ts → b/new.ts')).toBeTruthy();
  });

  it('calls onSelect with the file when a file is clicked', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<FileTree nodes={buildTree(files)} stateFor={stateFor} activePath={null} onSelect={onSelect} />);
    await user.click(screen.getByText('z.txt'));
    expect(onSelect).toHaveBeenCalledWith('z.txt');
  });
});

describe('FileTree in the Files tab', () => {
  it('clicking a file scrolls its card into view and reports it active', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const onActive = vi.fn();
    const user = userEvent.setup();
    const files = [file('src/a.ts'), file('src/b.ts')];
    render(
      <FilesTab files={files} from="m" to="c" repoId="r" base="main" compare="feat" onActiveFileChange={onActive} />,
    );
    const tree = await screen.findByRole('navigation', { name: 'File tree' });
    await user.click(within(tree).getByText('b.ts'));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(screen.getByTestId('card-src/b.ts'));
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    expect(onActive).toHaveBeenCalledWith('src/b.ts');
    delete (Element.prototype as any).scrollIntoView;
  });

  it('does not crash where scrollIntoView is unavailable', async () => {
    const user = userEvent.setup();
    render(<FilesTab files={[file('a.ts')]} from="m" to="c" repoId="r" base="main" compare="feat" />);
    const tree = await screen.findByRole('navigation', { name: 'File tree' });
    await user.click(within(tree).getByText('a.ts'));
    expect(screen.getByTestId('card-a.ts')).toBeTruthy();
  });
});

describe('buildNodes', () => {
  const files = [
    file('src/api/users.py', { additions: 2, deletions: 1 }),
    file('src/app.ts', { additions: 50, deletions: 40 }),
    file('README.md', { status: 'A', additions: 10, deletions: 0 }),
    file('docs/old.md', { status: 'D', additions: 0, deletions: 7 }),
  ];
  const names = (nodes: TreeNode[]) => nodes.map((n) => n.name);

  it('groups by folder with one heading per directory and no nesting', () => {
    const nodes = buildNodes(files, 'folders', 'path');
    expect(names(nodes)).toEqual(['/', 'docs', 'src', 'src/api']);
    expect(nodes.every((n) => n.children!.every((c) => c.file))).toBe(true);
    expect(nodes[0].children!.map((c) => c.file!.path)).toEqual(['README.md']);
  });

  it('groups by status, in git order, leaving empty groups out', () => {
    const nodes = buildNodes(files, 'status', 'path');
    expect(names(nodes)).toEqual(['Added', 'Modified', 'Deleted']);
    expect(nodes[1].children!.map((c) => c.file!.path)).toEqual(['src/api/users.py', 'src/app.ts']);
  });

  it('lists every file at the top level when flat', () => {
    const nodes = buildNodes(files, 'flat', 'path');
    expect(nodes.map((n) => n.path)).toEqual(['README.md', 'docs/old.md', 'src/api/users.py', 'src/app.ts']);
    expect(nodes.every((n) => n.file)).toBe(true);
  });

  it('sorts by churn, biggest first, with directories still above files', () => {
    const nodes = buildNodes(files, 'tree', 'changes');
    // src (93 changed lines) before docs (7); files after directories.
    expect(names(nodes)).toEqual(['src', 'docs', 'README.md']);
    expect(names(nodes[0].children!)).toEqual(['api', 'app.ts']);
    expect(names(buildNodes(files, 'flat', 'changes'))).toEqual(['app.ts', 'README.md', 'old.md', 'users.py']);
  });

  it('sorts a flat list by status: added, modified, renamed, deleted', () => {
    expect(buildNodes(files, 'flat', 'status').map((n) => n.file!.status)).toEqual(['A', 'M', 'M', 'D']);
  });

  it('totals the files and the line counts under every directory', () => {
    const src = buildNodes(files, 'tree', 'path').find((n) => n.name === 'src')!;
    expect(src.stats).toEqual({ files: 2, additions: 52, deletions: 41 });
  });

  it('lists every directory path, for collapse-all', () => {
    expect(dirPaths(buildNodes(files, 'tree', 'path'))).toEqual(['docs', 'src', 'src/api']);
    expect(dirPaths(buildNodes(files, 'flat', 'path'))).toEqual([]);
  });
});

describe('FileTree directory rows', () => {
  const files = [file('src/a.ts'), file('src/b.ts'), file('docs/x.md')];

  it('shows the file count and marks a directory done once nothing in it is unreviewed', () => {
    const stateFor = (f: FileChange) => (f.path.startsWith('src/') ? 'viewed' as const : 'unreviewed' as const);
    render(<FileTree nodes={buildTree(files)} stateFor={stateFor} activePath={null} onSelect={() => {}} />);
    const src = screen.getByRole('button', { name: /^src, 2 files/ });
    expect(src.className).toContain('is-done');
    expect(within(src).getByLabelText('all reviewed')).toBeTruthy();
    const docs = screen.getByRole('button', { name: /^docs, 1 file/ });
    expect(docs.className).not.toContain('is-done');
  });

  it('is controlled when a collapsed set is passed in', async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();
    render(
      <FileTree
        nodes={buildTree(files)} stateFor={() => 'unreviewed'} activePath={null} onSelect={() => {}}
        collapsed={new Set(['src'])} onCollapsedChange={onCollapsedChange}
      />,
    );
    expect(screen.queryByText('a.ts')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^docs, 1 file/ }));
    expect([...onCollapsedChange.mock.calls[0][0]]).toEqual(['src', 'docs']);
  });

  it('shows a whole path with the file name last when asked for full paths', () => {
    render(
      <FileTree nodes={buildNodes(files, 'flat', 'path')} stateFor={() => 'unreviewed'} activePath={null} onSelect={() => {}} fullPaths />,
    );
    const row = screen.getByText('x.md').closest('[data-path]') as HTMLElement;
    expect(row.textContent).toContain('docs/x.md');
  });
});
