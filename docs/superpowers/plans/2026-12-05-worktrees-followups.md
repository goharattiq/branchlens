# Worktrees Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open a worktree's review in a new tab, copy its `git worktree remove` command, and autocomplete project-folder paths.

**Architecture:** Two extension-only changes in `WorktreesPanel.tsx`, plus one new read-only host method `listDirs` gated by `HostInfo.supportsListDirs`, consumed by a shared combobox input used in Settings and the first-run screen.

**Tech Stack:** TypeScript 5, Node host (native messaging), React 18 extension, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-05-worktrees-followups-design.md` (builds on `2026-12-04-worktrees-design.md`)

## Global Constraints

- BranchLens never runs a git command that changes the repo; remove/prune are copy-only.
- `listDirs` lists directory names only, never files or contents, only at or under the user's home (by realpath), max 50, dot-folders hidden unless the typed partial starts with `.`; any error → `{ dirs: [], home }`.
- `HostInfo.supportsListDirs?: true`; without it the folder input is a plain text field and no `listDirs` call is made.
- Copy: button names "Open review in new tab", "Copy remove command"; copied text `git worktree remove '<path>'` (single-quoted, `'` → `'\''`).
- Branch `feat/worktrees` (current). Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A prefix that symlinks out of home (`~/link-to-root/…`) → no suggestions (Task 2 test).
2. A folder with thousands of entries → still at most 50 results, sorted (Task 2 test).
3. Typing fast → only the latest prefix's answer is shown (stale responses dropped) (Task 3 test).
4. A path containing `'` → the copied remove command is shell-safe (Task 1 test).
5. Enter with a highlighted suggestion adds that suggestion, not the half-typed text (Task 3 test).

---

### Task 1: Worktree row — new tab and remove-command copy

**Files:** Modify `extension/src/review/WorktreesPanel.tsx`, `extension/src/review/Header.tsx` (pass `repoId`), `extension/src/review/styles.css`; Test `extension/test/WorktreesPanel.test.tsx`

**Interfaces:**
- Consumes: `encodeUrlState(s: UrlState): string` (`extension/src/lib/urlState.ts`); the review page URL is the current page's path + `?` + encoded state.
- Produces: `WorktreesPanelProps` gains `repoId: string`; export `removeCommand(path: string): string` from WorktreesPanel.tsx.

- [ ] **Step 1: Failing tests:**
  - `removeCommand('/a/b')` → `"git worktree remove '/a/b'"`; `removeCommand("/a/it's")` → `"git worktree remove '/a/it'\\''s'"`.
  - A linked row with an existing folder shows "Copy remove command" which copies `removeCommand(w.path)`; the main-copy row and a missing row don't show it (missing row still has the prune copy).
  - "Open review in new tab" on a branch row calls `chrome.tabs.create` (or `window.open` — whichever the codebase already uses for opening review tabs; grep first) with a URL whose decoded state has `repo`, the current `base`, `compare: 'feat/x'`, `tab: 'files'`; for a detached row `compare` = its head sha. The panel stays open and `onOpen` is not called.
  - Ctrl-click, ⌘-click and middle-click (auxclick button 1) on the row open the new tab instead of calling `onOpen`.
- [ ] **Step 2:** `npx vitest run extension/test/WorktreesPanel.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(review): open a worktree's review in a new tab; copy its remove command`.

### Task 2: Host `listDirs`

**Files:** Create `host/src/dirs.ts`, `host/test/dirs.test.ts`; Modify `host/src/methods.ts` (handler + `supportsListDirs: true` in hostInfo), `shared/types.ts` (`'listDirs'` in MethodName, `ListDirsResult`, `HostInfo.supportsListDirs?: true`), `host/test/methods.test.ts` (hostInfo assertion)

**Interfaces:**
- Produces:
  ```ts
  export interface ListDirsResult { dirs: string[]; home: string }   // shared/types.ts; dirs are absolute
  export function listDirs(prefix: string, home: string): ListDirsResult  // host/src/dirs.ts (home injectable for tests)
  // RPC listDirs({ prefix: string }) → ListDirsResult, using os.homedir()
  ```
  Algorithm: expand leading `~`/`~/` against `home`; if not absolute → empty. parent = up to and including the last `/`, partial = rest. realpath(parent) must equal realpath(home) or start with realpath(home) + `/`. readdir withFileTypes; keep entries whose name starts with `partial` (case-insensitive), skip names starting with `.` unless `partial` starts with `.`; directories count; a symlink counts only if its realpath is a directory at/under realpath(home). Return `join(parent, name)` (keep the user's typed parent spelling, not the realpath), sorted case-insensitively, first 50. Never throws.

- [ ] **Step 1: Failing tests** (temp dir as `home`): `'~/pro'` lists `~/projects` and `~/prototypes` as absolute paths, not files `~/profile.txt`; `'~/'` hides `.config` but `'~/.c'` shows it; partial match is case-insensitive; a folder with 120 matching subfolders → 50, sorted; `'/etc/'`, `'/'`, and `'~/out/'` where `out` symlinks to a dir outside home → `dirs: []`; a symlink inside home to a dir inside home is listed, to a file is not; missing parent / relative prefix → `dirs: []`; result includes `home`. RPC: `listDirs({ prefix: 123 })` → BAD_PARAMS; hostInfo has `supportsListDirs: true`.
- [ ] **Step 2:** `npx vitest run host/test/dirs.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx vitest run host/test` and `npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(host): listDirs for folder autocomplete`.

### Task 3: Folder path combobox

**Files:** Create `extension/src/ui/FolderPathInput.tsx`, `extension/test/FolderPathInput.test.tsx`; Modify `extension/src/options/RootsSection.tsx` (~line 82 input), `extension/src/review/Screens.tsx` (~line 73 input), `extension/src/lib/helperInfo.ts` (`supportsListDirs(i)` / `useListDirsSupported()`, absent or null → false), `extension/src/ui` or options CSS

**Interfaces:**
- Consumes: RPC `listDirs({ prefix }) → { dirs, home }` (Task 2).
- Produces:
  ```ts
  export interface FolderPathInputProps {
    value: string; onChange(v: string): void; onSubmit(v: string): void;
    ariaLabel: string; placeholder?: string; disabled?: boolean;
  }
  ```
  ARIA combobox (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`; listbox of options), following `Picker.tsx` styling. Debounce 150 ms; ignore responses whose prefix ≠ the current value. Display options with `home` shortened to `~`. ↑/↓ move; Tab or → (at end of input) accepts the highlighted option as `~/…/` with a trailing `/` and triggers the next lookup; Enter submits the highlighted option if any else the typed value; Escape closes. Without `supportsListDirs`, render a plain input with the same props (no calls).

- [ ] **Step 1: Failing tests** (fake timers, mocked hostClient + hostInfo): typing `~/pro` calls `listDirs` once after 150 ms with `{ prefix: '~/pro' }` and lists `~/projects`; ↓ then Tab sets value `~/projects/`; ↓ then Enter calls `onSubmit('~/projects')`; Enter with no highlight submits the typed value; a slow response for `~/p` arriving after the response for `~/pro` is ignored; Escape closes the list; with `supportsListDirs` absent, no `listDirs` call and a plain textbox; RootsSection and the first-run screen render the combobox and still add the folder via `addRoot`.
- [ ] **Step 2:** `npx vitest run extension/test/FolderPathInput.test.tsx extension/test/Options.test.tsx extension/test/App.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS; full `npm test`, `npm run typecheck`, `npm run build` → PASS.
- [ ] **Step 5:** Commit `feat(options): autocomplete project folder paths`.
