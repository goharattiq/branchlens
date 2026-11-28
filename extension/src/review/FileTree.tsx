import { useState } from 'react';
import type { FileChange, FileStatus } from '../../../shared/types';
import { fileIcon, Icon, type IconName } from '../ui/Icon';

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
  file?: FileChange;
}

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

const byName = (a: TreeNode, b: TreeNode) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function childrenOf(node: MutableNode): TreeNode[] {
  const dirs = [...node.dirs.values()].map(freeze).sort(byName);
  const files: TreeNode[] = node.files
    .map((file) => ({ name: file.path.slice(file.path.lastIndexOf('/') + 1), path: file.path, file }))
    .sort(byName);
  return [...dirs, ...files];
}

function freeze(node: MutableNode): TreeNode {
  const children = childrenOf(node);
  // GitHub-style compaction: a directory whose only child is a directory joins it (`src/api`).
  if (children.length === 1 && children[0].children) {
    const only = children[0];
    return { name: `${node.name}/${only.name}`, path: only.path, children: only.children };
  }
  return { name: node.name, path: node.path, children };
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

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirName = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));

/** `old → new`; within one directory only the base names are shown. */
export function renameLabel(file: FileChange): string {
  const old = file.oldPath;
  if (!old) return baseName(file.path);
  return dirName(old) === dirName(file.path)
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
}

function Nodes({ nodes, depth, collapsed, toggle, ...rest }: FileTreeProps & {
  depth: number;
  collapsed: Set<string>;
  toggle(path: string): void;
}) {
  return (
    <ul className="tree-list" role={depth === 0 ? 'tree' : 'group'}>
      {nodes.map((node) => {
        const indent = { paddingLeft: 8 + depth * 14 };
        if (node.children) {
          const open = !collapsed.has(node.path);
          return (
            <li key={`d:${node.path}`} role="treeitem" aria-expanded={open}>
              <button
                type="button" className="tree-row tree-dir" style={indent}
                onClick={() => toggle(node.path)}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="tree-chevron" />
                <Icon name="folder" className="tree-folder" />
                <span className="tree-name">{node.name}</span>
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
              className={`tree-row tree-file${rest.activePath === file.path ? ' active' : ''}`}
              style={indent}
              data-path={file.path}
              data-status={file.status}
              data-skipped={state === 'skipped' ? 'true' : 'false'}
              title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              onClick={() => rest.onSelect(file.path)}
            >
              <span className={`tree-kind kind-${file.status}`} title={STATUS_LABEL[file.status]}>
                <Icon name={fileIcon(file.path)} />
                <span className="sr-only">{STATUS_LABEL[file.status]}</span>
              </span>
              <span className="tree-name">{renameLabel(file)}</span>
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

export function FileTree(props: FileTreeProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggle = (path: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  return <Nodes {...props} depth={0} collapsed={collapsed} toggle={toggle} />;
}
