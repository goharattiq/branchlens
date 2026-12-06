# Worktrees Overview and Uncommitted Changes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-repo Worktrees overview, and an opt-in switch that adds a worktree's uncommitted changes to the review — read-only, with no repo-configured tools ever run.

**Architecture:** Host gains one method (`listWorktrees`) and an optional `worktreePath` parameter on `compareSummary`, `fileDiff` and `fileContent`; a new `host/src/worktree.ts` owns worktree validation and the "no repo tools" git arguments. The extension adds a Worktrees panel off the header, a banner that turns uncommitted changes on per repo + compare branch, and a per-card "Show only uncommitted" switch. `to: 'WORKTREE'` is the sentinel for "files on disk".

**Tech Stack:** TypeScript 5, Node 18 host over Chrome native messaging, React 18 extension (Primer CSS), vitest + Testing Library, Playwright e2e (`scripts/e2e.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-04-worktrees-design.md`

## Global Constraints

- Read-only: no git call may write the index, refs or objects (no `add`, `update-index`, `hash-object -w`, `stash`). `GIT_OPTIONAL_LOCKS=0` stays in `runGit`'s env.
- Every git call that reads the working tree carries the args from `noRepoToolsArgs()` (Task 2): `-c core.fsmonitor=false` plus each configured filter driver neutralised.
- Every diff call keeps `DIFF_FLAGS` (`host/src/git.ts`).
- Every working-tree `status`/`diff` call passes `--ignore-submodules=all`.
- No call may change any index file: `.git/index` and each linked worktree's index stay byte-identical.
- `listWorktrees` and `worktreePath` are used only when `HostInfo.supportsWorktrees === true`.
- A `worktreePath` from the extension is never used until `resolveWorktree` (Task 2) has matched it against `git worktree list --porcelain` and the compare ref.
- Files read from disk: same limits as today — `TOO_LARGE_BYTES = 900_000`, binary sniff of the first `BINARY_SNIFF_BYTES = 8000` bytes.
- New fields on shared types are optional; requests to an older host must look unchanged unless the feature is on.
- Git baseline 2.36; macOS only.
- Copy: banner "N file(s) in <path> have uncommitted changes." with button "Include them"; card labels "Uncommitted", "Untracked", "Reverted"; card switch "Show only uncommitted"; summary suffix "· N uncommitted".
- Work on a new branch `feat/worktrees` cut from `main`, not on the current feature branch.

## Review Focus

1. **A worktree whose folder was deleted** (`prunable`) — the overview row shows "folder missing" and isn't clickable; `listWorktrees` must not fail the whole call. Test in Task 3.
2. **The worktree changes between loading the list and opening a diff** (file edited or deleted on disk) — the card must show the new content after Refresh, not a cached diff. Test in Task 6 (host cache key) and Task 7 (`diffKey` includes `newBlob`).
3. **A symlink inside the worktree pointing outside it** — `fileContent({rev:'WORKTREE'})` must refuse with `BAD_PARAMS`. Test in Task 6.
4. **The worktree's branch is switched after the page loaded** (`worktreePath` no longer has the compare ref checked out) — host answers `BAD_PARAMS`; the page falls back to committed-only with a message, not a broken page. Tests in Tasks 5 and 7.
5. **Paths with spaces, glob characters and unicode** in uncommitted and untracked files — listed and diffed literally. Test in Tasks 5 and 6 (reuse `SPACE_FILE` from `methods.test.ts`).

---

## File Structure

| File | Responsibility |
|---|---|
| `shared/types.ts` | `Worktree`, `UncommittedKind`, `FileChange.uncommitted?`, `MethodName` += `'listWorktrees'`, `CompareSummary.worktreePath?` |
| `host/src/parse.ts` | `parseWorktreeList(porcelain)` |
| `host/src/git.ts` | `RunGitOptions.okExitCodes?` (for `diff --no-index`, which exits 1 on differences) |
| `host/src/worktree.ts` (new) | `noRepoToolsArgs`, `resolveWorktree`, `countChanges`, `hashOnDisk`, `insideWorktree` |
| `host/src/methods.ts` | `listWorktrees` handler; `worktreePath` on `compareSummary`, `fileDiff`, `fileContent` |
| `host/test/worktree.test.ts` (new) | worktree helpers + the "no tools run" marker test |
| `host/test/methods.test.ts` | handler tests |
| `extension/src/review/WorktreesPanel.tsx` (new) | the overview list |
| `extension/src/review/UncommittedBanner.tsx` (new) | the opt-in banner |
| `extension/src/review/Header.tsx` | Worktrees button + badge; summary suffix |
| `extension/src/review/useReviewData.ts` | load worktrees; pass `worktreePath` to `compareSummary` |
| `extension/src/lib/storage.ts` | `includeUncommitted: Record<string, boolean>` keyed `JSON.stringify([repoId, compare])` |
| `extension/src/review/FilesPane.tsx`, `FilesTab.tsx`, `DiffCard.tsx`, `DiffView.tsx`, `usePreflight.ts` | thread `worktreePath`, labels, the per-card switch |
| `scripts/make-demo-repo.sh`, `scripts/e2e.mjs`, `README.md` | demo data, e2e, docs |

---

## Step 1 — Worktrees overview

### Task 1: Shared types and porcelain parser

**Files:**
- Modify: `shared/types.ts`, `host/src/parse.ts`
- Test: `host/test/parse.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface Worktree {
    path: string; isMain: boolean; branch: string | null; head: string | null;
    locked: boolean; lockReason: string | null; prunable: boolean; missing: boolean;
    ahead: number | null; behind: number | null; changedFiles: number | null; lastCommitTime: number | null;
  }
  export type UncommittedKind = 'modified' | 'reverted' | 'untracked';
  // FileChange gains: uncommitted?: UncommittedKind
  // CompareSummary gains: worktreePath?: string   (set when the summary includes the working tree)
  // MethodName gains: 'listWorktrees'
  // HostInfo gains: supportsWorktrees?: true   (hostInfo handler returns true from Task 3 on)
  export interface WorktreeEntry { path: string; head: string | null; branch: string | null;
    bare: boolean; locked: boolean; lockReason: string | null; prunable: boolean }
  export function parseWorktreeList(text: string): WorktreeEntry[]   // in host/src/parse.ts
  ```

- [ ] **Step 1: Write failing tests** `describe('parseWorktreeList')`:
  - main + linked + detached + locked-with-reason + prunable records (blank-line separated, as `git worktree list --porcelain` prints) → five entries; `branch` is the short name (`refs/heads/feat/x` → `feat/x`); detached → `branch: null`; `locked` without reason → `lockReason: null`; `locked some reason` → `'some reason'`; `prunable gitdir file points to non-existent location` → `prunable: true`.
  - a `bare` main entry → `bare: true, head: null`.
  - trailing newline / empty input → `[]` extra-free.
- [ ] **Step 2:** `npx vitest run host/test/parse.test.ts` → FAIL (`parseWorktreeList` not exported).
- [ ] **Step 3:** Implement `parseWorktreeList` and the type changes.
- [ ] **Step 4:** `npx vitest run host/test/parse.test.ts && npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(host): parse git worktree list porcelain`.

### Task 2: Worktree safety helpers (`host/src/worktree.ts`)

**Files:**
- Create: `host/src/worktree.ts`, `host/test/worktree.test.ts`
- Modify: `host/src/git.ts` (`okExitCodes?: number[]` on `RunGitOptions`; codes listed resolve instead of rejecting)
- Test: `host/test/git.test.ts` (one case for `okExitCodes`)

**Interfaces:**
- Consumes: `parseWorktreeList`, `runGit`, `HostError`.
- Produces:
  ```ts
  /** `-c core.fsmonitor=false` + for each `filter.<name>.*` key in `git config --get-regexp '^filter\.'`
   *  (run with okExitCodes [1]: no match exits 1; <name> = key minus the `filter.` prefix and the last `.segment`,
   *  since names may contain dots):
   *  `-c filter.<name>.clean= -c filter.<name>.smudge= -c filter.<name>.process= -c filter.<name>.required=false`. */
  export async function noRepoToolsArgs(gitPath: string, cwd: string): Promise<string[]>
  /** Real path of the worktree, if `worktreePath` (by realpath) is in `git worktree list` for the repo at `repoPath`
   *  and its HEAD equals `compareSha`; else throws HostError('BAD_PARAMS'). */
  export async function resolveWorktree(gitPath: string, repoPath: string, worktreePath: string, compareSha: string): Promise<string>
  /** Number of entries in `git status --porcelain=v1 -z --untracked-files=all`, run with noRepoToolsArgs. */
  export async function countChanges(gitPath: string, worktree: string): Promise<number>
  /** `git hash-object --no-filters -- <paths…>` (batches of 500), one sha per path, in order. Never `-w`.
   *  Paths over TOO_LARGE_BYTES (by stat) are still hashed (git streams them) but callers skip line counting. */
  export async function hashOnDisk(gitPath: string, worktree: string, paths: string[]): Promise<string[]>
  /** True when realpath(join(worktree, rel)) stays inside realpath(worktree). */
  export function insideWorktree(worktree: string, rel: string): boolean
  ```

- [ ] **Step 1: Write failing tests** in `host/test/worktree.test.ts` (use `makeRepo` from `fixture.ts`; add a linked worktree with `git worktree add`):
  - `resolveWorktree` accepts the linked path (also via a symlinked alias of it) when its HEAD = compareSha; rejects with `BAD_PARAMS` a path not in the list (e.g. the repo's parent dir, `/tmp`), and a listed path whose HEAD ≠ compareSha.
  - `countChanges` = 3 after one modified tracked file, one staged new file, one untracked file.
  - `hashOnDisk` equals `git hash-object` of the same bytes and `git cat-file -e <sha>` fails afterwards (nothing written).
  - `insideWorktree`: `'a/b.txt'` → true; `'../x'` → false; a symlink `link → /etc` with rel `'link/hosts'` → false.
  - `noRepoToolsArgs` with no filters configured → exactly `['-c','core.fsmonitor=false']`; with `filter.my.lfs.clean` set → neutralises `my.lfs`.
  - **Index-unchanged test (required by spec):** in the main copy and the linked worktree, `touch` a tracked file without changing it, record the bytes of each index file (`git rev-parse --git-path index`), run `countChanges` and `hashOnDisk` (and, as Tasks 3, 5 and 6 land, `listWorktrees`, `compareSummary`/`fileDiff`/`fileContent` with `worktreePath`), then assert each index is byte-identical. If `git diff` refreshes it, add `-c diff.autoRefreshIndex=false` to the working-tree args (or use `diff-index`) and drop entries whose on-disk hash equals the compare blob.
  - **Marker test (required by spec):** includes a submodule whose own `.git/config` defines a marker filter; configure in the fixture repo `filter.mark.clean = "sh -c 'touch $MARKER; cat'"`, `filter.mark.smudge` likewise, `filter.mark.required = true`, `.gitattributes` `* filter=mark`, and `core.fsmonitor` pointing at a script that touches the marker. Commit, then remove the marker, edit a file, and call `countChanges` and `hashOnDisk` (and, from Task 5/6, `compareSummary`/`fileDiff` with `worktreePath` — add those calls to this test when those tasks land). Assert the marker file does not exist.
- [ ] **Step 2:** `npx vitest run host/test/worktree.test.ts` → FAIL.
- [ ] **Step 3:** Implement. If the marker test shows empty `-c filter.<name>.clean=` still runs a filter on this git, switch to the spec's fallback (cat-file the stored blob to a temp file outside the repo, `git diff --no-index`) and note it in the commit message.
- [ ] **Step 4:** `npx vitest run host/test/worktree.test.ts host/test/git.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(host): worktree validation and no-repo-tools git args`.

### Task 3: `listWorktrees` handler

**Files:**
- Modify: `host/src/methods.ts`
- Test: `host/test/methods.test.ts` (`describe('listWorktrees')`)

**Interfaces:**
- Consumes: `parseWorktreeList`, `countChanges`, `validateRef`.
- Produces: RPC `listWorktrees({ repo: string, base?: string }) → Worktree[]`, main first, then by `lastCommitTime` descending (nulls last).

Per entry: `missing` = folder doesn't exist; `prunable` = git says so or `missing`; `ahead/behind` from `git rev-list --left-right --count <base>...<head>` (null when no `base`, no `head`, or no merge base); `lastCommitTime` from `git log -1 --format=%ct <head>`; `changedFiles` from `countChanges` (null when missing). Run entries with a concurrency cap of 4; an entry whose git calls fail gets nulls, never fails the call. Bare entries are skipped.

- [ ] **Step 1: Write failing tests:** repo with main + one linked worktree on `feature` (2 commits ahead of `develop`, 1 modified file) + one worktree whose folder is then `rm -rf`'d:
  - returns 3 entries, main first with `isMain: true`;
  - feature row: `branch: 'feature'`, `ahead: 2`, `behind: 0`, `changedFiles: 1`;
  - deleted row: `missing: true, prunable: true, changedFiles: null`, and the call still resolves (Review Focus 1);
  - without `base`: `ahead`/`behind` null;
  - bad `base` → `BAD_REF`.
  - add a `listWorktrees` call to the index-unchanged test in `host/test/worktree.test.ts`.
- [ ] **Step 2:** run `npx vitest run host/test/methods.test.ts -t listWorktrees` → FAIL.
- [ ] **Step 3:** Implement the handler.
- [ ] **Step 4:** same command → PASS; `npm run typecheck` → PASS.
- [ ] Also: `hostInfo` returns `supportsWorktrees: true`; extend the existing `hostInfo` test to assert it.
- [ ] **Step 5:** Commit `feat(host): listWorktrees method`.

### Task 4: Worktrees panel in the review header

**Files:**
- Create: `extension/src/review/WorktreesPanel.tsx`, `extension/test/WorktreesPanel.test.tsx`
- Modify: `extension/src/review/Header.tsx` (button "Worktrees" beside the repo picker, badge = linked worktree count from `currentRepo.worktrees.length`, hidden when 0), `extension/src/review/ReviewShell.tsx`, `extension/src/review/useReviewData.ts`, `extension/src/review/styles.css`

**Interfaces:**
- Consumes: RPC `listWorktrees`; `editorUrl`/`checkoutFor` from `lib/editor.ts`.
- Produces:
  ```ts
  export interface WorktreesPanelProps {
    worktrees: Worktree[] | null; error: string | null; base?: string;
    onOpen(w: Worktree): void;   // sets compare to w.branch ?? w.head and switches to the Files tab
    onClose(): void;
  }
  // useReviewData gains: worktrees: Worktree[] | null; worktreesError
  // Loaded together with listBranches (page load, repo change, Refresh, Fetch) with { repo, base },
  // and only when helperInfo reports supportsWorktrees. Opening the panel does not refetch.
  ```
  Container: a popover anchored to the button, styled like the existing notes panel. Rows as in the spec sketch: branch (or "(detached)"), folder (home shortened to `~`), `↑a ↓b`, `✎ n` or "clean", relative age (`lib/time.ts`), warnings "locked", "prunable", "folder missing". Row actions: open (whole row), "Open in editor", "Copy path". Missing/prunable rows: not clickable, with a copy button for `git worktree prune`.

- [ ] **Step 1: Write failing tests** (Testing Library, mock `hostClient` as other tests do):
  - renders one row per worktree with branch, `↑2 ↓0`, `✎ 1`, and "clean" for 0;
  - clicking the feature row calls `onOpen` with that worktree;
  - a `missing` row shows "folder missing", has no clickable open action, and offers "Copy `git worktree prune`";
  - detached row shows "(detached)" and `onOpen` gets `head`;
  - Header shows the Worktrees button with badge "1" when `currentRepo.worktrees` has one entry, and no button when empty.
  - no button, and no `listWorktrees` call, when `hostInfo` lacks `supportsWorktrees` (older helper).
- [ ] **Step 2:** `npx vitest run extension/test/WorktreesPanel.test.tsx extension/test/Header.test.tsx` → FAIL.
- [ ] **Step 3:** Implement panel, button and data hook wiring.
- [ ] **Step 4:** same command → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(review): worktrees overview panel`.

---

## Step 2 — Include uncommitted changes

### Task 5: `compareSummary` with `worktreePath`

**Files:**
- Modify: `host/src/methods.ts`
- Test: `host/test/methods.test.ts` (`describe('compareSummary: worktree')`), `host/test/worktree.test.ts` (marker test call)

**Interfaces:**
- Consumes: `resolveWorktree`, `noRepoToolsArgs`, `hashOnDisk`, `parseRawNumstat`.
- Produces: `compareSummary({ repo, base, compare, worktreePath? })`. Without `worktreePath`: unchanged. With it: `commits` unchanged; `worktreePath` echoed (resolved real path); `files` built as:

  ```
  combined    = diff --raw --numstat -M -z <mergeBase>   (cwd = worktree, + noRepoToolsArgs, DIFF_FLAGS)
  uncommitted = diff --raw --numstat -M -z <compareSha>  (same)
  untracked   = ls-files --others --exclude-standard -z  (same cwd)
  files = combined entries, each with uncommitted='modified' if its path is in `uncommitted`
        + `uncommitted` entries absent from `combined`, as uncommitted='reverted'
          (their FileChange fields come from the `uncommitted` diff)
        + untracked paths as status 'A', oldBlob all-zero, uncommitted='untracked',
          additions = line count, or null when binary by sniff or larger than TOO_LARGE_BYTES (stat first;
          never read a too-large file whole), deletions 0
  newBlob of every on-disk file (uncommitted or untracked, not deleted) = hashOnDisk(...)
  ```

- [ ] **Step 1: Write failing tests** with a linked worktree on `feature`, then on disk: edit a committed-on-branch file (→ `modified`); edit a file the branch didn't touch (→ `modified`, present in both diffs); revert a file the branch changed back to its merge-base content (→ `reverted`, still listed); add an untracked file named `SPACE_FILE` (→ `untracked`, status `A`, literal path — Review Focus 5); a committed file left alone has no `uncommitted` field. Also: `newBlob` of the edited file equals `git hash-object` of its bytes; calling with a `worktreePath` whose HEAD is `develop` → `BAD_PARAMS` (Review Focus 4); calling with `/tmp` → `BAD_PARAMS`; a 1 MB untracked file → `additions: null` (file not read whole). Add the call to the marker and index-unchanged tests.
- [ ] **Step 2:** `npx vitest run host/test/methods.test.ts -t "compareSummary: worktree"` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run Step 2's command and `npx vitest run host/test/worktree.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(host): include a worktree's uncommitted changes in compareSummary`.

### Task 6: `fileDiff` and `fileContent` against the working tree

**Files:**
- Modify: `host/src/methods.ts`
- Test: `host/test/methods.test.ts` (`describe('fileDiff: worktree')`, `describe('fileContent: worktree')`), `host/test/worktree.test.ts`

**Interfaces:**
- Consumes: `resolveWorktree`, `noRepoToolsArgs`, `insideWorktree`, `runGit({ okExitCodes: [1] })`.
- Produces:
  - `fileDiff({ repo, from, to: 'WORKTREE', worktreePath, compare, path, oldPath?, untracked?, … })` — `compare` is required with `WORKTREE` (to validate the worktree). Tracked: `git diff -M --unified=3 <fromSha> -- paths` in the worktree. `untracked: true`: only after `insideWorktree` passes **and** the path is listed by `git ls-files --others --exclude-standard -z` (else `BAD_PARAMS`), run `git diff --no-index -- /dev/null <path>` with `okExitCodes: [1]`. Tracked paths also must pass `insideWorktree`. Large-diff cache key adds `[size, mtimeMs]` of each on-disk path (`statSync`, missing → `null`).
  - `fileContent({ repo, rev: 'WORKTREE', worktreePath, compare, path })` — rejects with `BAD_PARAMS` unless `insideWorktree`; then reads the file with `fs`, same `tooLarge`/`binary` rules.
  - `to`/`rev` `'WORKTREE'` without `worktreePath` → `BAD_PARAMS`.

- [ ] **Step 1: Write failing tests:**
  - modified tracked file: diff from merge base shows both committed and uncommitted lines; diff from `compareSha` shows only the uncommitted lines;
  - untracked `SPACE_FILE`: diff is a whole-file add with header `b/<path>`;
  - edit the file again on disk, call again with `allowLarge` on a >900 KB file → the second answer reflects the edit (Review Focus 2);
  - `fileContent` WORKTREE returns on-disk text; a symlink `out → <tmpdir>/secret.txt` inside the worktree → `BAD_PARAMS` (Review Focus 3); `'../x'` → `BAD_PARAMS`;
  - `to: 'WORKTREE'` without `worktreePath` → `BAD_PARAMS`.
  - `fileDiff` with `untracked: true` and path `'../x'`, a symlink-out path, or a tracked (not untracked) path → `BAD_PARAMS`.
  - Add both calls to the marker and index-unchanged tests.
- [ ] **Step 2:** `npx vitest run host/test/methods.test.ts -t worktree` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run `npx vitest run host/test` → PASS (whole host suite, nothing regressed).
- [ ] **Step 5:** Commit `feat(host): diff and read files from a worktree`.

### Task 7: Extension — banner, labels and "Show only uncommitted"

**Files:**
- Create: `extension/src/review/UncommittedBanner.tsx`, `extension/test/uncommitted.test.tsx`
- Modify: `extension/src/lib/storage.ts`, `extension/src/review/useReviewData.ts`, `ReviewShell.tsx`, `FilesPane.tsx`, `FilesTab.tsx`, `DiffCard.tsx`, `DiffView.tsx`, `usePreflight.ts`, `Header.tsx` (`formatSummary` suffix), `FileTree.tsx` (label), `styles.css`

**Interfaces:**
- Consumes: Tasks 3, 5, 6 RPC shapes.
- Produces:
  - `StorageShape.includeUncommitted: Record<string, boolean>`, key `JSON.stringify([repoId, compare])`, default `{}`.
  - `useReviewData` resolves the compare branch's working copy: `branches.branches.find(b => b.name === compare)?.worktreePath`, else `currentRepo.path` when `compare === branches.current` or `compare === 'HEAD'`, else (detached linked worktrees) the `worktrees` entry whose `head` equals the compare sha. It exposes `worktreeChanges: { path: string; count: number } | null` (from `listWorktrees`) and, when `includeUncommitted` is on, calls `compareSummary` with `worktreePath`. On `BAD_PARAMS` from that call it retries without `worktreePath` and shows "That worktree no longer has <compare> checked out." (Review Focus 4).
  - `DiffViewProps`/`DiffCardProps` gain `worktree?: { path: string; compare: string }`. When `file.uncommitted` is set and `worktree` is given: `to = 'WORKTREE'`; `from = uncommittedOnly ? summary.compareSha : summary.mergeBase`; params add `worktreePath`, `compare`, and `untracked: true` for `'untracked'`. `fileContent` uses `rev: 'WORKTREE'` likewise. `diffKey` appends `file.newBlob` and `uncommittedOnly`; the `contentCache` key (`loadContent`) appends `newBlob` for `rev: 'WORKTREE'`. A `BAD_PARAMS` from a WORKTREE `fileDiff`/`fileContent` shows "This worktree changed — Refresh" on the card, wired to the existing refresh.
  - `DiffCard` local state `uncommittedOnly`, default `file.uncommitted === 'reverted'`; the switch renders only when `file.uncommitted` is `'modified'` or `'reverted'`. Header label per kind.
  - While `includeUncommitted` is on, `useReviewData` re-runs `compareSummary` on `window` `focus` (spec: refresh on open, Refresh/Fetch, and window focus; no file watching). Test: dispatching `focus` triggers a second `compareSummary` call only when the switch is on.
  - `formatSummary(s)` appends ` · N uncommitted` when any file has `uncommitted`.
  - Viewed ticks unchanged in mechanism (keyed by `newBlob`). Notes enabled as for committed files. Commits/Analytics tabs and the GitHub link ignore `uncommitted` files (filter them out where those read `summary.files`).

- [ ] **Step 1: Write failing tests** in `extension/test/uncommitted.test.tsx`:
  - banner shows "3 files in ~/wt/x have uncommitted changes." with "Include them" when `worktreeChanges.count = 3` and the switch is off; clicking writes `includeUncommitted[["repo","feature"]] = true` and the next `compareSummary` call carries `worktreePath`;
  - a `modified` card shows "Uncommitted" and the switch; toggling it changes the `fileDiff` call's `from` from `mergeBase` to `compareSha`; `to` is `'WORKTREE'` in both;
  - a `reverted` card shows "Reverted" with the switch already on;
  - an `untracked` card sends `untracked: true` and has no switch;
  - same file, new `newBlob` after refresh → a new `fileDiff` call (no stale cache; Review Focus 2);
  - `compareSummary` rejecting `BAD_PARAMS` with `worktreePath` → page shows committed-only files and the message (Review Focus 4);
  - `formatSummary` with 2 uncommitted files ends with `· 2 uncommitted`;
  - with the switch off, no request carries `worktreePath` (older-host safety);
  - no banner when `hostInfo` lacks `supportsWorktrees`;
  - a card whose WORKTREE `fileDiff` rejects `BAD_PARAMS` shows "This worktree changed — Refresh";
  - expanding context after an on-disk edit (new `newBlob`) issues a new `fileContent` call.
- [ ] **Step 2:** `npx vitest run extension/test/uncommitted.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test && npm run typecheck` → PASS (full suite).
- [ ] **Step 5:** Commit `feat(review): include a worktree's uncommitted changes`.

### Task 8: Demo repo, e2e, screenshots, README

**Files:**
- Modify: `scripts/make-demo-repo.sh` (the existing linked worktree gets one uncommitted edit to a branch-changed file and one untracked file), `scripts/e2e.mjs`, `README.md` (Highlights row "🌳 **Worktrees**", update the "Repo" row and the read-only paragraph to mention uncommitted changes are read from disk, never written)

- [ ] **Step 1:** Add an e2e scenario: open the Worktrees panel → the linked worktree row shows `✎ 2` → click it → banner → "Include them" → an "Uncommitted" and an "Untracked" card appear → toggle "Show only uncommitted" on the first and see the diff shrink.
- [ ] **Step 2:** `npm run build && npm run test:e2e` → the new scenario FAILS before the demo-repo change, PASSES after.
- [ ] **Step 3:** `npm run screenshots`, add `docs/screenshots/worktrees-dark.png` to the README table.
- [ ] **Step 4:** `npm test && npm run typecheck && npm run test:e2e` → all PASS.
- [ ] **Step 5:** Commit `docs: worktrees overview and uncommitted changes`.
