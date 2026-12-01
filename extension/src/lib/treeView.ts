import type { IconName } from '../ui/Icon';

/**
 * How the sidebar arranges the changed files.
 *
 * `tree` is the nested folder tree (single-child chains joined, as on GitHub). `folders` lists one
 * heading per directory with no nesting, which keeps deep paths one click away. `status` groups by
 * what git did to the file, and `flat` is one row per file with its whole path.
 */
export type TreeGroup = 'tree' | 'folders' | 'status' | 'flat';

/** The order files, and the groups holding them, are listed in. */
export type TreeSort = 'path' | 'changes' | 'status';

export interface TreeOption<T> { id: T; label: string; icon: IconName; hint: string }

export const TREE_GROUPS: ReadonlyArray<TreeOption<TreeGroup>> = [
  { id: 'tree', label: 'Folder tree', icon: 'folderTree', hint: 'Nested folders, single-child chains joined' },
  { id: 'folders', label: 'Folders, flat', icon: 'folder', hint: 'One heading per folder, nothing nested' },
  { id: 'status', label: 'Status', icon: 'diffAdded', hint: 'Added, modified, renamed, deleted' },
  { id: 'flat', label: 'Flat list', icon: 'rows', hint: 'Every file as a whole path' },
];

export const TREE_SORTS: ReadonlyArray<TreeOption<TreeSort>> = [
  { id: 'path', label: 'Path', icon: 'sortAsc', hint: 'A to Z' },
  { id: 'changes', label: 'Most changed', icon: 'bolt', hint: 'Biggest diffs first' },
  { id: 'status', label: 'Status', icon: 'diffAdded', hint: 'Added, modified, renamed, deleted' },
];

export const isTreeGroup = (v: unknown): v is TreeGroup =>
  TREE_GROUPS.some((g) => g.id === v);

export const isTreeSort = (v: unknown): v is TreeSort =>
  TREE_SORTS.some((s) => s.id === v);
