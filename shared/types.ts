export interface RpcRequest { id: number; method: MethodName; params: unknown }
export type RpcResponse =
  | { id: number; result: unknown }
  | { id: number; error: { code: ErrorCode; message: string } };
export type ErrorCode = 'NOT_IN_ROOTS' | 'REPO_NOT_FOUND' | 'BAD_REF' | 'NO_MERGE_BASE'
  | 'GIT_FAILED' | 'TIMEOUT' | 'UNKNOWN_METHOD' | 'BAD_PARAMS';
export type MethodName = 'getRoots' | 'addRoot' | 'removeRoot' | 'discoverRepos' | 'listBranches'
  | 'compareSummary' | 'fileDiff' | 'fileContent' | 'commitRangeSummary' | 'mergeCommitDiff'
  | 'fetch' | 'hostInfo' | 'listWorktrees' | 'listDirs';

/** `remotes` is absent in repos cached by older versions of the extension. */
export interface Repo {
  id: string; path: string; root: string; displayName: string; worktrees: string[];
  /** Remote URLs as configured (`remote.<name>.url`), in git's order. */
  remotes?: string[];
}
export interface Branch { name: string; kind: 'local' | 'remote'; lastCommitTime: number; worktreePath: string | null }
export interface BranchList { branches: Branch[]; current: string | null; originHead: string | null }
export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
export interface FileChange {
  path: string; oldPath: string | null; status: FileStatus;
  additions: number | null; deletions: number | null; // null = binary
  oldBlob: string; newBlob: string; // 40-hex; all-zero for absent side
  /** Set on working-tree changes that are not committed yet; absent for committed changes. */
  uncommitted?: UncommittedKind;
}
export type UncommittedKind = 'modified' | 'reverted' | 'untracked';
export interface Commit { sha: string; parents: string[]; subject: string; body: string;
  authorName: string; authorTime: number; isMerge: boolean }
export interface CompareSummary { mergeBase: string; baseSha: string; compareSha: string;
  commits: Commit[]; files: FileChange[];
  /** Set when the summary includes the working tree of this worktree. */
  worktreePath?: string }
export interface FileDiffChunk { text: string; nextChunk: number | null }
export type FileDiffResult = ({ kind: 'diff' } & FileDiffChunk) | { kind: 'tooLarge'; bytes: number };
/** `fileContent`: the file's text, or why it can't be shown in full (over ~900 KB is `tooLarge`). */
export type FileContentResult = { text: string } | { binary: true } | { tooLarge: true };
export interface HostInfo {
  version: string; gitVersion: string; supportsRemergeDiff: boolean;
  /** `fileDiff`/`mergeCommitDiff` honour `ignoreWhitespace`; absent from helpers older than the option. */
  supportsIgnoreWhitespace?: boolean;
  /** `listWorktrees` and `worktreePath` are available; absent from helpers older than the feature. */
  supportsWorktrees?: true;
  /** `listDirs` (folder-path autocomplete) is available; absent from helpers older than the feature. */
  supportsListDirs?: true;
}
/** `listDirs`: absolute directory paths under `home` matching the typed prefix. */
export interface ListDirsResult { dirs: string[]; home: string }
export interface Worktree {
  path: string; isMain: boolean; branch: string | null; head: string | null;
  locked: boolean; lockReason: string | null; prunable: boolean; missing: boolean;
  ahead: number | null; behind: number | null; changedFiles: number | null; lastCommitTime: number | null;
}
