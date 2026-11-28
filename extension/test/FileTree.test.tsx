import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileChange } from '../../shared/types';
import { buildTree, filterFiles, FileTree, type TreeNode } from '../src/review/FileTree';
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
    expect(screen.getByText('src/api')).toBeTruthy();
    expect(screen.getByText('users.py')).toBeTruthy();
    await user.click(screen.getByText('src/api'));
    expect(screen.queryByText('users.py')).toBeNull();
    await user.click(screen.getByText('src/api'));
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
