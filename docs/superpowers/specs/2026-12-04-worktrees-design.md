# Worktrees overview and uncommitted changes — design

Date: 2026-12-04 · Status: draft for approval

## Intent

People use linked worktrees for work in flight: a second task in parallel, or an AI agent working in its own
worktree. Today BranchLens folds worktrees into their repo and only tags a branch "worktree" in the branch picker,
and the review page shows committed work only. So there is no way to see what is going on across worktrees, and the
part of a worktree's work that matters most (not yet committed) is invisible.

This feature gives each repo a **Worktrees** overview, and lets a review include the **uncommitted changes** of the
worktree that has the compare branch checked out — so a user can self-review (and run Pre-flight on) work before
committing it.

## Goals

1. See every working copy of a repo (main + linked worktrees) at a glance: branch, folder, ahead/behind the base,
   number of uncommitted files, last commit age, and problem states (locked, prunable, folder missing, detached).
2. One click from a worktree row to the existing review page for that branch.
3. An opt-in switch on the review page to add the worktree's uncommitted changes (staged, unstaged and untracked)
   to the Files changed diff, clearly marked as uncommitted. Viewed ticks and Pre-flight work on them.

## Non-goals

- Creating, removing, pruning, locking or switching worktrees. The overview may show the `git worktree …`
  command to copy, never run it.
- Committing, staging, stashing or discarding anything.
- Uncommitted changes in the Commits tab or in per-commit / commit-range views (they have no commit).
- Showing worktrees of repos outside the configured project folders.
- Live file watching. Data refreshes on open, on the existing refresh/Fetch actions, and on window focus.

## Anti-goals (failure even if it "works")

- **Writing to the repo.** Any git command that writes the index or refs (`git add -N`, `git status` refreshing the
  index, `hash-object -w`, `update-index`) breaks BranchLens's read-only promise. All new git calls run with the
  existing `GIT_OPTIONAL_LOCKS=0` env and never take write flags.
- **Running repo-configured tools.** No filter drivers or `core.fsmonitor` hooks may run when reading the
  working tree (see "Repo-configured tools stay off").
- **Rewriting the index.** Even a stat-info refresh of `.git/index` (or a worktree's index) counts as a write.
  A required test asserts the index file is byte-identical after every new call.
- **Recursing into submodules.** Working-tree calls pass `--ignore-submodules=all`, since a submodule's own config
  could define filters BranchLens never neutralised.
- **Reading arbitrary paths.** The host must only read working-copy files of a worktree that `git worktree list`
  reports for a repo inside the configured roots. A path from the extension is never trusted as-is.
- Uncommitted changes appearing without the user turning them on, or being mistaken for committed work.

## Constraints

- Host is Node.js over Chrome native messaging; extension is React 18 + TypeScript, Primer styling, macOS only.
- Git 2.36+ is the documented baseline; nothing here needs newer.
- Branch diff semantics stay three-dot (`base...compare`) for committed work.
- Large-diff handling (`TOO_LARGE_BYTES`, chunking) and binary detection must apply to working-tree files too.
- Older extension caches lack fields; new fields on shared types are optional.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Overview only, committed work only | Small and safe, but doesn't show what's in flight in worktrees — the main reason to look. |
| **B (chosen)** | **Overview, then an opt-in "include uncommitted changes" switch** | Moderate. Step 1 ships value alone; step 2 answers "what's in there right now?" while staying read-only. |
| C | Make the worktree (not the branch) the review target | Most powerful, but changes the core model and breaks reviewing branches with no worktree. |

The user picked B, built in two steps.

## Design

### Step 1 — Worktrees overview

**Host: new method `listWorktrees({ repo, base? })`** returning `Worktree[]`:

```ts
interface Worktree {
  path: string;               // as git reports it
  isMain: boolean;
  branch: string | null;      // short name; null = detached
  head: string | null;        // sha; null for a bare/missing entry
  locked: boolean; lockReason: string | null;
  prunable: boolean;          // git says so, or the folder is missing
  missing: boolean;           // folder does not exist on disk
  ahead: number | null; behind: number | null;  // vs `base`, null when no base or no merge base
  changedFiles: number | null; // tracked changes + untracked files; null when missing
  lastCommitTime: number | null;
}
```

- Built from `git worktree list --porcelain` (fields: `worktree`, `HEAD`, `branch`, `detached`, `locked`,
  `prunable`), parsed in `host/src/parse.ts` beside the existing parsers.
- `ahead/behind`: `git rev-list --left-right --count base...head`.
- `changedFiles`: in the worktree folder, `git status --porcelain=v1 -z --untracked-files=all` with
  `GIT_OPTIONAL_LOCKS=0` (already set in `host/src/git.ts`), counting entries. This call follows the same
  "repo-configured tools stay off" rules as step 2 (see below).
- Per-worktree work runs in parallel with a small concurrency cap; one failing worktree yields nulls for that row,
  not an error for the whole call.
- `discoverRepos` stays as is (worktrees remain folded into the repo in the repo picker).

**Extension: Worktrees view**

- A **Worktrees** button beside the repo picker in the review header, with a count badge when the repo has linked
  worktrees. It opens a panel/list for the selected repo (exact container — popover vs. full view — is the
  builder's call, matching existing Primer patterns such as the notes panel).
- One row per working copy, main first, then by last commit time:

```
 ● main            ~/projects/branchlens          clean        2h ago
 ● feat/tooltips   ~/wt/branchlens-tooltips       ↑4 ↓1  ✎ 3   12m ago
 ○ (detached)      ~/wt/branchlens-old            prunable · folder missing
```

- Ahead/behind uses the base currently chosen on the review page.
- Row actions: click → set compare to that branch and open Files changed; "Open in editor" (reuses
  `lib/editor.ts`); copy path. Detached rows open the review with compare = that `HEAD` sha. Missing/prunable rows
  are not clickable and offer a copyable `git worktree prune` hint.

### Step 2 — Include uncommitted changes

**When it's offered:** the compare branch is checked out in a working copy (linked worktree or the main one —
`listBranches` already knows `worktreePath`; the main copy is `current`) and that copy has changes. A banner above
the file list: *"3 files in ~/wt/… have uncommitted changes. [Include them]"*. The choice is remembered per
repo + compare branch in extension storage.

**Which worktree.** Every step-2 call carries `worktreePath` (from `listBranches`' `worktreePath`, the main
copy's path, or the overview row). The host accepts it only if it is in `git worktree list --porcelain` for that
repo (compared by real path) **and** that worktree's `HEAD` is the compare ref (same branch, or same sha when
detached); otherwise `BAD_PARAMS`. This covers branch and detached worktrees alike and never trusts a raw path.

**Repo-configured tools stay off (user decision).** Reading the working tree must never start a repo-configured
command: no clean/smudge/process filter drivers (Git LFS, git-crypt, …) and no `core.fsmonitor` hook.
- Every working-tree git call passes `-c core.fsmonitor=false` (plus the existing `DIFF_FLAGS`).
- On-disk blob ids use `git hash-object --no-filters <file>`.
- `git diff`/`git status` against the working tree apply clean filters named in `.gitattributes`, and the repo's
  attributes can't be overridden read-only. The host therefore neutralises every filter driver defined in config
  (`git config --get-regexp '^filter\.'`) with `-c filter.<name>.clean= -c filter.<name>.process=
  -c filter.<name>.required=false`. If that proves unreliable, the builder falls back to `git cat-file blob` of the
  stored side into a temp file outside the repo and `git diff --no-index` against the on-disk file (a `hash-object`
  blob without `-w` isn't in the object store, so `git diff <sha> <blob>` is not an option).
- **Required test:** a fixture repo whose filter driver and fsmonitor hook write a marker file; after every step-2
  call the marker must not exist.

Consequence accepted: LFS / git-crypt / eol-converted files show raw on-disk bytes vs. the stored blob, and their
Viewed ticks don't carry over after committing.

**Host: extend existing methods with optional `worktreePath`** (rather than new methods), so the extension's data
flow stays the same:

- `compareSummary({ …, worktreePath })`: commits list unchanged. Files = union of
  - `git diff --raw --numstat -M -z <mergeBase>` run in the worktree (merge base vs. disk: the combined change), and
  - `git diff --raw --numstat -M -z <compareSha>` run in the worktree (compare commit vs. disk: the uncommitted
    part), plus untracked files from `git ls-files --others --exclude-standard -z` (status `A` in both).
  Each `FileChange` gets optional `uncommitted?: 'modified' | 'reverted' | 'untracked'`:
  `modified` = differs in both diffs; `untracked` = untracked file; `reverted` = in the uncommitted diff but **not**
  in the combined one (an uncommitted edit undoes the branch's committed change). Reverted files stay in the list.
  `newBlob` for on-disk content = `git hash-object --no-filters <file>` (no `-w`).
- `fileDiff({ …, to: 'WORKTREE', worktreePath, uncommittedOnly? })`: `from` is the merge base normally, or
  `compareSha` when `uncommittedOnly` is true. Runs `git diff <from> -- paths` in the worktree; untracked files use
  `git diff --no-index /dev/null <path>`. Same chunking / too-large rules; cache key includes the file's on-disk
  mtime+size so refreshes aren't served stale.
- `fileContent({ rev: 'WORKTREE', worktreePath, path })`: reads the file from the worktree after checking the
  resolved real path stays inside it (no `..`, no symlink escape). `fileDiff` applies the same check, and for untracked
  files also requires the path to be listed by `git ls-files --others --exclude-standard`. Same size and binary rules.

**Extension:**

- Files changed shows the combined list. Uncommitted files carry a label in the tree and the diff card header
  ("Uncommitted", "Untracked", or "Reverted"). Summary line gains "· 3 uncommitted".
- Each card with uncommitted changes has a **"Show only uncommitted"** switch (user decision): off = merge base →
  disk; on = compare commit → disk. Reverted files open with it on, since their combined diff is empty.
- Viewed ticks key on the on-disk `newBlob`, so any further edit un-ticks the file.
- Pre-flight runs over the combined diff.
- Notes work on uncommitted files as on committed ones: they anchor by path + line + side + quote
  (`lib/notes.ts`), with the same line-drift behaviour.
- Analytics tab, Commits tab and GitHub link / PR handoff ignore uncommitted changes.

### Compatibility and loading

- `HostInfo` gains `supportsWorktrees?: true`. When a helper lacks it, the Worktrees button and the banner are
  hidden (the extension and the native helper update separately).
- The extension loads `listWorktrees` with the branch list (page load, Refresh, Fetch), so the button badge and the
  banner's count are available without opening the panel.
- Untracked files over `TOO_LARGE_BYTES` or binary are listed without hashing their whole content line by line:
  `additions: null`, and the card shows the existing too-large / binary state.
- If a card's `fileDiff` gets `BAD_PARAMS` because the worktree moved on (e.g. the user committed), the card shows
  "This worktree changed — Refresh" instead of an error.

## Decided with the user

- Approach B, delivered as step 1 (overview) then step 2 (uncommitted switch).
- Read-only: no worktree management actions; show copyable commands instead.
- Uncommitted changes are opt-in and visibly marked.
- Files with both committed and uncommitted changes: combined diff plus a per-file "Show only uncommitted"
  switch; files whose uncommitted edits undo committed work stay listed as "Reverted".
- Repo-configured tools (filter drivers such as LFS/git-crypt, `core.fsmonitor`) never run; LFS files show
  pointers and their Viewed ticks don't carry over after commit.

## My calls (check these)

- Worktree identified by `worktreePath`, validated against `git worktree list` and the compare ref; supports
  detached worktrees.
- Notes stay on for uncommitted files (the draft's premise that notes use blobs was wrong).

## Left to the builder

- Exact UI container for the overview and the banner wording, following Primer patterns already in the app.
- Concurrency cap and timeouts for per-worktree status calls.
- Test layout: host parser/handler tests in `host/test`, UI tests in `extension/test`, and extending
  `scripts/make-demo-repo.sh` so its linked worktree has an uncommitted edit and an untracked file for e2e and
  screenshots.
- README updates (Highlights table, "Repo" row) once each step ships.

## As built (2026-12-05)

Where the implementation departs from the text above, the code is right and this list wins:

- **Untracked diffs never use `git diff --no-index`.** It follows a symlink that points at a folder and read a file
  outside the worktree in review. The host builds the new-file patch itself from bytes read with `O_NOFOLLOW`
  (symlinks: their link text), byte-identical to git's output.
- **Working-tree git calls use `workingTreeArgs()`:** `-c core.fsmonitor=false`, every filter driver in config
  neutralised (including an empty-named one), and `-c diff.autoRefreshIndex=false` — git 2.54 rewrote the index on
  `git diff <sha>` despite `GIT_OPTIONAL_LOCKS=0`. Diffs and status also pass `--ignore-submodules=all`; committed
  submodule pointer changes are merged back in from a tree-to-tree diff.
- **Path checks:** one helper checks the parent folder's realpath and `lstat`s the leaf (symlinks are files, never
  followed); `..`, `.`, empty segments, trailing `/`, absolute paths and any `.git` segment are refused. `fileContent`
  and tracked `fileDiff` also require the path to be listed by `git ls-files --cached --others --exclude-standard`, so
  ignored files are never served.
- **Card requests pin `compare` to the summary's sha**, so a commit made after the page loaded gives "This worktree
  changed — Refresh".
- **Cap:** above 3,000 changed files the host refuses with a clear message and the banner doesn't offer "Include them".
- **UI:** when included, the banner shows "Uncommitted changes included · Hide them"; any failure falls back to
  committed-only with a notice. The Worktrees button is icon + count (the labelled button made the header wrap at
  1280 px). Paths are shown in full (no `~`). Detached worktrees open with compare = their sha.
- **Overview loading:** worktrees load with the branch list (page load, Refresh, Fetch), with or without a base.
