import type { Branch, Commit, FileChange, FileStatus } from '../../shared/types';

/** Format for `git log`; fields are NUL-separated and records end with 0x1e. */
export const LOG_FORMAT = '%H%x00%P%x00%an%x00%at%x00%s%x00%b%x1e';

/** Format for `git for-each-ref`; fields are NUL-separated, records newline-separated. */
export const FOR_EACH_REF_FORMAT = '%(refname)%00%(committerdate:unix)%00%(worktreepath)';

interface RawRecord {
  status: FileStatus;
  path: string;
  oldPath: string | null;
  oldBlob: string;
  newBlob: string;
}

/**
 * Parses `git diff --raw --numstat -M -z --no-abbrev` output: all raw records first,
 * then all numstat records in the same order. Joined by index.
 */
export function parseRawNumstat(z: Buffer): FileChange[] {
  const tokens = z.toString('utf8').split('\0');
  if (tokens[tokens.length - 1] === '') tokens.pop();

  let i = 0;
  const raws: RawRecord[] = [];
  while (i < tokens.length && tokens[i].startsWith(':')) {
    // ":<om> <nm> <oblob> <nblob> <S>[score]"
    const [, , oldBlob, newBlob, statusField] = tokens[i++].split(' ');
    const status = statusField[0] as FileStatus;
    if (status === 'R' || status === 'C') {
      const oldPath = tokens[i++];
      raws.push({ status, path: tokens[i++], oldPath, oldBlob, newBlob });
    } else {
      raws.push({ status, path: tokens[i++], oldPath: null, oldBlob, newBlob });
    }
  }

  const files: FileChange[] = [];
  for (const raw of raws) {
    const tokenText = tokens[i++];
    const firstTab = tokenText.indexOf('\t');
    const secondTab = tokenText.indexOf('\t', firstTab + 1);
    const add = tokenText.slice(0, firstTab);
    const del = tokenText.slice(firstTab + 1, secondTab);
    const pathField = tokenText.slice(secondTab + 1);
    // Renames/copies emit an empty path field followed by separate old and new path tokens.
    if (pathField === '') i += 2;
    files.push({
      path: raw.path,
      oldPath: raw.oldPath,
      status: raw.status,
      additions: add === '-' ? null : Number(add),
      deletions: del === '-' ? null : Number(del),
      oldBlob: raw.oldBlob,
      newBlob: raw.newBlob,
    });
  }
  return files;
}

/**
 * Paths of submodule pointers (gitlinks: mode 160000 on either side) in `git diff --raw -z` output, without
 * `--numstat`. For a rename or copy, the new path.
 */
export function gitlinkPaths(z: Buffer): string[] {
  const tokens = z.toString('utf8').split('\0');
  const paths: string[] = [];
  for (let i = 0; i < tokens.length && tokens[i].startsWith(':'); ) {
    const [oldMode, newMode, , , statusField] = tokens[i++].slice(1).split(' ');
    if (statusField[0] === 'R' || statusField[0] === 'C') i++;
    const path = tokens[i++];
    if (oldMode === '160000' || newMode === '160000') paths.push(path);
  }
  return paths;
}

/** One entry of a working-tree diff; `hasNumstat` is false for raw records git gave no `--numstat` line. */
export interface WorkingTreeChange {
  file: FileChange;
  hasNumstat: boolean;
}

/**
 * Parses `git diff --raw --numstat -M -z --no-abbrev <sha>` run against a working tree with
 * `diff.autoRefreshIndex=false`. There a stat-only-dirty file (newer mtime, same bytes) gets a raw record with an
 * all-zero new blob but **no** numstat line, so records are paired by (new) path, not by position. A raw record
 * without a numstat line gets 0/0 counts (git found no textual change) and `hasNumstat: false`.
 */
export function parseRawNumstatByPath(z: Buffer): WorkingTreeChange[] {
  const tokens = z.toString('utf8').split('\0');
  if (tokens[tokens.length - 1] === '') tokens.pop();

  let i = 0;
  const raws: RawRecord[] = [];
  while (i < tokens.length && tokens[i].startsWith(':')) {
    const [, , oldBlob, newBlob, statusField] = tokens[i++].split(' ');
    const status = statusField[0] as FileStatus;
    const oldPath = status === 'R' || status === 'C' ? tokens[i++] : null;
    raws.push({ status, path: tokens[i++], oldPath, oldBlob, newBlob });
  }

  const counts = new Map<string, { additions: number | null; deletions: number | null }>();
  while (i < tokens.length) {
    const tokenText = tokens[i++];
    const firstTab = tokenText.indexOf('\t');
    const secondTab = tokenText.indexOf('\t', firstTab + 1);
    const add = tokenText.slice(0, firstTab);
    const del = tokenText.slice(firstTab + 1, secondTab);
    let path = tokenText.slice(secondTab + 1);
    // Renames/copies emit an empty path field followed by separate old and new path tokens.
    if (path === '') {
      path = tokens[i + 1];
      i += 2;
    }
    counts.set(path, { additions: add === '-' ? null : Number(add), deletions: del === '-' ? null : Number(del) });
  }

  return raws.map((raw) => {
    const c = counts.get(raw.path);
    return {
      file: {
        path: raw.path,
        oldPath: raw.oldPath,
        status: raw.status,
        additions: c ? c.additions : 0,
        deletions: c ? c.deletions : 0,
        oldBlob: raw.oldBlob,
        newBlob: raw.newBlob,
      },
      hasNumstat: c !== undefined,
    };
  });
}

export function parseLog(out: string): Commit[] {
  const commits: Commit[] = [];
  for (const record of out.split('\x1e')) {
    const text = record.replace(/^\n/, '');
    if (text === '') continue;
    const [sha, parentField, authorName, at, subject, body = ''] = text.split('\0');
    const parents = parentField === '' ? [] : parentField.split(' ');
    commits.push({
      sha,
      parents,
      subject,
      body: body.trim(),
      authorName,
      authorTime: Number(at),
      isMerge: parents.length > 1,
    });
  }
  return commits;
}

const REMOTE_HEAD = /^refs\/remotes\/[^/]+\/HEAD$/;

export function parseRefs(out: string): Branch[] {
  const branches: Branch[] = [];
  for (const line of out.split('\n')) {
    if (line === '') continue;
    const [refname, time, worktree = ''] = line.split('\0');
    if (REMOTE_HEAD.test(refname)) continue;
    let kind: Branch['kind'];
    let name: string;
    if (refname.startsWith('refs/heads/')) {
      kind = 'local';
      name = refname.slice('refs/heads/'.length);
    } else if (refname.startsWith('refs/remotes/')) {
      kind = 'remote';
      name = refname.slice('refs/remotes/'.length);
    } else {
      continue;
    }
    branches.push({ name, kind, lastCommitTime: Number(time), worktreePath: worktree === '' ? null : worktree });
  }
  return branches;
}

export interface WorktreeEntry {
  path: string; head: string | null; branch: string | null;
  bare: boolean; locked: boolean; lockReason: string | null; prunable: boolean;
}

/** Parses `git worktree list --porcelain`: blank-line separated records of `key[ value]` lines. */
export function parseWorktreeList(text: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  for (const record of text.split(/\r?\n\r?\n/)) {
    let entry: WorktreeEntry | null = null;
    for (const line of record.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) {
        entry = { path: line.slice('worktree '.length), head: null, branch: null, bare: false, locked: false, lockReason: null, prunable: false };
      } else if (entry === null || line === '') {
        continue;
      } else if (line.startsWith('HEAD ')) {
        entry.head = line.slice('HEAD '.length);
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length);
        entry.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (line === 'bare') {
        entry.bare = true;
      } else if (line === 'locked' || line.startsWith('locked ')) {
        entry.locked = true;
        entry.lockReason = line.length > 'locked '.length ? line.slice('locked '.length) : null;
      } else if (line === 'prunable' || line.startsWith('prunable ')) {
        entry.prunable = true;
      }
    }
    if (entry !== null) entries.push(entry);
  }
  return entries;
}
