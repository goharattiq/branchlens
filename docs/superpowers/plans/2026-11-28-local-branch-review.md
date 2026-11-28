# Local Branch Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome extension (MV3) plus a Chrome-launched Node native host that lets the user review committed work on a local branch, GitHub-PR style, before opening a PR.

**Architecture:** The extension's full-tab Review page talks to a Node native-messaging host over a long-lived `connectNative` port. The host runs an allow-list of read-only `git` commands (plus user-triggered `fetch`) via `execFile` and returns parsed JSON. All UI state (rules, viewed marks, last branches) lives in `chrome.storage.local`; project roots live in the host's own config file.

**Tech Stack:** TypeScript 5, Node ≥ 18 (user has 20.18) for the host (no runtime npm deps, compiled with `tsc`), React 18 + Vite 5 for the extension, `ignore` (gitignore matching), `highlight.js` (syntax highlighting), Vitest + @testing-library/react + jsdom for tests.

**Spec:** `docs/2026-11-28-local-branch-review-extension-design.md` — read it alongside this plan; section numbers below (§) refer to it.

## Global Constraints

- macOS + Google Chrome only; extension loaded unpacked; Manifest V3.
- Native host name: `com.localbranchreview.host`. Host manifest path: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.localbranchreview.host.json`.
- Host install dir: `~/.local-branch-review/`; host config: `~/.local-branch-review/config.json` (`{ "roots": string[], "gitPath": string }`).
- Host has **no runtime npm dependencies**.
- Host→extension message ≤ 1 MB; any single diff text > 900_000 bytes is chunked (§6.2).
- Every git call: `execFile(gitPath, args)`, never a shell; env adds `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, `LC_ALL=C`.
- Every diff/show call includes `--no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/`; raw listings use `--no-abbrev`.
- Branch diff = three-dot (`base...compare`); commit list = `base..compare --topo-order`; rename detection `-M` always on.
- The only non-read git command is `fetch --prune`, 60 s timeout, user-triggered only.
- Repos are identified by the realpath of `git rev-parse --git-common-dir` (worktrees fold into their repo).
- Repo content (paths, messages, file text) is rendered as text only — never `innerHTML`/`dangerouslySetInnerHTML` except highlight.js output, which escapes input.
- git ≥ 2.36 needed for `--remerge-diff`; older → fall back to `--cc`.
- Seeded global skip rules (exact): `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Pipfile.lock`, `Cargo.lock`, `dist/`, `build/`, `*.map`, `*.min.js`, `*.min.css`.
- Discovery: depth ≤ 4, skip dirs `node_modules`, `.venv`, `venv`, `dist`, `build`, `.cache`.
- Large diff collapsed threshold: > 1,500 changed lines → "Load diff".

## Review Focus

1. **File paths with spaces, unicode, tabs or quotes** — must list, diff, and match rules exactly (no git quoting like `"\303\274"`). → test in Task 2 (`parseRawNumstat` on a fixture with `dir with space/ünï "q".txt`).
2. **A repo with no remote at all** (local-only, no `origin/HEAD`) — defaults must fall back to local `main`/`master`/`develop`, not error. → test in Task 9 (`pickDefaults` with no remote branches).
3. **Branch names with slashes** (`feature/TXT-123`, `origin/feature/x`) — must survive URL state round-trip and ref validation. → tests in Task 4 (`validateRef`) and Task 9 (`encodeUrlState`/`decodeUrlState`).
4. **A deleted file previously marked Viewed** (new blob is all zeros) and **a file re-added after deletion** — Viewed reset must not crash or keep a stale tick. → test in Task 8.
5. **A cached repo that has since been moved/deleted** — selecting it shows "Repo not found — Rescan" instead of a blank page. → test in Task 4 (`REPO_NOT_FOUND` error) and Task 9 (header renders the error state).

---

## File Structure

```
package.json                  root: workspaces scripts, devDeps (typescript, vitest, vite, react, etc.)
tsconfig.base.json
shared/types.ts               protocol + domain types used by host and extension
host/
  tsconfig.json               compiles host/src + shared → host/dist (CommonJS, node18)
  src/framing.ts              native-messaging 4-byte length framing
  src/git.ts                  runGit(): execFile wrapper (env, timeout, maxBuffer)
  src/parse.ts                parse --raw --numstat -z, log, for-each-ref output
  src/config.ts               load/save config.json, isInsideRoots()
  src/repos.ts                discoverRepos(), resolveRepo()
  src/methods.ts              one handler per protocol method
  src/main.ts                 stdin loop → dispatch → stdout
  test/fixture.ts             builds throwaway git repos for tests
  test/*.test.ts
extension/
  manifest.json               MV3, key, permissions: nativeMessaging, storage
  extension-key.pem           private key (gitignored) used once to derive `key`
  extension-id.txt            the fixed extension ID (read by installer)
  vite.config.ts              multi-page build: review.html, options.html, sw
  review.html, options.html
  src/sw.ts                   toolbar click → open/focus review tab
  src/lib/hostClient.ts       connectNative port, request/response by id
  src/lib/storage.ts          typed chrome.storage.local wrappers
  src/lib/rules.ts            skip-rule matching
  src/lib/viewed.ts           viewed marks, reset, progress, prune
  src/lib/diffParse.ts        unified diff text → hunks/lines
  src/lib/urlState.ts         review.html query string ⇄ state
  src/lib/defaults.ts         pickDefaults()
  src/lib/commitSelection.ts  click / shift-click / merge-boundary logic
  src/review/App.tsx          page shell, tabs, setup screens
  src/review/Header.tsx       repo/base/compare pickers, summary, Fetch
  src/review/Picker.tsx       searchable dropdown
  src/review/FileTree.tsx     tree + filter + status icons
  src/review/DiffCard.tsx     one file: header, viewed box, lazy diff
  src/review/DiffView.tsx     split/unified rendering, highlight, expand context
  src/review/CommitsTab.tsx
  src/review/useShortcuts.ts
  src/options/Options.tsx     roots, hidden repos, rules editor
  test/*.test.ts(x)
install/install.sh
install/launcher.sh.tmpl
```

## Shared types (defined in Task 1, used everywhere)

`shared/types.ts`:

```ts
export interface RpcRequest { id: number; method: MethodName; params: unknown }
export type RpcResponse =
  | { id: number; result: unknown }
  | { id: number; error: { code: ErrorCode; message: string } };
export type ErrorCode = 'NOT_IN_ROOTS' | 'REPO_NOT_FOUND' | 'BAD_REF' | 'NO_MERGE_BASE'
  | 'GIT_FAILED' | 'TIMEOUT' | 'UNKNOWN_METHOD' | 'BAD_PARAMS';
export type MethodName = 'getRoots' | 'addRoot' | 'removeRoot' | 'discoverRepos' | 'listBranches'
  | 'compareSummary' | 'fileDiff' | 'fileContent' | 'commitRangeSummary' | 'mergeCommitDiff'
  | 'fetch' | 'hostInfo';

export interface Repo { id: string; path: string; root: string; displayName: string; worktrees: string[] }
export interface Branch { name: string; kind: 'local' | 'remote'; lastCommitTime: number; worktreePath: string | null }
export interface BranchList { branches: Branch[]; current: string | null; originHead: string | null }
export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
export interface FileChange {
  path: string; oldPath: string | null; status: FileStatus;
  additions: number | null; deletions: number | null; // null = binary
  oldBlob: string; newBlob: string; // 40-hex; all-zero for absent side
}
export interface Commit { sha: string; parents: string[]; subject: string; body: string;
  authorName: string; authorTime: number; isMerge: boolean }
export interface CompareSummary { mergeBase: string; baseSha: string; compareSha: string;
  commits: Commit[]; files: FileChange[] }
export interface FileDiffChunk { text: string; nextChunk: number | null }
export type FileDiffResult = ({ kind: 'diff' } & FileDiffChunk) | { kind: 'tooLarge'; bytes: number };
export interface HostInfo { version: string; gitVersion: string; supportsRemergeDiff: boolean }
```

Method params (exact):

| Method | Params | Result |
|---|---|---|
| `hostInfo` | `{}` | `HostInfo` |
| `getRoots` / `addRoot` / `removeRoot` | `{}` / `{ path }` / `{ path }` | `string[]` (roots after change) |
| `discoverRepos` | `{}` | `Repo[]` |
| `listBranches` | `{ repo }` (repo = `Repo.id`) | `BranchList` |
| `compareSummary` | `{ repo, base, compare }` | `CompareSummary` |
| `fileDiff` | `{ repo, from, to, path, oldPath?, allowLarge?, chunk? }` | `FileDiffResult` |
| `fileContent` | `{ repo, rev, path }` | `{ text: string } \| { binary: true }` |
| `commitRangeSummary` | `{ repo, fromCommit, toCommit }` (oldest and newest selected commit; equal for one commit) | `{ files: FileChange[]; from: string; to: string }` — `from` = resolved SHA of `fromCommit^`, or the empty-tree SHA for a root commit; `to` = resolved `toCommit`. The UI passes these straight to `fileDiff`. |
| `mergeCommitDiff` | `{ repo, commit, path? }` | `{ files: FileChange[] }` without `path`; `FileDiffResult` with it |
| `fetch` | `{ repo }` | `{ ok: true }` |

---

### Task 1: Project scaffold and native-messaging framing

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`, `shared/types.ts`, `host/tsconfig.json`, `host/src/framing.ts`
- Test: `host/test/framing.test.ts`

**Interfaces:**
- Produces: all types in "Shared types" above; `encodeMessage(obj: unknown): Buffer`; `class MessageReader { push(chunk: Buffer): unknown[] }` (accumulates bytes, returns every complete decoded message).

- [ ] **Step 1: `git init`, create root `package.json`** with scripts `"test": "vitest run"`, `"build:host": "tsc -p host"`, `"build:ext": "vite build --config extension/vite.config.ts"`, `"build": "npm run build:host && npm run build:ext"`; devDeps `typescript@5`, `vitest@2`, `@types/node@20`. `.gitignore`: `node_modules/`, `host/dist/`, `extension/dist/`, `extension/extension-key.pem`. Run `npm install`.
- [ ] **Step 2: Write `shared/types.ts`** exactly as in "Shared types".
- [ ] **Step 3: Write the failing tests** in `host/test/framing.test.ts`:
  - `encodeMessage({a:1})` → first 4 bytes are UInt32LE `7`, rest is `{"a":1}`.
  - `MessageReader` given one buffer holding two messages returns both, in order.
  - Given a message split across three `push` calls at byte offsets 2 and 6, returns `[]`, `[]`, `[msg]`.
  - UTF-8 payload `{"p":"ünï"}` round-trips (length counts bytes, not chars).
- [ ] **Step 4: Run** `npx vitest run host/test/framing.test.ts` → FAIL (module not found).
- [ ] **Step 5: Implement** `host/src/framing.ts` (UInt32LE native-order length; macOS is little-endian).
- [ ] **Step 6: Run** tests → PASS. `npx tsc -p host --noEmit` → no errors.
- [ ] **Step 7: Commit** `chore: scaffold project and native messaging framing`.

---

### Task 2: Git runner, fixture repos, and output parsers

**Files:**
- Create: `host/src/git.ts`, `host/src/parse.ts`, `host/test/fixture.ts`
- Test: `host/test/parse.test.ts`, `host/test/git.test.ts`

**Interfaces:**
- Produces:
  - `runGit(opts: { gitPath: string; cwd: string; args: string[]; timeoutMs?: number /*default 30000*/; maxBuffer?: number /*default 64MB*/ }): Promise<{ stdout: Buffer; stderr: string }>` — rejects with `HostError('GIT_FAILED' | 'TIMEOUT', message)`.
  - `class HostError extends Error { code: ErrorCode }` (in `git.ts`).
  - `DIFF_FLAGS: string[]` = `['--no-ext-diff','--no-textconv','--no-color','--src-prefix=a/','--dst-prefix=b/']`.
  - `parseRawNumstat(z: Buffer): FileChange[]`
  - `LOG_FORMAT: string` = `'%H%x00%P%x00%an%x00%at%x00%s%x00%b%x1e'`; `parseLog(out: string): Commit[]`
  - `FOR_EACH_REF_FORMAT: string` = `'%(refname)%00%(committerdate:unix)%00%(worktreepath)'`; `parseRefs(out: string): Branch[]` (drops `refs/remotes/*/HEAD`; `refs/heads/x` → local `x`; `refs/remotes/origin/x` → remote `origin/x`; empty worktreepath → `null`).
  - Test helper `makeRepo(): Promise<{ dir: string; git: (...args: string[]) => string; write: (path: string, text: string) => void; commit: (msg: string) => string }>` — temp dir, `git init -b develop`, sets local user.name/email, `commit.gpgsign=false`.

- [ ] **Step 1: Write `host/test/fixture.ts`** (`makeRepo` as above; `git` runs `execFileSync('git', args, {cwd})`).
- [ ] **Step 2: Write failing tests** in `host/test/parse.test.ts` — each builds a fixture and runs real `git diff --raw --numstat -M -z --no-abbrev <DIFF_FLAGS>`:
  - Modify `a.txt` (+2/−1): one entry `{status:'M', path:'a.txt', oldPath:null, additions:2, deletions:1}`, both blobs 40-hex.
  - Rename `old.txt`→`new.txt` with one line changed: `{status:'R', path:'new.txt', oldPath:'old.txt'}` and correct counts.
  - Binary file (bytes `0x00 0xff`): `additions:null, deletions:null`.
  - Deleted file: `status:'D'`, `newBlob === '0'.repeat(40)`.
  - **Review Focus 1:** file `dir with space/ünï "q".txt` added → `path` equals that string exactly.
  - `parseLog`: two commits, one with a multi-line body; second commit is a merge → `isMerge:true`, `parents.length===2`.
  - `parseRefs`: output containing `refs/heads/feature/TXT-1`, `refs/remotes/origin/HEAD`, `refs/remotes/origin/develop` → two branches, names `feature/TXT-1` and `origin/develop`.
- [ ] **Step 3: Write failing tests** in `host/test/git.test.ts`: `runGit` with `args:['rev-parse','HEAD']` returns 40-hex; with `['no-such-cmd']` rejects with code `GIT_FAILED`; with a script that sleeps (`gitPath: '/bin/sleep', args:['5'], timeoutMs:100`) rejects with `TIMEOUT`; env passed includes `GIT_TERMINAL_PROMPT=0`.
- [ ] **Step 4: Run** `npx vitest run host/test` → FAIL.
- [ ] **Step 5: Implement `git.ts`** (`execFile` with `encoding:'buffer'`, env = `process.env` + the three vars from Global Constraints).
- [ ] **Step 6: Implement `parse.ts`.** `-z` raw+numstat layout (raw records first, then numstat):

  ```
  raw:      ":<om> <nm> <oblob> <nblob> <S>[score]\0<path>\0"            (S ∈ AMDT)
            ":<om> <nm> <oblob> <nblob> R<score>\0<old>\0<new>\0"         (R, C)
  numstat:  "<add>\t<del>\t<path>\0"                                       ("-" "-" = binary)
            "<add>\t<del>\t\0<old>\0<new>\0"                              (rename/copy)
  ```
  Join numstat to raw by index (same order). Parse `parseLog` by splitting on `\x1e`, then `\0`; trim leading newline git adds between records.
- [ ] **Step 7: Run** tests → PASS.
- [ ] **Step 8: Commit** `feat(host): git runner and diff/log/ref parsers`.

---

### Task 3: Host config and repo discovery

**Files:**
- Create: `host/src/config.ts`, `host/src/repos.ts`
- Test: `host/test/config.test.ts`, `host/test/repos.test.ts`

**Interfaces:**
- Consumes: `runGit`, `HostError` (Task 2).
- Produces:
  - `interface HostConfig { roots: string[]; gitPath: string }`
  - `loadConfig(file: string): HostConfig` (missing file → `{roots:[], gitPath:'git'}`); `saveConfig(file: string, c: HostConfig): void` (atomic write via temp + rename).
  - `expandHome(p: string): string`; `isInsideRoots(p: string, roots: string[]): boolean` (both sides `realpathSync`; `p === root` or `p` starts with `root + sep`; nonexistent → false).
  - `discoverRepos(cfg: HostConfig): Promise<Repo[]>`
  - `resolveRepo(cfg: HostConfig, repoId: string): Promise<{ id: string; path: string }>` — throws `HostError('NOT_IN_ROOTS')` or `HostError('REPO_NOT_FOUND')`.

- [ ] **Step 1: Write failing tests** `config.test.ts`: `loadConfig` of missing file → defaults; save→load round-trip; `isInsideRoots('/tmp/x/../etc', ['/tmp/x'])` false; a symlink inside root pointing outside → false; root itself → true; `expandHome('~/p')` → `${os.homedir()}/p`.
- [ ] **Step 2: Write failing tests** `repos.test.ts` using a temp root containing: `a/` (repo), `group/b/` (repo), `deep/1/2/3/4/c/` (repo at depth 6 → **not** found), `x/node_modules/d/` (repo → skipped), repo `a` with a linked worktree at `a/.claude/worktrees/wt1` (`git worktree add`), and a submodule inside `group/b/sub`. Assert:
  - Exactly two repos: `a` and `group/b`; `displayName` = path relative to root (`a`, `group/b`).
  - Repo `a`'s `worktrees` contains the realpath of `wt1`; there is no separate repo entry for `wt1` or for the submodule.
  - `Repo.id` equals realpath of `a/.git`.
  - `resolveRepo(cfg, idOfA)` → `{ path: realpath(a) }`; after `rm -rf a` → rejects `REPO_NOT_FOUND`; an id outside roots → `NOT_IN_ROOTS`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.** Walk with `fs.readdirSync(withFileTypes)`; a dir whose `.git` entry is a **directory** is a repo (don't descend); ignore `.git` files. For each repo: `rev-parse --path-format=absolute --git-common-dir` → realpath = `id`; `worktree list --porcelain` → `worktree <path>` lines other than the main one = `worktrees`. `resolveRepo`: id must exist on disk and be inside roots; `path` = parent of the common git dir.
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `feat(host): config file and repo discovery with worktree folding`.

---

### Task 4: Host methods, dispatcher, and stdio entry point

**Files:**
- Create: `host/src/methods.ts`, `host/src/main.ts`
- Test: `host/test/methods.test.ts`, `host/test/main.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `validateRef(gitPath: string, cwd: string, ref: string): Promise<string>` → resolved commit SHA; throws `BAD_REF` if `ref` starts with `-`, fails `git check-ref-format --allow-onelevel` **and** isn't a 4–40 hex SHA, or `rev-parse --verify --quiet --end-of-options <ref>^{commit}` fails. The empty-tree SHA `4b825dc642cb6eb9a060e54bf8d69288fbee4904` is accepted as-is (it's a tree, used as `from` for root commits).
  - `createHandlers(ctx: { configFile: string }): Record<MethodName, (params: any) => Promise<unknown>>` — implements the methods table; reloads config on each call.
  - `main.ts`: reads stdin through `MessageReader`, dispatches each request concurrently, writes `RpcResponse` via `encodeMessage`; unknown method → `UNKNOWN_METHOD`; thrown `HostError` → `{error:{code,message}}`; any other throw → `GIT_FAILED` with message. Never writes anything else to stdout (logs go to stderr).
  - Large diffs: `fileDiff` text > 900_000 bytes and `!allowLarge` → `{kind:'tooLarge', bytes}`; with `allowLarge` → 900_000-byte chunks split on a UTF-8 boundary, `chunk` index param (default 0), `nextChunk` = next index or `null`. Host keeps the last 5 large diff texts in an in-memory LRU keyed by params.

- [ ] **Step 1: Write failing tests** `methods.test.ts` (fixture: `develop` with 2 commits; `feature/TXT-1` branched from develop's 1st commit with 2 commits; then `develop` gets 1 more commit; then `develop` merged into the feature with a conflict resolved by hand in `conflict.txt`):
  - `compareSummary({base:'develop', compare:'feature/TXT-1'})`: `commits` = the feature's 2 commits + the merge commit (3, newest first); `files` contains only the feature's own changes **and not** the file added by develop's later commit (three-dot); `mergeBase` = develop tip (merge moved it).
  - **Review Focus 3:** `validateRef` accepts `feature/TXT-1` and `origin/feature/x` (after creating that remote ref with `update-ref`); rejects `--output=/tmp/x`, `a..b`, and `nope`.
  - `fileDiff` for a modified file returns `kind:'diff'` text starting with `diff --git a/`; for a generated 2 MB file without `allowLarge` → `tooLarge`; with `allowLarge` → chunks whose concatenation equals `git diff` output and the last has `nextChunk:null`.
  - `fileContent` of a text file returns its text; of the binary → `{binary:true}`.
  - `commitRangeSummary` over the feature's first commit only → just that commit's files, `from` = that commit's parent SHA; over the repo's root commit → `from` = empty-tree SHA, and `fileDiff` with that `from` succeeds.
  - `mergeCommitDiff({commit:<merge>})` → files = `[conflict.txt]` only (remerge-diff); a clean merge commit → `files: []`.
  - `listBranches` → includes `develop`, `feature/TXT-1`; `current` = checked-out branch; `originHead` = `null` (no remote) — and after `git remote add origin <bare clone>` + `fetch` + `remote set-head origin develop` → `'origin/develop'`.
  - **Review Focus 5:** any method with a removed repo id → error code `REPO_NOT_FOUND`.
  - `hostInfo().supportsRemergeDiff` true for git ≥ 2.36 (parse `git --version`).
- [ ] **Step 2: Write failing test** `main.test.ts`: build host (`npx tsc -p host`), spawn `node host/dist/host/src/main.js` with `LBR_CONFIG=<temp config>`, write two framed requests (`hostInfo`, `nope`), read two framed responses: ids match, second has `error.code === 'UNKNOWN_METHOD'`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement `methods.ts`.** Git argv per method (all diff/show calls include `DIFF_FLAGS`):
  - `compareSummary`: `merge-base <b> <c>` (exit 1 → `NO_MERGE_BASE`); `log --topo-order --format=LOG_FORMAT <b>..<c>`; `diff --raw --numstat -M -z --no-abbrev <b>...<c>`.
  - `fileDiff`: `diff -M --unified=3 <from> <to> -- [oldPath] path`. The UI passes `from = mergeBase` for the branch view.
  - `fileContent`: `cat-file -s` then `show <rev>:<path>`; binary = contains a NUL in first 8000 bytes.
  - `commitRangeSummary`: resolve `from = rev-parse <fromCommit>^` (no parent → empty tree `4b825dc642cb6eb9a060e54bf8d69288fbee4904`), then `diff --raw --numstat -M -z --no-abbrev <from> <toCommit>`; return `{files, from, to}`.
  - `mergeCommitDiff`: `show --remerge-diff --format= --raw --numstat -M -z --no-abbrev <commit>` (fallback `--cc` when unsupported); with `path`: `show --remerge-diff --format= <commit> -- <path>`.
  - `listBranches`: `for-each-ref --sort=-committerdate --format=FOR_EACH_REF_FORMAT refs/heads refs/remotes`; `symbolic-ref --short -q HEAD`; `symbolic-ref --short -q refs/remotes/origin/HEAD`.
  - `fetch`: `fetch --prune`, `timeoutMs: 60000`.
  - `main.ts` reads config path from `LBR_CONFIG` env, default `~/.local-branch-review/config.json`.
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `feat(host): protocol methods and stdio entry point`.

---

### Task 5: Extension scaffold, service worker, host client, storage

**Files:**
- Create: `extension/manifest.json`, `extension/extension-id.txt`, `extension/vite.config.ts`, `extension/review.html`, `extension/options.html`, `extension/src/sw.ts`, `extension/src/lib/hostClient.ts`, `extension/src/lib/storage.ts`, `extension/src/review/main.tsx` (renders `<App/>` placeholder), `extension/src/options/main.tsx`
- Test: `extension/test/hostClient.test.ts`, `extension/test/storage.test.ts`
- Modify: root `package.json` (add devDeps `vite@5`, `@vitejs/plugin-react`, `react@18`, `react-dom@18`, `@types/react`, `@types/react-dom`, `@types/chrome`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`; deps `ignore`, `highlight.js`); add `vitest` config so `extension/test/**` runs in `jsdom`.

**Interfaces:**
- Consumes: `shared/types.ts`.
- Produces:
  - `class HostClient { constructor(connect?: () => chrome.runtime.Port); call<T>(method: MethodName, params?: object): Promise<T>; onStatus(cb: (s: 'connected' | 'notInstalled' | 'disconnected') => void): () => void }` — lazily connects to `com.localbranchreview.host`; on `onDisconnect` with `chrome.runtime.lastError` whose message includes `not found` → status `notInstalled`, rejects all pending calls with `HostError`-shaped `{code:'GIT_FAILED'}`; reconnects on next `call`. Rejects `{code, message}` from error responses as `class RpcError extends Error { code: ErrorCode }`.
  - `export const hostClient = new HostClient()` singleton.
  - `storage.ts`: `get<K extends keyof StorageShape>(k: K): Promise<StorageShape[K]>`, `set(k, v)`, `onChange(k, cb)`, where
    ```ts
    interface StorageShape {
      repoCache: { repos: Repo[]; scannedAt: number } | null;
      hiddenRepos: string[];
      repoState: Record<string, { base?: string; compare?: string; recentBranches: string[]; lastOpened: number }>;
      rulesGlobal: string[] | null;          // null = never set → seed defaults
      rulesRepo: Record<string, string[]>;
      viewed: Record<string, string>;        // key from viewedKey() (Task 8) → blob SHA
      prefs: { diffMode: 'split' | 'unified' };
    }
    ```
    with defaults `null, [], {}, null, {}, {}, {diffMode:'unified'}`.

- [ ] **Step 1: Generate the stable key once:** `openssl genrsa 2048 > extension/extension-key.pem`; put the base64 DER public key into `manifest.json` `"key"`; compute the ID (sha256 of DER public key, first 32 hex chars mapped `0-f`→`a-p`) and write it to `extension/extension-id.txt`. Manifest: `manifest_version 3`, `name "Local Branch Review"`, `action {}` (no popup), `background.service_worker "sw.js"` (`type: module`), `permissions ["nativeMessaging","storage"]`, `options_page "options.html"`.
- [ ] **Step 2: Write `vite.config.ts`**: inputs `review.html`, `options.html`, `src/sw.ts` → `sw.js` (fixed name, no hash); copy `manifest.json` to `extension/dist`.
- [ ] **Step 3: Write failing tests** `hostClient.test.ts` with a fake Port (EventEmitter-style `postMessage`, `onMessage`, `onDisconnect`):
  - Two concurrent `call`s get responses out of order → each resolves with its own result.
  - Error response → rejects `RpcError` with that `code`.
  - Disconnect with `lastError.message = 'Specified native messaging host not found.'` → `onStatus` receives `notInstalled`; pending call rejects.
  - After disconnect, a new `call` invokes `connect` again.
- [ ] **Step 4: Write failing tests** `storage.test.ts` with an in-memory `chrome.storage.local` stub: unset keys return the defaults above; `set` then `get` round-trips; `onChange` fires for its key only.
- [ ] **Step 5: Run** `npx vitest run extension/test` → FAIL.
- [ ] **Step 6: Implement** `hostClient.ts`, `storage.ts`, `sw.ts` (`chrome.action.onClicked` → query tabs for `review.html`; focus if found, else `chrome.tabs.create`).
- [ ] **Step 7: Run** tests → PASS; `npm run build:ext` → `extension/dist/manifest.json`, `review.html`, `sw.js` exist.
- [ ] **Step 8: Commit** `feat(ext): MV3 scaffold, host client, storage`.

---

### Task 6: Installer

**Files:**
- Create: `install/install.sh`, `install/launcher.sh.tmpl`
- Test: `install/test-install.sh`

**Interfaces:**
- Consumes: `host/dist` (Task 4), `extension/extension-id.txt` (Task 5).
- Produces: `install.sh [--prefix DIR] [--manifest-dir DIR]` (defaults `~/.local-branch-review`, Chrome's NativeMessagingHosts dir). Writes `<prefix>/host/` (copy of `host/dist`), `<prefix>/launcher.sh` (executable; `exec "<abs node>" "<prefix>/host/host/src/main.js"`), `<prefix>/config.json` (created only if missing; `gitPath` = absolute git from `zsh -lc 'command -v git'`, `roots: []`; if present, only `gitPath` is updated), manifest `com.localbranchreview.host.json` = `{name, description, path: "<prefix>/launcher.sh", type: "stdio", allowed_origins: ["chrome-extension://<id>/"]}`.

- [ ] **Step 1: Write failing test** `install/test-install.sh`: runs `install.sh --prefix $TMP/p --manifest-dir $TMP/m`; asserts manifest JSON `path` equals `$TMP/p/launcher.sh`, `allowed_origins[0]` contains the ID from `extension-id.txt`, launcher is executable, `config.json.gitPath` is absolute; then pipes a framed `hostInfo` request into `launcher.sh` (via a tiny `node -e` framer) and gets a framed response with `gitVersion`. Running install twice keeps an existing `roots` value.
- [ ] **Step 2: Run** `bash install/test-install.sh` → FAIL.
- [ ] **Step 3: Implement `install.sh`**: `set -euo pipefail`; check `node` and `git` exist (resolved via `zsh -lc`), print clear error otherwise; warn if `git --version` < 2.36; run `npm run build:host` if `host/dist` missing; print next steps ("Load `extension/dist` unpacked in chrome://extensions, then click the toolbar icon").
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: macOS installer for native host`.

---

### Task 7: Skip rules engine

**Files:**
- Create: `extension/src/lib/rules.ts`
- Test: `extension/test/rules.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_GLOBAL_RULES: string[]` (exact list in Global Constraints).
  - `effectiveRules(globalRules: string[] | null, repoRules: string[] | undefined): { pattern: string; level: 'global' | 'repo' }[]` (null global → defaults).
  - `matchSkip(file: Pick<FileChange,'path'|'oldPath'>, rules: ReturnType<typeof effectiveRules>): { pattern: string; level: 'global'|'repo' } | null` — first matching rule, tested against `path` then `oldPath`.
  - `countMatches(pattern: string, files: FileChange[]): number`.
  - `isValidPattern(p: string): boolean` (non-empty after trim, no leading `!` — negation unsupported in v1).

- [ ] **Step 1: Write failing tests**:
  - `package-lock.json` matches `package-lock.json` and `web/package-lock.json`.
  - `dist/` matches `dist/a.js` and `pkg/dist/a.js`; does not match `distance.js`.
  - `**/*.min.js` matches `a/b/c.min.js`; `migrations/**` matches `migrations/0001.py` but not `app/migrations.py`.
  - Rename `old: gen/x.ts → new: src/x.ts` with rule `gen/**` → matched via `oldPath`.
  - Repo rule + global rule both present → result reports the first match, level correct.
  - `effectiveRules(null, undefined)` patterns equal `DEFAULT_GLOBAL_RULES`; `effectiveRules([], undefined)` is empty (user deleted all).
  - `countMatches('*.map', files)` correct; **Review Focus 1:** path `dir with space/ünï "q".txt` matched by `dir with space/**`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with the `ignore` package (one `ignore()` instance per pattern so the matching pattern can be reported; cache instances by pattern).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(ext): skip rules engine`.

---

### Task 8: Viewed logic

**Files:**
- Create: `extension/src/lib/viewed.ts`
- Test: `extension/test/viewed.test.ts`

**Interfaces:**
- Consumes: `StorageShape['viewed']` (Task 5).
- Produces:
  - `viewedKey(repoId: string, base: string, compare: string, path: string): string` = `JSON.stringify([repoId, base, compare, path])`.
  - `type ViewedState = 'unviewed' | 'viewed' | 'changedSinceViewed'`
  - `viewedStateFor(store: Record<string,string>, key: string, currentBlob: string): ViewedState` — stored blob equal → `viewed`; stored but different → `changedSinceViewed`; absent → `unviewed`.
  - `markViewed(store, key, blob): Record<string,string>` / `unmarkViewed(store, key)` — pure, return new objects.
  - `progress(files: FileChange[], isSkipped: (f) => boolean, stateOf: (f) => ViewedState): { viewed: number; total: number }` — skipped files excluded from both.
  - `pruneViewed(store, repoId: string, existingBranches: Set<string>): Record<string,string>` — drops entries for that repo whose base or compare is not in the set.

- [ ] **Step 1: Write failing tests**: mark → `viewed`; new commit changes blob → `changedSinceViewed`; unmark → `unviewed`; progress `7/12` case with 2 skipped of 14 files; prune removes only entries for deleted branches of that repo.
  - **Review Focus 4:** a file marked viewed then deleted (`newBlob` all zeros) → `changedSinceViewed`, and marking it viewed again stores the zero blob and reads back `viewed`; a re-added file with a new blob → `changedSinceViewed`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(ext): viewed state logic`.

---

### Task 9: Review page shell — header, pickers, defaults, URL state, setup screens

**Files:**
- Create: `extension/src/lib/defaults.ts`, `extension/src/lib/urlState.ts`, `extension/src/review/App.tsx`, `extension/src/review/Header.tsx`, `extension/src/review/Picker.tsx`, `extension/src/review/useReviewData.ts`, `extension/src/review/styles.css`
- Test: `extension/test/defaults.test.ts`, `extension/test/urlState.test.ts`, `extension/test/App.test.tsx`

**Interfaces:**
- Consumes: `hostClient`, `storage` (Task 5), `pruneViewed` (Task 8).
- Produces:
  - `pickDefaults(list: BranchList, saved?: { base?: string; compare?: string }): { base: string | null; compare: string | null }` — saved values win if still present in `list`; compare = `list.current`; base = `list.originHead` → `origin/main` → `origin/master` → `develop` → `main` → `master` (first present, ≠ compare).
  - `interface UrlState { repo?: string; base?: string; compare?: string; tab: 'commits' | 'files'; commits?: string[] /* selected SHAs */ }`; `encodeUrlState(s): string` (query string, `URLSearchParams`), `decodeUrlState(q: string): UrlState`.
  - `useReviewData(state: UrlState): { repos, branches, summary, loading, error: RpcError | null, refresh(), fetchRemote() }` — the one hook later tabs read from.
  - `App` renders, in priority order: host `notInstalled` → setup screen with the command `./install/install.sh`; no roots → inline "Add your projects folder" input (calls `addRoot`, then `discoverRepos`); otherwise Header + tabs (`Commits (n)`, `Files changed (n)`, `viewed/total` placeholder until Task 10).
  - `Picker<T>` props: `{ items: T[]; value: string | null; getKey(t): string; getLabel(t): string; getHint?(t): string; recentKeys?: string[]; onChange(key: string): void; placeholder: string }` — filter box, keyboard up/down/enter, recent items first.

- [ ] **Step 1: Write failing tests** `defaults.test.ts`: originHead present; saved compare deleted → falls back to current; **Review Focus 2:** no remote branches, local `develop` and `main` → base `develop`; compare == only candidate → base `null`; detached HEAD (`current: null`) → compare `'HEAD'` (header labels it "detached HEAD").
- [ ] **Step 2: Write failing tests** `urlState.test.ts`: **Review Focus 3:** `{repo:'/Users/x/p/.git', base:'origin/feature/a', compare:'feature/TXT-1', tab:'files', commits:['abc','def']}` round-trips exactly.
- [ ] **Step 3: Write failing tests** `App.test.tsx` with a mocked `hostClient` and storage stub:
  - Host `notInstalled` → shows text containing `install.sh`.
  - `getRoots` → `[]` → shows "Add your projects folder"; submitting `~/projects` calls `addRoot({path:'~/projects'})`.
  - With repos+branches → header shows repo `displayName`, base `origin/develop`, compare `feature/TXT-1`, and summary `3 commits · 5 files changed · +40 −12`.
  - Switching repo to one with saved `repoState` restores its base/compare; switching back restores the first.
  - `compareSummary` returns 0 commits → "Nothing to review — this branch has no commits that aren't on base."
  - `NO_MERGE_BASE` → "These branches share no history."
  - **Review Focus 5:** `REPO_NOT_FOUND` → "Repo not found" with a Rescan button that calls `discoverRepos`.
  - Fetch button calls `fetch`, then reloads summary; fetch error shows git's message and a hint to run `git fetch` in a terminal.
- [ ] **Step 4: Run** → FAIL.
- [ ] **Step 5: Implement.** Repo list: render from `repoCache` immediately, then call `discoverRepos` in the background and update cache. Branch picker hint = relative last-commit age, plus `· worktree` when `worktreePath` is set. On every selection: update URL (`history.replaceState`) and `repoState[repo]` (`base`, `compare`, push to `recentBranches` (max 8), `lastOpened`). Hide repos in `hiddenRepos`. Repo picker sorted by `lastOpened` desc. After `listBranches` returns for a repo, run `pruneViewed` (Task 8) with that repo's branch names and save the result.
- [ ] **Step 6: Run** → PASS.
- [ ] **Step 7: Commit** `feat(ext): review page header, pickers, defaults, setup screens`.

---

### Task 10: Files tab — tree, filter, skip and viewed states

**Files:**
- Create: `extension/src/review/FilesTab.tsx`, `extension/src/review/FileTree.tsx`, `extension/src/review/DiffCard.tsx` (header + checkbox + collapsed states; body is a placeholder `<DiffView/>` slot filled in Task 11)
- Test: `extension/test/FileTree.test.tsx`, `extension/test/FilesTab.test.tsx`

**Interfaces:**
- Consumes: `useReviewData` (Task 9), `matchSkip`/`effectiveRules` (Task 7), `viewedStateFor`/`markViewed`/`progress` (Task 8), `storage`.
- Produces:
  - `buildTree(files: FileChange[]): TreeNode[]` where `TreeNode = { name: string; path: string; children?: TreeNode[]; file?: FileChange }` (single-child dirs compacted like GitHub: `src/api`).
  - `filterFiles(files, query: string): FileChange[]` — case-insensitive substring on `path` and `oldPath`.
  - `FilesTab` props: `{ files: FileChange[]; from: string; to: string; repoId: string; base: string; compare: string; onActiveFileChange?(path: string): void }` — `from`/`to` are the diff endpoints (merge-base/compare SHA for branch view; set by Task 12 for commit views).
  - `DiffCard` props: `{ file: FileChange; from: string; to: string; skippedBy: string | null; viewedState: ViewedState; onToggleViewed(): void; expanded: boolean; onToggleExpanded(): void; registerRef(el: HTMLElement | null): void }`.

- [ ] **Step 1: Write failing tests** `FileTree.test.tsx`: `buildTree` compacts `src/api/users.py`,`src/api/auth.py` under `src/api`; status icons — unreviewed ●, viewed ✓, skipped 🚫 (by `aria-label` `unreviewed`/`viewed`/`skipped`); renamed file shows `old → new`; clicking a file calls `scrollIntoView` on its card.
- [ ] **Step 2: Write failing tests** `FilesTab.test.tsx`: filter `USER` shows only `users.py` in tree and card list; skipped file card is collapsed, greyed (`data-skipped="true"`), shows `Skipped by rule package-lock.json`, expands on click; ticking Viewed collapses the card, writes `viewed` storage with the file's `newBlob`, header progress goes `0/2 → 1/2` (skipped excluded); a stored viewed entry with a different blob shows the `changed since viewed` tag and unticked box; rules change in storage (`onChange`) re-renders skip state live.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** Viewed/progress lives in `FilesTab`; progress is passed up to the header via a callback prop on `App`.
- [ ] **Step 5: Run** → PASS. **Step 6: Commit** `feat(ext): files tab with tree, filter, skip and viewed`.

---

### Task 11: Diff rendering — parse, split/unified, highlighting, lazy load, expand context, large diffs

**Files:**
- Create: `extension/src/lib/diffParse.ts`, `extension/src/review/DiffView.tsx`
- Modify: `extension/src/review/DiffCard.tsx` (mount `DiffView` when card is visible)
- Test: `extension/test/diffParse.test.ts`, `extension/test/DiffView.test.tsx`

**Interfaces:**
- Consumes: `hostClient.call('fileDiff' | 'fileContent' | 'mergeCommitDiff')`, `storage` `prefs.diffMode`.
- Produces:
  - `interface DiffLine { type: 'ctx' | 'add' | 'del'; oldNo: number | null; newNo: number | null; text: string }`
  - `interface Hunk { oldStart: number; oldLines: number; newStart: number; newLines: number; header: string; lines: DiffLine[] }`
  - `parseUnifiedDiff(text: string): { hunks: Hunk[]; binary: boolean }` — handles `\ No newline at end of file`, `Binary files … differ`, pure renames with no hunks.
  - `toSplitRows(hunk: Hunk): { left: DiffLine | null; right: DiffLine | null }[]` — pairs runs of del/add lines side by side.
  - `gapBetween(prev: Hunk | null, next: Hunk | null, totalNewLines: number): { fromNew: number; toNew: number; fromOld: number } | null`.
  - `DiffView` props: `{ repoId: string; file: FileChange; from: string; to: string; mode: 'split' | 'unified'; source?: { kind: 'merge'; commit: string } }`.

- [ ] **Step 1: Write failing tests** `diffParse.test.ts`: a two-hunk diff → line numbers correct on both sides; `\ No newline` line is not a DiffLine; binary marker → `binary:true`; `toSplitRows` on `del,del,add` → rows `[del|add],[del|null]`; `gapBetween` for hunks at new lines 10–15 and 40–45 → `{fromNew:16,toNew:39,fromOld:…}`.
- [ ] **Step 2: Write failing tests** `DiffView.test.tsx` (mock `hostClient`):
  - Renders unified by default; toggling to split writes `prefs.diffMode='split'` and renders two columns.
  - Lines are highlighted for `.py` (element with `hljs-keyword` class exists) and file text containing `<script>alert(1)</script>` renders literally (no `script` element in DOM).
  - Clicking "Expand" between hunks calls `fileContent({rev: to, path})` once and shows the hidden lines with correct numbers.
  - `tooLarge` result → "Large diff — load anyway?"; clicking it calls `fileDiff` with `allowLarge:true` repeatedly until `nextChunk:null` and renders the concatenation.
  - File with > 1,500 changed lines (`additions+deletions`) starts collapsed with "Load diff" and makes no `fileDiff` call until clicked.
  - Binary file → "Binary file changed", no `fileDiff` call.
  - `source.kind==='merge'` → calls `mergeCommitDiff({commit, path})` instead of `fileDiff`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.** `DiffCard` mounts `DiffView` only once its element enters the viewport (`IntersectionObserver`, `rootMargin: '800px'`); keep loaded diffs in a per-tab `Map` cache keyed by `repo|from|to|path`. Highlight each line with `hljs.highlight(text, {language, ignoreIllegals:true})` where language comes from the extension via `hljs.getLanguage`; unknown → plain text. GitHub-like styling: green/red line backgrounds, gutters with both line numbers; light/dark via `prefers-color-scheme`.
- [ ] **Step 5: Run** → PASS. **Step 6: Commit** `feat(ext): diff rendering with split/unified, highlighting, expand context`.

---

### Task 12: Commits tab — list, single commit, ranges bounded by merges, merge view

**Files:**
- Create: `extension/src/lib/commitSelection.ts`, `extension/src/review/CommitsTab.tsx`
- Modify: `extension/src/review/App.tsx` (selection → Files tab endpoints + banner)
- Test: `extension/test/commitSelection.test.ts`, `extension/test/CommitsTab.test.tsx`

**Interfaces:**
- Consumes: `CompareSummary.commits` (newest first), `UrlState.commits`, `FilesTab` (`from`, `to` props), `hostClient` (`commitRangeSummary`, `mergeCommitDiff`).
- Produces:
  - `type Selection = { kind: 'all' } | { kind: 'commit'; sha: string } | { kind: 'range'; shas: string[] } | { kind: 'merge'; sha: string }`
  - `clickCommit(commits: Commit[], current: Selection, sha: string, shift: boolean): { selection: Selection; hint: string | null }` — plain click on a merge → `merge`; plain click otherwise → `commit`; shift-click from an anchor → `range` of the contiguous commits between anchor and target, **stopping before any merge commit** in between (hint: `Ranges stop at merges so develop's changes aren't shown as yours. Use "Show all changes" for the whole branch.`); shift-click on a merge → no range, hint shown.
  - `selectionRange(sel: Selection): { fromCommit: string; toCommit: string } | null` — `commit`: both = `sha`; `range`: oldest → newest; `all`/`merge` → `null` (caller uses the summary / `mergeCommitDiff`). App calls `commitRangeSummary` with it and passes the returned `from`/`to` to `FilesTab`.

- [ ] **Step 1: Write failing tests** `commitSelection.test.ts` with commits `[c5, M4(merge), c3, c2, c1]` (newest first): click `c2` → commit; click `c2` then shift `c3` → range `[c3,c2]`; click `c1` then shift `c5` → range stops at `c3`: `[c3,c2,c1]` with hint; click `M4` → merge; shift-click `M4` from `c3` → selection unchanged + hint.
- [ ] **Step 2: Write failing tests** `CommitsTab.test.tsx`: each row shows subject, author, relative time, short SHA (7 chars; click copies full SHA via `navigator.clipboard.writeText`); body expands on toggle; merge rows have a `merge` tag and `data-merge="true"`; clicking a commit switches to Files tab, URL `commits=` set, banner `Showing changes from 1 commit · Show all changes`; range banner says `from 3 commits`; merge with empty files → `Clean merge — no changes of your own in this commit.`; "Show all changes" resets selection to `all`.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** Viewed checkboxes in commit views read/write the same branch-level keys (§7.5).
- [ ] **Step 5: Run** → PASS. **Step 6: Commit** `feat(ext): commits tab with single, range and merge views`.

---

### Task 13: Keyboard shortcuts

**Files:**
- Create: `extension/src/review/useShortcuts.ts`, `extension/src/review/ShortcutHelp.tsx`
- Modify: `extension/src/review/FilesTab.tsx`
- Test: `extension/test/shortcuts.test.tsx`

**Interfaces:**
- Produces: `useShortcuts(handlers: { next(): void; prev(): void; toggleViewed(): void; focusFilter(): void; showHelp(): void })` — binds `j`, `k`, `v`, `/`, `?`; ignored while focus is in an `input`, `textarea` or `[contenteditable]`, and when any modifier key is held.

- [ ] **Step 1: Write failing tests**: `j` moves the active file to the next (non-filtered) file and scrolls it into view; `k` back; `v` toggles viewed on the active file; `/` focuses the filter box; typing `j` inside the filter box doesn't move; `?` opens the help listing all five shortcuts; `Escape` closes it.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (active file = last navigated, else topmost card in viewport). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(ext): keyboard shortcuts`.

---

### Task 14: Options page — roots, hidden repos, rules editor, "Skip files like this"

**Files:**
- Create: `extension/src/options/Options.tsx`, `extension/src/review/FileMenu.tsx`
- Modify: `extension/src/review/FileTree.tsx` (⋯ menu per file)
- Test: `extension/test/Options.test.tsx`, `extension/test/FileMenu.test.tsx`

**Interfaces:**
- Consumes: `hostClient` (`getRoots`/`addRoot`/`removeRoot`/`discoverRepos`), `storage`, `effectiveRules`/`countMatches`/`isValidPattern`/`DEFAULT_GLOBAL_RULES` (Task 7).
- Produces: Options page sections **Project folders** (list, add by typed path, remove, Rescan), **Repos** (checkbox per repo to hide/show → `hiddenRepos`), **Skip rules** (tabs `Global` + one per repo; add/delete/edit pattern; invalid pattern shows inline error and isn't saved; each rule shows `N files` matched in the comparison currently open in the review tab; "Restore defaults" on Global). Live match counts: Review page writes the current comparison's file list to `chrome.storage.session` key `currentFiles` `{repoId, files}`; Options reads it.
  - `suggestRule(path: string): string` — `a/b/c.min.js` → `**/*.min.js` when the file has a compound extension (`.min.js`, `.d.ts`, `.lock`), else the exact path.

- [ ] **Step 1: Write failing tests** `Options.test.tsx`: shows roots from `getRoots`; adding `~/code` calls `addRoot` then `discoverRepos`; Global tab lists the 11 defaults when `rulesGlobal` is null; deleting one writes `rulesGlobal` with 10; adding `!foo` shows an error and doesn't save; with `currentFiles` containing `package-lock.json` and `a.min.js`, rule `*.min.js` shows `1 file`; repo tab adds `migrations/**` to `rulesRepo[repoId]`; hiding a repo writes `hiddenRepos`.
- [ ] **Step 2: Write failing tests** `FileMenu.test.tsx`: `suggestRule('web/dist/app.min.js') === '**/*.min.js'`, `suggestRule('src/gen/api.py') === 'src/gen/api.py'`; choosing "Skip files like this…" opens an editable prefilled input; confirming appends to `rulesRepo[repoId]` and the file becomes skipped in the open tab.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `feat(ext): options page and quick skip rule`.

---

### Task 15: End-to-end verification in real Chrome

**Files:**
- Create: `README.md` (install, load unpacked, use, uninstall: delete `~/.local-branch-review` and the manifest file)
- Create: `scripts/make-demo-repo.sh` (builds `~/lbr-demo/demo` with develop, a feature branch with a rename, binary, lockfile, unicode path, a merge from develop with a resolved conflict, and a `.claude/worktrees/wt1` worktree)

- [ ] **Step 1:** `npm test` → all suites PASS. `npm run build` → no errors.
- [ ] **Step 2:** `bash install/install.sh`; load `extension/dist` unpacked in `chrome://extensions`; confirm the shown ID equals `extension/extension-id.txt`.
- [ ] **Step 3:** `bash scripts/make-demo-repo.sh`; in the Review page add root `~/lbr-demo`. Verify, using the built-in browser or by hand, each of: repo appears once (worktree folded); defaults pick the feature branch and `develop`; summary counts match `git diff --shortstat develop...feature`; `package-lock.json` greyed + collapsed; unicode path renders and filters; rename shows `old → new`; split/unified toggle persists across reload; Viewed tick survives reload, then `git commit` a change to that file and reload → tick cleared with "changed since viewed"; clicking the merge commit shows only `conflict.txt`; shift-click across the merge stops with the hint; `j/k/v` work; switching to a second repo and back restores branches; Fetch on a repo with no remote shows git's error text.
- [ ] **Step 4:** Point it at a real repo (`~/projects/textalize/gist_be`) read-only and confirm the branch view matches the "Files changed" count GitHub would show for that branch vs `origin/develop` (compare with `git diff --stat origin/develop...HEAD`).
- [ ] **Step 5: Commit** `docs: README and demo repo script`.
