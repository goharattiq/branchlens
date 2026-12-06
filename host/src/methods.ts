import { createHash } from 'node:crypto';
import {
  accessSync, closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, openSync, readlinkSync, readSync, realpathSync,
  statSync, type Stats,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type {
  BranchList,
  CompareSummary,
  FileChange,
  FileContentResult,
  FileDiffResult,
  HostInfo,
  ListDirsResult,
  MethodName,
  Worktree,
} from '../../shared/types';
import { expandHome, loadConfig, resolveRoot, saveConfig, type HostConfig } from './config';
import { listDirs } from './dirs';
import { DIFF_FLAGS, HostError, runGit } from './git';
import {
  FOR_EACH_REF_FORMAT, gitlinkPaths, LOG_FORMAT, parseLog, parseRawNumstat, parseRawNumstatByPath, parseRefs, parseWorktreeList,
  type WorkingTreeChange, type WorktreeEntry,
} from './parse';
import { discoverRepos, resolveRepo } from './repos';
import { countChanges, hashOnDiskIfPresent, objectFormat, pathInWorktree, resolveWorktree, workingTreeArgs } from './worktree';

/** The empty tree: used as `from` when the first selected commit is a root commit. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const HOST_VERSION = '0.1.0';
const TOO_LARGE_BYTES = 900_000; // diffs above this need allowLarge
const CHUNK_BYTES = 512_000; // starting chunk size, halved while the framed response exceeds the limit
const MIN_CHUNK_BYTES = 4;
const MAX_FRAMED_BYTES = 1_000_000; // headroom under Chrome's 1 MB native messaging limit
const LARGE_DIFF_CACHE_SIZE = 5;
const BINARY_SNIFF_BYTES = 8000;
const UNTRACKED_DIFF_MAX_BYTES = 64 * 1024 * 1024; // largest untracked file turned into a patch (runGit's maxBuffer)
const FETCH_TIMEOUT_MS = 60_000;
const HEX_SHA = /^[0-9a-fA-F]{4,40}$/;
const WORKTREE_CONCURRENCY = 4;
/**
 * Most uncommitted + untracked files a compareSummary will include (the extension has the same number). Above it
 * the call fails before hashing or reading anything: such counts are almost always an un-ignored build or
 * dependency folder, and the answer would take long and outgrow the 1 MB native messaging limit.
 */
export const MAX_WORKTREE_FILES = 3000;
const UNBORN_HEAD = /^0+$/; // `HEAD 000…` in worktree list: a branch with no commits yet
/** `to`/`rev` value meaning the files on disk in `worktreePath` (which must have `compare` checked out). */
const WORKTREE = 'WORKTREE';

// ---------------------------------------------------------------------------------------------
// Param validation

type Params = Record<string, unknown>;
type Handler = (params: any) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any

const badParams = (msg: string): HostError => new HostError('BAD_PARAMS', msg);

function asParams(p: unknown): Params {
  if (typeof p !== 'object' || p === null || Array.isArray(p)) throw badParams('params must be an object');
  return p as Params;
}

function reqString(p: Params, key: string): string {
  const v = p[key];
  if (typeof v !== 'string' || v === '') throw badParams(`${key} must be a non-empty string`);
  if (v.includes('\0')) throw badParams(`${key} must not contain NUL`);
  return v;
}

/** A repo-relative file path: non-empty, no NUL, no leading slash. Always passed to git after `--`. */
function relPath(value: unknown, key: string): string {
  const p: Params = { [key]: value };
  const s = reqString(p, key);
  if (s.startsWith('/')) throw badParams(`${key} must be relative to the repository`);
  return s;
}

function optRelPath(p: Params, key: string): string | undefined {
  return p[key] === undefined || p[key] === null ? undefined : relPath(p[key], key);
}

function optBool(p: Params, key: string): boolean {
  const v = p[key];
  if (v === undefined || v === null) return false;
  if (typeof v !== 'boolean') throw badParams(`${key} must be a boolean`);
  return v;
}

function optIndex(p: Params, key: string): number {
  const v = p[key];
  if (v === undefined || v === null) return 0;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw badParams(`${key} must be a non-negative integer`);
  return v;
}

/** `ignoreWhitespace: true` -> `git diff -w`, so changes that only touch whitespace drop out of the diff. */
function whitespaceArgs(p: Params): string[] {
  return optBool(p, 'ignoreWhitespace') ? ['--ignore-all-space'] : [];
}

/** The worktree a `WORKTREE` request reads, unvalidated: both fields are required. */
interface WorktreeParams {
  worktreePath: string;
  compare: string;
}

function worktreeParams(p: Params, key: string): WorktreeParams {
  if (p.worktreePath === undefined || p.worktreePath === null || p.compare === undefined || p.compare === null) {
    throw badParams(`${key}: '${WORKTREE}' needs worktreePath and compare`);
  }
  return { worktreePath: reqString(p, 'worktreePath'), compare: reqString(p, 'compare') };
}

const isGitFailed = (e: unknown): boolean => e instanceof HostError && e.code === 'GIT_FAILED';

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Refs

/**
 * Resolves a user-supplied ref to a commit SHA, rejecting anything that could be read as a git option,
 * a range, or a revision expression. The empty tree is accepted as-is.
 */
export async function validateRef(gitPath: string, cwd: string, ref: string): Promise<string> {
  if (typeof ref !== 'string' || ref === '' || ref.startsWith('-') || ref.includes('\0')) {
    throw new HostError('BAD_REF', `Invalid ref: ${String(ref)}`);
  }
  if (ref === EMPTY_TREE) return ref;
  try {
    if (!HEX_SHA.test(ref)) {
      await runGit({ gitPath, cwd, args: ['check-ref-format', '--allow-onelevel', ref] });
    }
    const out = await runGit({ gitPath, cwd, args: ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`] });
    const sha = out.stdout.toString('utf8').trim();
    if (sha === '') throw new HostError('GIT_FAILED', 'empty rev-parse output');
    return sha;
  } catch (e) {
    if (isGitFailed(e)) throw new HostError('BAD_REF', `Unknown or invalid ref: ${ref}`);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Git version

/** "git version 2.50.1 (Apple Git-155)" -> "2.50.1". */
export function parseGitVersion(text: string): string {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? [m[1], m[2], m[3]].filter((x) => x !== undefined).join('.') : '0.0';
}

export function versionAtLeast(version: string, major: number, minor: number): boolean {
  const [maj, min] = version.split('.').map(Number);
  return maj > major || (maj === major && min >= minor);
}

// ---------------------------------------------------------------------------------------------
// Diff text chunking

/** A diff's raw bytes plus the end offset of each response chunk (computed once, so chunk n is stable). */
interface DiffText {
  buf: Buffer;
  ends: number[];
}

/** Worst-case framed size of a diff response: a max-width id and a 5-digit nextChunk. */
function framedSize(text: string): number {
  const res = { id: Number.MAX_SAFE_INTEGER, result: { kind: 'diff', text, nextChunk: 99_999 } };
  return Buffer.byteLength(JSON.stringify(res));
}

/** Moves `end` back so the next chunk does not start on a UTF-8 continuation byte. */
function utf8Boundary(buf: Buffer, start: number, end: number): number {
  if (end >= buf.length) return buf.length;
  let cut = end;
  while (cut > start && (buf[cut] & 0xc0) === 0x80) cut--;
  return cut > start ? cut : end;
}

/**
 * Splits `buf` into chunks whose JSON-framed response stays within MAX_FRAMED_BYTES. Each chunk starts at
 * CHUNK_BYTES and is halved until it fits (control characters and quotes expand when escaped).
 */
function computeChunkEnds(buf: Buffer): number[] {
  const ends: number[] = [];
  let start = 0;
  do {
    let size = CHUNK_BYTES;
    let end: number;
    for (;;) {
      end = utf8Boundary(buf, start, Math.min(start + size, buf.length));
      if (size <= MIN_CHUNK_BYTES || framedSize(buf.toString('utf8', start, end)) <= MAX_FRAMED_BYTES) break;
      size = Math.floor(size / 2);
    }
    ends.push(end);
    start = end;
  } while (start < buf.length);
  return ends;
}

function diffResult(d: DiffText, allowLarge: boolean, chunk: number): FileDiffResult {
  if (d.buf.length > TOO_LARGE_BYTES && !allowLarge) return { kind: 'tooLarge', bytes: d.buf.length };
  if (chunk >= d.ends.length) throw badParams('chunk is out of range');
  const start = chunk === 0 ? 0 : d.ends[chunk - 1];
  return {
    kind: 'diff',
    text: d.buf.toString('utf8', start, d.ends[chunk]),
    nextChunk: chunk + 1 < d.ends.length ? chunk + 1 : null,
  };
}

/** `fn` over `items` with at most `limit` in flight; results keep the input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------------------------------------------------------------------------------------------
// Working-tree files (compareSummary with worktreePath)

const ALL_ZERO = /^0+$/;

/** Lines as `git diff --numstat` counts them for an added file: newlines, plus a last line without one. */
function countLines(buf: Buffer): number {
  let n = 0;
  for (let at = buf.indexOf(0x0a); at !== -1; at = buf.indexOf(0x0a, at + 1)) n++;
  return buf.length > 0 && buf[buf.length - 1] !== 0x0a ? n + 1 : n;
}

/** fs errors meaning the path vanished or changed type since it was listed. */
const GONE_CODES = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'EINVAL', 'EISDIR']);

/** False for a regular file this process cannot read (EACCES, EPERM); `git hash-object` would fail on it. */
function readable(full: string, st: Stats): boolean {
  if (!st.isFile()) return true; // a symlink is read as its link text, which needs no read permission
  try {
    accessSync(full, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Added-line count of an untracked file (`st` = its lstat when listed), or null when it is binary (NUL in the first
 * BINARY_SNIFF_BYTES) or over TOO_LARGE_BYTES. A symlink counts its link text and is never read through; a large
 * file is never read whole. `undefined` when the file vanished or changed type since `st` (the caller drops it).
 * Any other fs failure is a HostError.
 */
export function untrackedAdditions(full: string, st: Stats): number | null | undefined {
  try {
    return readUntrackedAdditions(full, st);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== undefined && GONE_CODES.has(code)) return undefined;
    throw new HostError('GIT_FAILED', `cannot read ${full}: ${(e as Error).message}`);
  }
}

function readUntrackedAdditions(full: string, st: Stats): number | null | undefined {
  const data = readOnDisk(full, st);
  if (data === undefined) return undefined;
  if (data === 'tooLarge') return null;
  return data.subarray(0, BINARY_SNIFF_BYTES).includes(0) ? null : countLines(data);
}

/**
 * Bytes of the file at `full` (`st` = its lstat), without following a symlink: a symlink gives its link text.
 * 'tooLarge' over TOO_LARGE_BYTES (never read whole); `undefined` when it is no longer a file or symlink.
 * fs errors propagate.
 */
function readOnDisk(full: string, st: Stats, cap = TOO_LARGE_BYTES): Buffer | 'tooLarge' | undefined {
  if (st.isSymbolicLink()) return readlinkSync(full, { encoding: 'buffer' });
  if (!st.isFile()) return undefined;
  if (st.size > cap) return lstatSync(full).isFile() ? 'tooLarge' : undefined;
  // O_NOFOLLOW: a file swapped for a symlink since lstat is refused (ELOOP) rather than followed.
  const fd = openSync(full, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const fst = fstatSync(fd);
    if (!fst.isFile()) return undefined;
    const buf = Buffer.alloc(Math.min(fst.size, cap) + 1);
    let total = 0;
    for (let n; total < buf.length && (n = readSync(fd, buf, total, buf.length - total, null)) > 0; ) total += n;
    if (total > cap) return 'tooLarge'; // grew since stat
    return buf.subarray(0, total);
  } finally {
    closeSync(fd);
  }
}

function tryLstat(p: string): Stats | null {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

const C_ESCAPES: Record<number, string> = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r', 0x22: '"', 0x5c: '\\' };

/** A path as git writes it in a diff header (core.quotePath on): C-quoted when it has `"`, `\`, control or non-ASCII bytes. */
function quoteGitPath(name: string): string {
  let out = '';
  let quoted = false;
  for (const b of Buffer.from(name, 'utf8')) {
    if (b in C_ESCAPES) out += `\\${C_ESCAPES[b]}`;
    else if (b < 0x20 || b >= 0x7f) out += `\\${b.toString(8).padStart(3, '0')}`;
    else {
      out += String.fromCharCode(b);
      continue;
    }
    quoted = true;
  }
  return quoted ? `"${out}"` : name;
}

/**
 * The patch `git diff --no-index -- /dev/null <path>` prints for a new file with content `data` (DIFF_FLAGS
 * prefixes, 7-digit abbreviated index), built in-process so git never opens the path (it would follow a symlink to
 * a folder). `mode` is 120000 for a symlink (data = link text), else 100644 / 100755.
 */
function newFilePatch(path: string, mode: string, data: Buffer, algo: 'sha1' | 'sha256'): Buffer {
  const blob = createHash(algo).update(`blob ${data.length}\0`).update(data).digest('hex');
  const b = quoteGitPath(`b/${path}`);
  const head = `diff --git ${quoteGitPath(`a/${path}`)} ${b}\nnew file mode ${mode}\nindex 0000000..${blob.slice(0, 7)}\n`;
  if (data.length === 0) return Buffer.from(head);
  if (data.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return Buffer.from(`${head}Binary files /dev/null and ${b} differ\n`);
  const n = countLines(data);
  const tab = path.includes(' ') ? '\t' : ''; // git marks the end of a name containing a space
  const parts: Buffer[] = [Buffer.from(`${head}--- /dev/null\n+++ ${b}${tab}\n@@ -0,0 +1${n === 1 ? '' : `,${n}`} @@\n`)];
  for (let start = 0; start < data.length; ) {
    const nl = data.indexOf(0x0a, start);
    const end = nl === -1 ? data.length : nl + 1;
    parts.push(Buffer.from('+'), data.subarray(start, end));
    start = end;
  }
  if (data[data.length - 1] !== 0x0a) parts.push(Buffer.from('\n\\ No newline at end of file\n'));
  return Buffer.concat(parts);
}

/** `[size, mtimeMs]` per path by lstat (null when missing): part of a working-tree diff's cache key. */
function diskStamp(worktree: string, paths: string[]): Array<[number, number] | null> {
  return paths.map((p) => {
    const st = tryLstat(join(worktree, p));
    return st === null ? null : [st.size, st.mtimeMs];
  });
}

/**
 * Files of a compare that includes the worktree's uncommitted changes (`worktree` already validated):
 * - combined = mergeBase → disk; each entry also in uncommitted (compareSha → disk) is `uncommitted: 'modified'`;
 * - uncommitted entries absent from combined (an edit undid the branch's change) are `'reverted'`;
 * - untracked files are status A, `'untracked'`.
 * - `gitlinks` (committed submodule pointer changes, which the working-tree diffs skip) are added untagged.
 * Every on-disk (not deleted) file gets its `hash-object --no-filters` blob, except an untracked file this process
 * can't read: it is listed with `additions: null` and an all-zero newBlob. Stat-only entries (no numstat line,
 * on-disk blob equal to the stored one) are dropped. More than MAX_WORKTREE_FILES uncommitted + untracked entries
 * fail with GIT_FAILED before anything is hashed or read.
 */
async function worktreeFiles(
  gitPath: string, worktree: string, mergeBase: string, compareSha: string, gitlinks: FileChange[],
): Promise<FileChange[]> {
  const tools = await workingTreeArgs(gitPath, worktree);
  const run = (args: string[]) => runGit({ gitPath, cwd: worktree, args: [...tools, ...args] });
  const diff = async (sha: string) => {
    const out = await run(['diff', '--raw', '--numstat', '-M', '-z', '--no-abbrev', ...DIFF_FLAGS, '--ignore-submodules=all', sha, '--']);
    return parseRawNumstatByPath(out.stdout);
  };
  const [combinedAll, uncommittedAll, others] = await Promise.all([
    diff(mergeBase),
    diff(compareSha),
    run(['ls-files', '--others', '--exclude-standard', '-z']),
  ]);

  const othersPaths = others.stdout.toString('utf8').split('\0').filter((p) => p !== '');
  const changed = othersPaths.length + uncommittedAll.length;
  if (changed > MAX_WORKTREE_FILES) {
    throw new HostError('GIT_FAILED', `${changed} changed files in the worktree: too many to include (check .gitignore)`);
  }

  // Only files and symlinks: an untracked nested repo is listed as `dir/`.
  const untracked: Array<{ path: string; st: Stats; readable: boolean }> = [];
  for (const path of othersPaths) {
    let st: Stats;
    try {
      st = lstatSync(join(worktree, path));
    } catch {
      continue; // removed since git listed it
    }
    if (st.isFile() || st.isSymbolicLink()) untracked.push({ path, st, readable: readable(join(worktree, path), st) });
  }

  // Deleted files (status D) are not on disk and are never hashed.
  const toHash = new Set<string>();
  for (const e of combinedAll) {
    if (e.file.status !== 'D' && (!e.hasNumstat || ALL_ZERO.test(e.file.newBlob))) toHash.add(e.file.path);
  }
  for (const e of uncommittedAll) if (e.file.status !== 'D') toHash.add(e.file.path);
  for (const u of untracked) if (u.readable) toHash.add(u.path);
  // A file can vanish while this runs (an editor's atomic save, a build): its hash is null. A vanished tracked file
  // reads as deleted on disk (all-zero newBlob, status as the diff gave it); a vanished untracked file is dropped.
  const hashPaths = [...toHash];
  const shas = await hashOnDiskIfPresent(gitPath, worktree, hashPaths);
  const onDisk = new Map(hashPaths.map((p, i) => [p, shas[i]]));
  const zero = '0'.repeat(compareSha.length);

  const real = (entries: WorkingTreeChange[]): FileChange[] =>
    entries.filter((e) => e.hasNumstat || e.file.status === 'D' || onDisk.get(e.file.path) !== e.file.oldBlob).map((e) => e.file);
  const withDisk = (f: FileChange): FileChange => {
    if (f.status === 'D' || !onDisk.has(f.path)) return f;
    return { ...f, newBlob: onDisk.get(f.path) ?? zero };
  };

  const combined = real(combinedAll);
  const uncommitted = real(uncommittedAll);
  const uncommittedPaths = new Set(uncommitted.map((f) => f.path));
  const files: FileChange[] = combined.map((f) =>
    uncommittedPaths.has(f.path) ? { ...withDisk(f), uncommitted: 'modified' } : withDisk(f));
  const listed = new Set(files.map((f) => f.path));
  for (const f of uncommitted) {
    if (!listed.has(f.path)) files.push({ ...withDisk(f), uncommitted: 'reverted' });
  }
  for (const { path, st, readable: canRead } of untracked) {
    if (listed.has(path) || uncommittedPaths.has(path)) continue; // e.g. `git rm --cached`: already listed as D
    if (!canRead) {
      files.push({ path, oldPath: null, status: 'A', additions: null, deletions: 0, oldBlob: zero, newBlob: zero, uncommitted: 'untracked' });
      continue;
    }
    const newBlob = onDisk.get(path);
    const additions = newBlob == null ? undefined : untrackedAdditions(join(worktree, path), st);
    if (newBlob == null || additions === undefined) continue; // vanished since git listed it
    files.push({ path, oldPath: null, status: 'A', additions, deletions: 0, oldBlob: zero, newBlob, uncommitted: 'untracked' });
  }
  const all = new Set(files.map((f) => f.path));
  for (const g of gitlinks) if (!all.has(g.path)) files.push(g);
  return files;
}

// ---------------------------------------------------------------------------------------------

export function createHandlers(ctx: { configFile: string }): Record<MethodName, Handler> {
  const versions = new Map<string, string>();
  const largeDiffs = new Map<string, DiffText>(); // insertion order = recency

  async function gitVersion(gitPath: string): Promise<string> {
    let v = versions.get(gitPath);
    if (v === undefined) {
      const out = await runGit({ gitPath, cwd: process.cwd(), args: ['--version'] });
      v = parseGitVersion(out.stdout.toString('utf8'));
      versions.set(gitPath, v);
    }
    return v;
  }

  async function openRepo(repoId: string) {
    const cfg = loadConfig(ctx.configFile);
    const { path } = await resolveRepo(cfg, repoId);
    const git = (args: string[], opts: { timeoutMs?: number } = {}) => runGit({ gitPath: cfg.gitPath, cwd: path, args, ...opts });
    const ref = (r: string) => validateRef(cfg.gitPath, path, r);
    return { cfg, path, git, ref };
  }
  type Repo = Awaited<ReturnType<typeof openRepo>>;

  async function listFiles(r: Repo, rangeArgs: string[]): Promise<FileChange[]> {
    const out = await r.git(['diff', '--raw', '--numstat', '-M', '-z', '--no-abbrev', ...DIFF_FLAGS, ...rangeArgs, '--']);
    return parseRawNumstat(out.stdout);
  }

  /**
   * Committed submodule pointer changes between mergeBase and compareSha, as the committed-only list has them.
   * The working-tree diffs pass `--ignore-submodules=all`, which hides these too; this tree-to-tree diff reads no
   * working tree, so it needs no such flag.
   */
  async function committedGitlinks(r: Repo, mergeBase: string, compareSha: string): Promise<FileChange[]> {
    const raw = await r.git(['diff', '--raw', '-z', '--no-abbrev', ...DIFF_FLAGS, mergeBase, compareSha, '--']);
    const paths = gitlinkPaths(raw.stdout);
    if (paths.length === 0) return [];
    const wanted = new Set(paths);
    const out = await r.git([
      '--literal-pathspecs', 'diff', '--raw', '--numstat', '-M', '-z', '--no-abbrev', ...DIFF_FLAGS, mergeBase, compareSha, '--', ...paths,
    ]);
    return parseRawNumstat(out.stdout).filter((f) => wanted.has(f.path));
  }

  /** Runs `produce` unless this exact large diff is cached; only diffs above the large threshold are retained. */
  async function diffText(key: string, produce: () => Promise<Buffer>): Promise<DiffText> {
    const hit = largeDiffs.get(key);
    if (hit) {
      largeDiffs.delete(key);
      largeDiffs.set(key, hit);
      return hit;
    }
    const buf = await produce();
    const d: DiffText = { buf, ends: computeChunkEnds(buf) };
    if (buf.length > TOO_LARGE_BYTES) {
      largeDiffs.set(key, d);
      while (largeDiffs.size > LARGE_DIFF_CACHE_SIZE) largeDiffs.delete(largeDiffs.keys().next().value as string);
    }
    return d;
  }

  /** Real path of the worktree in `w`, after resolveWorktree has matched it to the repo and the compare ref. */
  async function openWorktree(r: Repo, w: WorktreeParams): Promise<string> {
    return resolveWorktree(r.cfg.gitPath, r.path, w.worktreePath, await r.ref(w.compare));
  }

  /**
   * Throws BAD_PARAMS unless each of `paths` is exactly an entry of `git ls-files --cached --others
   * --exclude-standard` in the worktree (`run` carries workingTreeArgs): tracked, or untracked and not ignored. A
   * folder (listed by its files) or a nested repo (listed as `dir/`) is not an entry.
   */
  async function requireListed(run: (args: string[]) => Promise<{ stdout: Buffer }>, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    const out = await run(['--literal-pathspecs', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...paths]);
    const listed = new Set(out.stdout.toString('utf8').split('\0'));
    for (const p of paths) if (!listed.has(p)) throw badParams(`not a file of the working copy: ${p}`);
  }

  /**
   * `fromSha` → on-disk diff of `paths` in the worktree (each checked by pathInWorktree; those on disk must be
   * listed by requireListed). An untracked file (one path, listed by `git ls-files --others --exclude-standard`)
   * gets a new-file patch built in-process.
   * The large-diff cache key includes each path's on-disk [size, mtimeMs], so an edit is never served from cache.
   */
  async function worktreeDiffText(
    r: Repo, repoId: string, w: WorktreeParams, fromSha: string, paths: string[], untracked: boolean, ws: string[],
  ): Promise<DiffText> {
    const worktree = await openWorktree(r, w);
    const stats = paths.map((p) => pathInWorktree(worktree, p));
    const gitPath = r.cfg.gitPath;
    const tools = await workingTreeArgs(gitPath, worktree);
    const run = (args: string[]) => runGit({ gitPath, cwd: worktree, args: [...tools, ...args] });
    let untrackedSt: Stats | undefined;
    if (untracked) {
      const [path] = paths;
      if (paths.length !== 1) throw badParams('an untracked file has no oldPath');
      const st = stats[0];
      if (st === null) throw new HostError('GIT_FAILED', `${path} is no longer on disk`);
      const others = await run(['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', path]);
      const listed = others.stdout.toString('utf8').split('\0').includes(path);
      // A nested repo is listed as `dir/`: only files and symlinks are diffed.
      if (!listed || !(st.isFile() || st.isSymbolicLink())) throw badParams(`not an untracked file: ${path}`);
      untrackedSt = st;
    } else {
      // A path not on disk (a rename's old side, a deletion) has nothing to leak; git diffs it from fromSha alone.
      await requireListed(run, paths.filter((_, i) => stats[i] !== null));
    }
    const key = JSON.stringify(['worktree', gitPath, repoId, worktree, fromSha, untracked, paths, ws, diskStamp(worktree, paths)]);
    return diffText(key, async () => {
      if (untrackedSt !== undefined) return untrackedPatch(gitPath, worktree, paths[0], untrackedSt);
      const out = await run([
        '--literal-pathspecs', 'diff', '-M', '--unified=3', ...ws, ...DIFF_FLAGS, '--ignore-submodules=all', fromSha, '--', ...paths,
      ]);
      return out.stdout;
    });
  }

  /** New-file patch of an untracked file or symlink (`st` = its lstat), read without following it. */
  async function untrackedPatch(gitPath: string, worktree: string, path: string, st: Stats): Promise<Buffer> {
    const gone = () => new HostError('GIT_FAILED', `${path} is no longer a file on disk`);
    let data: Buffer | 'tooLarge' | undefined;
    try {
      data = readOnDisk(join(worktree, path), st, UNTRACKED_DIFF_MAX_BYTES);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== undefined && GONE_CODES.has(code)) throw gone();
      throw new HostError('GIT_FAILED', `cannot read ${path}: ${(e as Error).message}`);
    }
    if (data === undefined) throw gone();
    if (data === 'tooLarge') throw new HostError('GIT_FAILED', `${path} is too large to diff`);
    const mode = st.isSymbolicLink() ? '120000' : (st.mode & 0o100) !== 0 ? '100755' : '100644';
    return newFilePatch(path, mode, data, await objectFormat(gitPath, worktree));
  }

  /**
   * On-disk content of `path` in the worktree: a symlink is its link text; missing or not a file is GIT_FAILED; a
   * file git does not list (ignored) is BAD_PARAMS.
   */
  async function worktreeContent(r: Repo, w: WorktreeParams, path: string): Promise<FileContentResult> {
    const worktree = await openWorktree(r, w);
    const st = pathInWorktree(worktree, path);
    const gone = () => new HostError('GIT_FAILED', `${path} is no longer a file on disk`);
    if (st === null || !(st.isFile() || st.isSymbolicLink())) throw gone();
    const gitPath = r.cfg.gitPath;
    const tools = await workingTreeArgs(gitPath, worktree);
    await requireListed((args) => runGit({ gitPath, cwd: worktree, args: [...tools, ...args] }), [path]);
    let data: Buffer | 'tooLarge' | undefined;
    try {
      data = readOnDisk(join(worktree, path), st);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== undefined && GONE_CODES.has(code)) throw gone();
      throw new HostError('GIT_FAILED', `cannot read ${path}: ${(e as Error).message}`);
    }
    if (data === undefined) throw gone();
    if (data === 'tooLarge') return { tooLarge: true };
    if (data.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { binary: true };
    return { text: data.toString('utf8') };
  }

  /**
   * A range diff `from^..to` is only the user's own work when fromSha..to is one straight first-parent chain:
   * fromSha must be an ancestor of `to`, and walking first parents must reach every commit in the range (no
   * merge brought in other history). Otherwise the diff would show another branch's changes as theirs.
   */
  async function assertFirstParentChain(r: Repo, fromSha: string, parent: string, to: string): Promise<void> {
    const notChain = () => badParams('fromCommit..toCommit is not a straight first-parent chain of commits');
    try {
      await r.git(['merge-base', '--is-ancestor', fromSha, to]);
    } catch (e) {
      if (isGitFailed(e)) throw notChain();
      throw e;
    }
    const spec = parent === EMPTY_TREE ? [to] : [`${parent}..${to}`]; // root commit: everything up to `to`
    const count = async (extra: string[]) =>
      Number((await r.git(['rev-list', '--count', ...extra, ...spec, '--'])).stdout.toString('utf8').trim());
    const [all, firstParent] = await Promise.all([count([]), count(['--first-parent'])]);
    if (all !== firstParent) throw notChain();
  }

  /**
   * One overview row. Each git lookup fails on its own into null, so a broken worktree never fails the whole list.
   * Object lookups run in the main repo (the object store is shared), so a missing folder needs no git run inside it.
   */
  async function worktreeRow(r: Repo, e: WorktreeEntry, baseSha: string | null): Promise<Worktree> {
    const head = e.head !== null && !UNBORN_HEAD.test(e.head) ? e.head : null;
    const missing = !existsSync(e.path);
    const attempt = async <T>(fn: () => Promise<T>): Promise<T | null> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof HostError) return null; // git failed or timed out: this field is unknown
        throw err; // anything else is a bug, not a broken worktree
      }
    };
    const lastCommitTime = head === null ? null : await attempt(async () => {
      const t = await r.git(['log', '-1', '--no-show-signature', '--format=%ct', head, '--']);
      const n = Number(t.stdout.toString('utf8').trim());
      return Number.isInteger(n) ? n : null;
    });
    const counts = baseSha === null || head === null ? null : await attempt(async () => {
      await r.git(['merge-base', baseSha, head]); // fails when the histories are unrelated
      const c = await r.git(['rev-list', '--left-right', '--count', `${baseSha}...${head}`, '--']);
      const [behind, ahead] = c.stdout.toString('utf8').trim().split(/\s+/).map(Number);
      return Number.isInteger(behind) && Number.isInteger(ahead) ? { behind, ahead } : null;
    });
    const changedFiles = missing ? null : await attempt(() => countChanges(r.cfg.gitPath, e.path));
    const real = tryRealpath(e.path);
    return {
      path: e.path,
      isMain: e.path === r.path || (real !== null && real === r.path),
      branch: e.branch,
      head,
      locked: e.locked,
      lockReason: e.lockReason,
      prunable: e.prunable || missing,
      missing,
      ahead: counts?.ahead ?? null,
      behind: counts?.behind ?? null,
      changedFiles,
      lastCommitTime,
    };
  }

  function roots(cfg: HostConfig): string[] {
    return [...cfg.roots];
  }

  const handlers: Record<MethodName, Handler> = {
    async hostInfo(): Promise<HostInfo> {
      const cfg = loadConfig(ctx.configFile);
      const gv = await gitVersion(cfg.gitPath);
      return { version: HOST_VERSION, gitVersion: gv, supportsRemergeDiff: versionAtLeast(gv, 2, 36), supportsIgnoreWhitespace: true, supportsWorktrees: true, supportsListDirs: true };
    },

    async listDirs(params): Promise<ListDirsResult> {
      const prefix = asParams(params).prefix;
      if (typeof prefix !== 'string') throw badParams('prefix must be a string');
      if (prefix.includes('\0')) throw badParams('prefix must not contain NUL');
      return listDirs(prefix, homedir());
    },

    async listWorktrees(params): Promise<Worktree[]> {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const base = p.base === undefined || p.base === null ? null : reqString(p, 'base');
      const r = await openRepo(repoId);
      const baseSha = base === null ? null : await r.ref(base); // a bad base fails the call, before any per-entry work
      const out = await r.git(['worktree', 'list', '--porcelain']);
      const entries = parseWorktreeList(out.stdout.toString('utf8')).filter((e) => !e.bare);
      const rows = await mapLimit(entries, WORKTREE_CONCURRENCY, (e) => worktreeRow(r, e, baseSha));
      // git lists the main copy first; keep it there, then newest commit first with unknown times last.
      const main = rows.filter((w) => w.isMain);
      const rest = rows
        .filter((w) => !w.isMain)
        .sort((a, b) => (b.lastCommitTime ?? -1) - (a.lastCommitTime ?? -1)); // unknown (null) sorts last
      return [...main, ...rest];
    },

    async getRoots(): Promise<string[]> {
      return roots(loadConfig(ctx.configFile));
    },

    async addRoot(params): Promise<string[]> {
      const raw = reqString(asParams(params), 'path');
      const expanded = expandHome(raw);
      if (!isAbsolute(expanded)) throw badParams('path must be absolute');
      let real: string;
      try {
        real = realpathSync(expanded);
        if (!statSync(real).isDirectory()) throw new Error('not a directory');
      } catch {
        throw badParams(`Not an existing directory: ${raw}`);
      }
      const cfg = loadConfig(ctx.configFile);
      if (!cfg.roots.some((r) => r === real || resolveRoot(r) === real)) {
        cfg.roots.push(real);
        saveConfig(ctx.configFile, cfg);
      }
      return roots(cfg);
    },

    async removeRoot(params): Promise<string[]> {
      const raw = reqString(asParams(params), 'path');
      const target = resolveRoot(raw);
      const cfg = loadConfig(ctx.configFile);
      const kept = cfg.roots.filter((r) => r !== raw && (target === null || resolveRoot(r) !== target));
      if (kept.length !== cfg.roots.length) saveConfig(ctx.configFile, { ...cfg, roots: kept });
      return kept;
    },

    async discoverRepos() {
      return discoverRepos(loadConfig(ctx.configFile));
    },

    async listBranches(params): Promise<BranchList> {
      const repoId = reqString(asParams(params), 'repo');
      const r = await openRepo(repoId);
      const refs = await r.git(['for-each-ref', '--sort=-committerdate', `--format=${FOR_EACH_REF_FORMAT}`, 'refs/heads', 'refs/remotes']);
      const symbolic = async (ref: string): Promise<string | null> => {
        try {
          const out = await r.git(['symbolic-ref', '--short', '-q', ref]);
          return out.stdout.toString('utf8').trim() || null;
        } catch (e) {
          if (isGitFailed(e)) return null; // detached HEAD / no origin/HEAD
          throw e;
        }
      };
      const [current, originHead] = await Promise.all([symbolic('HEAD'), symbolic('refs/remotes/origin/HEAD')]);
      // %(worktreepath) also names the main working copy; only linked worktrees get the "worktree" tag.
      const isMain = (wt: string) => wt === r.path || tryRealpath(wt) === r.path;
      const branches = parseRefs(refs.stdout.toString('utf8'))
        .map((b) => (b.worktreePath !== null && isMain(b.worktreePath) ? { ...b, worktreePath: null } : b));
      return { branches, current, originHead };
    },

    async compareSummary(params): Promise<CompareSummary> {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const base = reqString(p, 'base');
      const compare = reqString(p, 'compare');
      const worktreePath = p.worktreePath === undefined || p.worktreePath === null ? undefined : reqString(p, 'worktreePath');
      const r = await openRepo(repoId);
      const [baseSha, compareSha] = [await r.ref(base), await r.ref(compare)];
      let mergeBase: string;
      try {
        mergeBase = (await r.git(['merge-base', baseSha, compareSha])).stdout.toString('utf8').trim();
      } catch (e) {
        if (isGitFailed(e)) throw new HostError('NO_MERGE_BASE', `No merge base between ${base} and ${compare}`);
        throw e;
      }
      const worktree = worktreePath === undefined ? undefined : await resolveWorktree(r.cfg.gitPath, r.path, worktreePath, compareSha);
      const log = await r.git(['log', '--topo-order', '--no-show-signature', `--format=${LOG_FORMAT}`, `${baseSha}..${compareSha}`, '--']);
      const commits = parseLog(log.stdout.toString('utf8'));
      if (worktree === undefined) {
        const files = await listFiles(r, [`${baseSha}...${compareSha}`]);
        return { mergeBase, baseSha, compareSha, commits, files };
      }
      const files = await worktreeFiles(r.cfg.gitPath, worktree, mergeBase, compareSha, await committedGitlinks(r, mergeBase, compareSha));
      return { mergeBase, baseSha, compareSha, commits, files, worktreePath: worktree };
    },

    async fileDiff(params): Promise<FileDiffResult> {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const [from, to] = [reqString(p, 'from'), reqString(p, 'to')];
      const path = relPath(p.path, 'path');
      const oldPath = optRelPath(p, 'oldPath');
      const allowLarge = optBool(p, 'allowLarge');
      const chunk = optIndex(p, 'chunk');
      const ws = whitespaceArgs(p);
      const untracked = optBool(p, 'untracked');
      const w = to === WORKTREE ? worktreeParams(p, 'to') : undefined;
      if (untracked && w === undefined) throw badParams(`untracked needs to: '${WORKTREE}'`);
      const paths = oldPath !== undefined && oldPath !== path ? [oldPath, path] : [path];
      const r = await openRepo(repoId);
      if (w !== undefined) {
        const d = await worktreeDiffText(r, repoId, w, await r.ref(from), paths, untracked, ws);
        return diffResult(d, allowLarge, chunk);
      }
      const [fromSha, toSha] = [await r.ref(from), await r.ref(to)];
      const key = JSON.stringify(['diff', r.cfg.gitPath, repoId, fromSha, toSha, paths, ws]);
      const d = await diffText(key, async () => {
        const out = await r.git(['--literal-pathspecs', 'diff', '-M', '--unified=3', ...ws, ...DIFF_FLAGS, fromSha, toSha, '--', ...paths]);
        return out.stdout;
      });
      return diffResult(d, allowLarge, chunk);
    },

    async fileContent(params): Promise<FileContentResult> {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const rev = reqString(p, 'rev');
      const path = relPath(p.path, 'path');
      const w = rev === WORKTREE ? worktreeParams(p, 'rev') : undefined;
      const r = await openRepo(repoId);
      if (w !== undefined) return worktreeContent(r, w, path);
      const sha = await r.ref(rev);
      const size = Number((await r.git(['cat-file', '-s', `${sha}:${path}`])).stdout.toString('utf8').trim());
      if (size > TOO_LARGE_BYTES) return { tooLarge: true };
      // cat-file, not show: show runs revision parsing, which reads `a..b` inside the path as a range.
      const out = await r.git(['cat-file', 'blob', `${sha}:${path}`]);
      if (out.stdout.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { binary: true };
      return { text: out.stdout.toString('utf8') };
    },

    async commitRangeSummary(params) {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const [fromCommit, toCommit] = [reqString(p, 'fromCommit'), reqString(p, 'toCommit')];
      const r = await openRepo(repoId);
      const [fromSha, to] = [await r.ref(fromCommit), await r.ref(toCommit)];
      let from = EMPTY_TREE;
      try {
        const parent = await r.git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${fromSha}^`]);
        from = parent.stdout.toString('utf8').trim() || EMPTY_TREE;
      } catch (e) {
        if (!isGitFailed(e)) throw e; // no parent: a root commit
      }
      await assertFirstParentChain(r, fromSha, from, to);
      return { files: await listFiles(r, [from, to]), from, to };
    },

    async mergeCommitDiff(params) {
      const p = asParams(params);
      const repoId = reqString(p, 'repo');
      const commit = reqString(p, 'commit');
      const path = optRelPath(p, 'path');
      const oldPath = optRelPath(p, 'oldPath');
      const allowLarge = optBool(p, 'allowLarge');
      const chunk = optIndex(p, 'chunk');
      const ws = whitespaceArgs(p);
      const r = await openRepo(repoId);
      const sha = await r.ref(commit);
      const remerge = versionAtLeast(await gitVersion(r.cfg.gitPath), 2, 36);
      const mode = remerge ? '--remerge-diff' : '--cc';

      if (path !== undefined) {
        // Both sides of a rename, so -M can pair them instead of showing a whole-file add.
        const paths = oldPath !== undefined && oldPath !== path ? [oldPath, path] : [path];
        const key = JSON.stringify(['merge', r.cfg.gitPath, repoId, sha, paths, ws]);
        const d = await diffText(key, async () => {
          const out = await r.git(['--literal-pathspecs', 'show', mode, '--format=', '-M', ...ws, ...DIFF_FLAGS, sha, '--', ...paths]);
          return out.stdout;
        });
        return diffResult(d, allowLarge, chunk);
      }

      if (remerge) {
        const out = await r.git(['show', '--remerge-diff', '--format=', '--raw', '--numstat', '-M', '-z', '--no-abbrev', ...DIFF_FLAGS, sha, '--']);
        return { files: parseRawNumstat(out.stdout) };
      }
      // Old git: --cc raw output is a combined format our parser does not read, so list names only.
      const out = await r.git(['show', '--cc', '--format=', '--name-only', '-z', ...DIFF_FLAGS, sha, '--']);
      const zero = '0'.repeat(40);
      const files: FileChange[] = out.stdout
        .toString('utf8')
        .split('\0')
        .filter((n) => n !== '')
        .map((name) => ({ path: name, oldPath: null, status: 'M', additions: 0, deletions: 0, oldBlob: zero, newBlob: zero }));
      return { files };
    },

    async fetch(params) {
      const repoId = reqString(asParams(params), 'repo');
      const r = await openRepo(repoId);
      await r.git(['fetch', '--prune'], { timeoutMs: FETCH_TIMEOUT_MS });
      return { ok: true };
    },
  };
  return handlers;
}
