# Worktrees follow-ups — design (short)

Date: 2026-12-05 · Status: approved · Builds on `2026-12-04-worktrees-design.md`

## Intent

Three small additions the user asked for after trying the Worktrees feature locally: open a worktree's review in a
new tab, a one-click way to get the remove command, and autocomplete when adding a project folder.

## Decided with the user

- **BranchLens stays read-only** (user chose option c). No remove/prune buttons that run git. Copyable commands only.
- The three items below, as proposed.

## Approaches

Each item had one sensible way:
- New tab: reuse the existing URL encoder (`extension/src/lib/urlState.ts`); no host change.
- Remove command: a copy button, consistent with the existing prune copy; running it was ruled out by the user.
- Autocomplete: a host call is the only option — Chrome's folder picker (`showDirectoryPicker`) never exposes an
  absolute path to an extension.

## Design

### 1. Open review in a new tab
- Each worktree row (with an openable target) gets an "Open review in new tab" button beside "Open in editor" and
  "Copy path". It opens the review URL for that repo, the current base, compare = `w.branch ?? w.head`, tab = files.
- Ctrl/⌘-click and middle-click on the row itself do the same.

### 2. Copy the remove command
- Linked (non-main) rows whose folder exists get "Copy `git worktree remove <path>`", the path single-quoted for a
  POSIX shell (embedded `'` → `'\''`). Main-copy rows never get it. Missing rows keep the existing prune copy.
- BranchLens never runs either command.

### 3. Folder autocomplete (Settings → Project folders, and the first-run screen)
- Host method `listDirs({ prefix: string }) → { dirs: string[] }` (absolute paths, sorted, at most 50).
  - Expands a leading `~`. Splits at the last `/`: parent = before, partial = after. Lists entries of
    realpath(parent) that are directories (lstat; a symlink counts only if its realpath is a directory inside home),
    whose name starts with `partial` (case-insensitive on macOS).
  - Only inside the user's home: if realpath(parent) is not home or under it → `{ dirs: [] }`.
  - Dot-folders hidden unless `partial` starts with `.`.
  - Never lists files, never reads file contents. Errors (missing folder, EACCES) → `{ dirs: [] }`.
- `HostInfo.supportsListDirs?: true`; without it the input stays a plain text field.
- Input becomes an accessible combobox: suggestions appear ~150 ms after typing stops; ↑/↓ move, Tab or → accepts and
  keeps typing (appends `/`), Enter adds the folder (or the highlighted suggestion), Escape closes the list. Paths are
  displayed with home shortened to `~` (the host returns home in the response so the extension can shorten it:
  `{ dirs, home }`).

## Non-goals
- Any git command that changes the repo; suggestions outside home; files in the dropdown.

## Left to the builder
- Exact combobox styling (follow `Picker.tsx` patterns); test layout.

## Change after testing (2026-12-06)

- The user removed item 2: there is no "Copy remove command" button. Rows whose folder is missing still offer the
  `git worktree prune` copy.
- "Open review in new tab" uses a dedicated browser-tab icon (`newTab`) instead of `plus`.
