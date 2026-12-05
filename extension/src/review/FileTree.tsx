import { useState } from 'react';
import type { FileChange, FileStatus, UncommittedKind } from '../../../shared/types';
import { fileIcon, Icon, type IconName } from '../ui/Icon';
import type { TreeGroup, TreeSort } from '../lib/treeView';
import { tip } from '../ui/Tooltip';

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
  file?: FileChange;
  /** Directories and group headers: totals for every file under them. */
  stats?: NodeStats;
  /** Group headers use their own icon instead of the folder one. */
  icon?: IconName;
}

export interface NodeStats { files: number; additions: number; deletions: number }

export type TreeFileState = 'unreviewed' | 'viewed' | 'skipped';

/** Case-insensitive substring match on the path and, for renames, the old path. */
export function filterFiles(files: FileChange[], query: string): FileChange[] {
  const q = query.trim().toLowerCase();
  if (!q) return files;
  return files.filter(
    (f) => f.path.toLowerCase().includes(q) || (f.oldPath?.toLowerCase().includes(q) ?? false),
  );
}

interface MutableNode {
  name: string;
  path: string;
  dirs: Map<string, MutableNode>;
  files: FileChange[];
}

const STATUS_ORDER: Record<FileStatus, number> = { A: 0, M: 1, R: 2, C: 3, T: 4, D: 5 };

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: TreeNode, b: TreeNode) => compare(a.name, b.name);

/** Totals for a node: its own file, or everything under it. */
function statsOf(node: TreeNode): NodeStats {
  if (node.file) {
    return { files: 1, additions: node.file.additions ?? 0, deletions: node.file.deletions ?? 0 };
  }
  const sum: NodeStats = { files: 0, additions: 0, deletions: 0 };
  for (const child of node.children ?? []) {
    const s = child.stats ?? statsOf(child);
    sum.files += s.files;
    sum.additions += s.additions;
    sum.deletions += s.deletions;
  }
  return sum;
}

/** Every file under a node, in the order it is listed. */
export function filesUnder(node: TreeNode): FileChange[] {
  if (node.file) return [node.file];
  return (node.children ?? []).flatMap(filesUnder);
}

/** Directories before files, then by the chosen order; a directory sorts on its totals. */
function sorter(sort: TreeSort) {
  const weight = (n: TreeNode) => {
    if (sort === 'changes') {
      const s = n.stats ?? statsOf(n);
      return -(s.additions + s.deletions);
    }
    if (sort === 'status' && n.file) return STATUS_ORDER[n.file.status];
    return 0;
  };
  return (a: TreeNode, b: TreeNode) => {
    const dirA = a.children ? 0 : 1;
    const dirB = b.children ? 0 : 1;
    if (dirA !== dirB) return dirA - dirB;
    const w = weight(a) - weight(b);
    return w !== 0 ? w : compare(a.path, b.path);
  };
}

function childrenOf(node: MutableNode): TreeNode[] {
  const dirs = [...node.dirs.values()].map(freeze).sort(byName);
  const files: TreeNode[] = node.files.map(fileNode).sort(byName);
  return [...dirs, ...files];
}

const fileNode = (file: FileChange): TreeNode => ({
  name: baseName(file.path),
  path: file.path,
  file,
  stats: { files: 1, additions: file.additions ?? 0, deletions: file.deletions ?? 0 },
});

function freeze(node: MutableNode): TreeNode {
  const children = childrenOf(node);
  // GitHub-style compaction: a directory whose only child is a directory joins it (`src/api`).
  const joined = children.length === 1 && children[0].children
    ? { name: `${node.name}/${children[0].name}`, path: children[0].path, children: children[0].children }
    : { name: node.name, path: node.path, children };
  return { ...joined, stats: statsOf(joined) };
}

export function buildTree(files: FileChange[]): TreeNode[] {
  const root: MutableNode = { name: '', path: '', dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = cur.dirs.get(parts[i]);
      if (!next) {
        next = { name: parts[i], path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] };
        cur.dirs.set(parts[i], next);
      }
      cur = next;
    }
    cur.files.push(file);
  }
  return childrenOf(root);
}

/** The same tree with every level reordered; the nodes themselves are untouched. */
function sortNodes(nodes: TreeNode[], sort: TreeSort): TreeNode[] {
  const out = nodes.map((n) => (n.children ? { ...n, children: sortNodes(n.children, sort) } : n));
  return out.sort(sorter(sort));
}

const groupNode = (path: string, name: string, icon: IconName, files: FileChange[], sort: TreeSort): TreeNode => {
  const node: TreeNode = { name, path, icon, children: files.map(fileNode).sort(sorter(sort)) };
  return { ...node, stats: statsOf(node) };
};

const ROOT_LABEL = '/';

/** One heading per directory, files listed under it by base name — no nesting. */
function byFolder(files: FileChange[], sort: TreeSort): TreeNode[] {
  const groups = new Map<string, FileChange[]>();
  for (const f of files) {
    const dir = dirName(f.path) || ROOT_LABEL;
    const list = groups.get(dir);
    if (list) list.push(f);
    else groups.set(dir, [f]);
  }
  return [...groups.entries()]
    .map(([dir, list]) => groupNode(`dir:${dir}`, dir, 'folder', list, sort))
    .sort(sorter(sort));
}

/** How a file's uncommitted state reads in the tree and on its card. */
export const UNCOMMITTED_LABEL: Record<UncommittedKind, string> = {
  modified: 'Uncommitted', untracked: 'Untracked', reverted: 'Reverted',
};

const STATUS_GROUPS: ReadonlyArray<{ status: FileStatus[]; label: string; icon: IconName }> = [
  { status: ['A'], label: 'Added', icon: 'diffAdded' },
  { status: ['M', 'T'], label: 'Modified', icon: 'diffModified' },
  { status: ['R', 'C'], label: 'Renamed', icon: 'diffRenamed' },
  { status: ['D'], label: 'Deleted', icon: 'diffRemoved' },
];

/** Added / Modified / Renamed / Deleted, in that order; empty groups are left out. */
function byStatus(files: FileChange[], sort: TreeSort): TreeNode[] {
  return STATUS_GROUPS.flatMap(({ status, label, icon }) => {
    const list = files.filter((f) => status.includes(f.status));
    return list.length === 0 ? [] : [groupNode(`status:${label}`, label, icon, list, sort)];
  });
}

/** The nodes the sidebar renders for one grouping and sort order. */
export function buildNodes(files: FileChange[], group: TreeGroup, sort: TreeSort): TreeNode[] {
  if (group === 'folders') return byFolder(files, sort);
  if (group === 'status') return byStatus(files, sort);
  if (group === 'flat') return files.map(fileNode).sort(sorter(sort));
  return sortNodes(buildTree(files), sort);
}

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirName = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));

/** `old → new`; within one directory only the base names are shown, unless `full` is asked for. */
export function renameLabel(file: FileChange, scope: 'base' | 'full' = 'base'): string {
  const old = file.oldPath;
  if (!old) return scope === 'full' ? file.path : baseName(file.path);
  return scope === 'base' && dirName(old) === dirName(file.path)
    ? `${baseName(old)} → ${baseName(file.path)}`
    : `${old} → ${file.path}`;
}

const ICON: Record<TreeFileState, IconName> = { unreviewed: 'dot', viewed: 'check', skipped: 'skip' };
const STATUS_LABEL: Record<FileStatus, string> = {
  A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed',
};

export interface FileTreeProps {
  nodes: TreeNode[];
  stateFor(file: FileChange): TreeFileState;
  activePath: string | null;
  onSelect(path: string): void;
  /** Extra controls rendered beside each file row (the `⋯` menu). */
  renderActions?(file: FileChange): React.ReactNode;
  /** Collapsed directory paths. Left out, the tree keeps its own. */
  collapsed?: ReadonlySet<string>;
  onCollapsedChange?(next: Set<string>): void;
  /** File rows show the whole path, folder dimmed, instead of just the base name. */
  fullPaths?: boolean;
}

/**
 * A path as a row label: everything but the last segment is dimmed and gives way first, so the file
 * (or the deepest folder) stays readable however long the path is.
 */
function PathLabel({ text }: { text: string }) {
  const cut = text.lastIndexOf('/');
  if (cut === -1) return <span className="tree-name">{text}</span>;
  return (
    <span className="tree-name tree-name-path">
      <span className="tree-path-dir">{text.slice(0, cut + 1)}</span>
      <span className="tree-path-base">{text.slice(cut + 1)}</span>
    </span>
  );
}

/** A file row's label: its base name, its whole path in a flat listing, or `old → new` for a rename. */
function FileLabel({ file, full }: { file: FileChange; full: boolean }) {
  if (file.oldPath) return <span className="tree-name">{renameLabel(file, full ? 'full' : 'base')}</span>;
  return full ? <PathLabel text={file.path} /> : <span className="tree-name">{baseName(file.path)}</span>;
}

/** `+12 −3` beside a row, left out when a node holds only binary files. */
function Counts({ stats }: { stats: NodeStats }) {
  if (stats.additions === 0 && stats.deletions === 0) return null;
  return (
    <span className="tree-counts">
      <span className="count-add">+{stats.additions}</span>
      <span className="count-del">−{stats.deletions}</span>
    </span>
  );
}

function Nodes({ nodes, depth, collapsed, toggle, ...rest }: Omit<FileTreeProps, 'collapsed' | 'onCollapsedChange'> & {
  depth: number;
  collapsed: ReadonlySet<string>;
  toggle(path: string): void;
}) {
  const indentUnit = 14;
  return (
    <ul
      className="tree-list" role={depth === 0 ? 'tree' : 'group'}
      // The guide line sits under the chevrons of the level above.
      style={depth === 0 ? undefined : { ['--guide' as string]: `${8 + (depth - 1) * indentUnit + 6}px` }}
    >
      {nodes.map((node) => {
        const indent = { paddingLeft: 8 + depth * indentUnit };
        if (node.children) {
          const open = !collapsed.has(node.path);
          const stats = node.stats ?? statsOf(node);
          const under = filesUnder(node);
          const done = under.length > 0 && under.every((f) => rest.stateFor(f) !== 'unreviewed');
          return (
            <li key={`d:${node.path}`} role="treeitem" aria-expanded={open}>
              <button
                type="button" style={indent} data-dir={node.path}
                {...tip(
                  `${node.name}\n${stats.files} ${stats.files === 1 ? 'file' : 'files'}`,
                  { dir: 'se', className: `tree-row tree-dir${done ? ' is-done' : ''}` },
                )}
                aria-label={`${node.name}, ${stats.files} ${stats.files === 1 ? 'file' : 'files'}`}
                onClick={() => toggle(node.path)}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="tree-chevron" />
                <Icon name={node.icon ?? 'folder'} className="tree-folder" />
                <PathLabel text={node.name} />
                <span className="tree-dir-count" aria-hidden="true">{stats.files}</span>
                <Counts stats={stats} />
                {done && (
                  <span className="tree-icon icon-viewed" role="img" aria-label="all reviewed">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
              {open && (
                <Nodes {...rest} nodes={node.children} depth={depth + 1} collapsed={collapsed} toggle={toggle} />
              )}
            </li>
          );
        }
        const file = node.file!;
        const state = rest.stateFor(file);
        return (
          <li
            key={`f:${file.path}`} role="treeitem" aria-selected={rest.activePath === file.path}
            className="tree-file-item"
          >
            <button
              type="button"
              {...tip(
                `${file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}\n${STATUS_LABEL[file.status]}`,
                { dir: 'se', className: `tree-row tree-file${rest.activePath === file.path ? ' active' : ''}` },
              )}
              style={indent}
              data-path={file.path}
              data-status={file.status}
              data-skipped={state === 'skipped' ? 'true' : 'false'}
              onClick={() => rest.onSelect(file.path)}
            >
              <span className={`tree-kind kind-${file.status}`}>
                <Icon name={fileIcon(file.path)} />
                <span className="sr-only">{STATUS_LABEL[file.status]}</span>
              </span>
              <FileLabel file={file} full={rest.fullPaths ?? false} />
              {file.uncommitted && <span className="tree-uncommitted">{UNCOMMITTED_LABEL[file.uncommitted]}</span>}
              {file.additions !== null && file.deletions !== null && (
                <span className="tree-counts">
                  <span className="count-add">+{file.additions}</span>
                  <span className="count-del">−{file.deletions}</span>
                </span>
              )}
              <span className={`tree-icon icon-${state}`} role="img" aria-label={state}><Icon name={ICON[state]} size={14} /></span>
            </button>
            {rest.renderActions?.(file)}
          </li>
        );
      })}
    </ul>
  );
}

/** Every directory / group path in a node list, for collapse-all. */
export function dirPaths(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => (n.children ? [n.path, ...dirPaths(n.children)] : []));
}

export function FileTree({ collapsed: controlled, onCollapsedChange, ...props }: FileTreeProps) {
  const [own, setOwn] = useState<Set<string>>(() => new Set());
  const collapsed = controlled ?? own;
  const toggle = (path: string) => {
    const next = new Set(collapsed);
    if (!next.delete(path)) next.add(path);
    if (onCollapsedChange) onCollapsedChange(next);
    else setOwn(next);
  };
  return <Nodes {...props} depth={0} collapsed={collapsed} toggle={toggle} />;
}
