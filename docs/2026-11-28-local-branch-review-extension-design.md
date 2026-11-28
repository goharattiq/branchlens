# Local Branch Review — Chrome Extension Design

Date: 2026-11-28
Status: Draft, awaiting approval

## 1. Intent

A Chrome extension for **self-reviewing committed work on a local branch before opening a GitHub PR**. The user wants to go through their own branch the way a reviewer would on GitHub's PR page — commits, file-by-file diff, "Viewed" checkboxes — and fix anything they spot locally, before anyone else sees it.

Everything happens locally: nothing needs to be pushed for the review to work.

## 2. Goals

1. **Fast, smooth repo switching** across many local repos (e.g. `~/projects/textalize/gist_be`, `gist_fe`, `gist_app`, `gist_ml`). The user called this out as the core experience.
2. **Easy branch switching**: pick a base and a compare branch, both searchable.
3. **Commits view**: list the commits on the branch; click one to see only its changes; shift-click to select a range.
4. **GitHub-style diff**: split/unified toggle, syntax highlighting, expandable context.
5. **File search**: filter the changed-file tree by any part of the path.
6. **"Viewed" checkbox** per file, like GitHub: collapses the file, persists, resets when the file changes again.
7. **Skip rules**: global and per-repo patterns; skipped files stay listed but greyed out and collapsed.

## 3. Non-goals (v1)

- **Uncommitted / untracked changes.** User explicitly wants committed work only. The tool never reads the working tree.
- **Line notes / comments / to-fix list.** User deferred this ("skip notes feature now"). Design should not block adding it later.
- Any write to the repo: no commit, checkout, rebase, push, or editing files. The tool is read-only (one exception: the user-triggered Fetch button, §6.4).
- Opening the PR on GitHub, GitHub API integration, or auth.
- Windows / Linux support. v1 targets **macOS + Google Chrome** (the user's machine). Keep host code portable, but only ship the macOS installer.
- Chrome Web Store publishing. v1 is loaded unpacked.

## 4. Anti-goals (would be a failure even if it "works")

- Diffs that **disagree with what GitHub will show** for the same PR (e.g. showing changes that landed on `develop` after branching, or missing renames).
- Repo/branch switching that feels slow or makes the user re-pick things they picked last time.
- Anything that runs in the background all the time, or that a website could talk to.
- Accidentally modifying the user's repo.

## 5. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | Extension + **native messaging host** (small Node script Chrome launches on demand, runs real `git`) | One-time install step; extra component. Real git = accurate, fast on big repos; nothing running in background; only this extension can talk to it. | **Chosen by user** |
| B | Extension + local HTTP server on `localhost` | Simple, but must be kept running; needs a token so other websites can't read code through it. | Rejected |
| C | Extension only, File System Access API + isomorphic-git reading `.git` | No install, but slow on large repos, re-prompts for folder permission, diffs may not match GitHub. Works against "smooth switching". | Rejected |

## 6. Architecture

```
┌──────────────────────────────┐   chrome.runtime.connectNative   ┌──────────────────────────┐
│ Chrome extension (MV3)        │ ───────── JSON over stdio ─────▶ │ Native host (Node.js)     │
│  • Review page (full tab)     │ ◀──────────────────────────────  │  • allow-listed git cmds  │
│  • Options page (rules/roots) │                                   │  • repo discovery         │
│  • Service worker (opens tab) │                                   └────────────┬─────────────┘
│  • chrome.storage.local       │                                                │ execFile('git', [...])
└──────────────────────────────┘                                                ▼
                                                                         local git repos
```

### 6.1 Extension (Manifest V3)

- **Toolbar click** → opens (or focuses) the Review page in a full tab: `chrome-extension://<id>/review.html`. No popup UI.
- **Review page** — the main app (§7).
- **Options page** — project roots and skip rules (§8, §9).
- **Stable extension ID**: include a `key` in `manifest.json` so the ID is fixed across unpacked reloads; the native host manifest's `allowed_origins` depends on it.
- State in `chrome.storage.local` (§10).

*Builder's call*: UI framework and bundler. Suggested: TypeScript + React + Vite. Diff rendering can use a library (e.g. `diff2html`, `react-diff-view`) or a custom renderer, as long as it meets §7.3.

### 6.2 Native host

- **Node.js**, no npm runtime dependencies (keeps install trivial). Chrome launches it with a minimal `PATH`, so the installer writes a small launcher shell script that calls node by **absolute path** and records git's absolute path too (both resolved at install time from the user's login shell via `command -v`), so the host runs the same git the user runs in their terminal — not whatever `/usr/bin/git` happens to be.
- Protocol: Chrome native messaging (4-byte length prefix + JSON). Each request has `id`, `method`, `params`; each response echoes `id` with `result` or `error`.
- **Message size limit**: host→extension messages are capped at 1 MB by Chrome. So the host never returns "the whole diff" in one message — the file list and per-file diffs are fetched separately (§6.3). If a single file's diff exceeds ~900 KB, return a `tooLarge` marker; UI shows "Large diff — load anyway?" and the host streams it in chunks.
- Use **`connectNative`** (a long-lived port) while the Review tab is open, so there's one host process per open tab rather than one per request.

**Security rules (must hold):**
- Only a fixed allow-list of **read-only** git subcommands, plus `fetch` (§6.4). No arbitrary command passthrough.
- Always `execFile('git', argsArray)` — never a shell string.
- **The host owns the project-roots list**, in its own config file `~/.local-branch-review/config.json`. `repoPath` must resolve (`realpath`) inside one of those roots. The extension reads/changes roots only through host methods (`getRoots`, `addRoot`, `removeRoot`), so the check doesn't just trust whatever the page sends. *(My call.)*
- Refs must be validated with `git check-ref-format`/`git rev-parse --verify` before use; file paths are passed after `--`.
- Set `GIT_TERMINAL_PROMPT=0` (never block on a prompt) and `GIT_OPTIONAL_LOCKS=0` (read commands don't take the index lock; `fetch` still takes ref locks as normal, which is fine).
- **Neutralise user git config that changes diff output**: every diff/show call passes `--no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/`, and log uses an explicit `--format`.
- **Diff content is untrusted text**: the UI renders file contents, paths and commit messages as text only (no `innerHTML`/`dangerouslySetInnerHTML` of repo content outside the highlighter's escaped output), under MV3's default strict CSP.

### 6.3 Host methods (and the git behind them)

| Method | Purpose | Git |
|---|---|---|
| `discoverRepos()` | Find repos under the host's project roots | Walk dirs, depth ≤ 4, skip `node_modules`, `.venv`, `venv`, `dist`, `build`, `.cache`. A dir with a `.git` **directory** is a repo; don't descend into it. Ignore `.git` *files* found by the walk (those are submodules or worktrees). Worktrees are then found per repo with `git worktree list --porcelain` (see "One repo = one git directory" below). |
| `listBranches(repo)` | Local + remote branches, last-commit time, default branch, which branch each worktree has checked out | `for-each-ref --sort=-committerdate refs/heads refs/remotes`, `symbolic-ref refs/remotes/origin/HEAD`, `worktree list --porcelain` |
| `compareSummary(repo, base, compare)` | Merge-base, commit list, changed-file list with stats and blob IDs | `merge-base`, `log --format=... base..compare`, `diff --raw --numstat -M -z base...compare` (one call gives status, renames, `+/−` counts and old/new blob IDs). **Not** `--name-status --numstat` together — git drops the counts. |
| `fileDiff(repo, from, to, path, oldPath?)` | One file's unified diff | `diff -M --unified=3 from to -- oldPath path` |
| `fileContent(repo, rev, path)` | Full file at a rev (for expanding context) | `show rev:path` |
| `commitRangeSummary(repo, fromCommit, toCommit)` | Changes for one commit or a selected range | `diff --raw --numstat -M -z fromCommit^ toCommit` (root commit: diff against empty tree). Ranges never include a merge commit (§7.2). |
| `mergeCommitDiff(repo, commit)` | What the user changed while merging | `show --remerge-diff --format= --raw --numstat -M -z <commit>` for the file list, `show --remerge-diff --format= <commit> -- path` per file |
| `fetch(repo)` | User-triggered fetch (§6.4) | `fetch --prune`, 60 s timeout |

**One repo = one git directory.** Linked worktrees share refs and objects with their main repo, and this tool never reads the working tree, so a worktree adds nothing a branch picker can't show. Worktrees are folded into their parent repo: one entry in the picker, keyed by the repo's common git dir (`git rev-parse --git-common-dir`), so rules, viewed marks and last-used branches are shared. The branch picker tags branches that are checked out in a worktree (e.g. `TXT-123 · worktree`). *(My call.)*

The Viewed reset (§7.5) uses the new-side blob ID from `--raw`; no separate `ls-tree` call is needed.

**GitHub-matching diff (anti-goal #1):** the branch diff is always the **three-dot** diff (`base...compare`, i.e. from the merge-base), the commit list is `base..compare`, and rename detection (`-M`) is on. Binary files are listed with "Binary file changed" and no diff body.

### 6.4 Fetch

The base branch is usually a remote ref (`origin/develop`) so the comparison matches what GitHub has. Remote refs can be stale, so the header has a **Fetch** button that runs `git fetch --prune` for the current repo and then refreshes. It never runs automatically. *(My call — fetch updates remote refs only; it never touches the user's branches or files.)*

Auth: Chrome-launched processes on macOS inherit the GUI session's `SSH_AUTH_SOCK` and the osxkeychain credential helper, so the usual SSH-agent and HTTPS-keychain setups work. If fetch fails anyway (passphrase prompt, timeout, auth error), the UI shows git's error text and suggests running `git fetch` in a terminal; the review keeps working with the refs it has.

### 6.5 Installer

`./install.sh` (macOS):
1. Checks `git` and `node` exist; resolves node's absolute path.
2. Writes the launcher script and copies the host to `~/.local-branch-review/`.
3. Writes the native host manifest to `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.localbranchreview.host.json` with `allowed_origins: ["chrome-extension://<fixed-id>/"]`.

The Review page detects "host not installed" via `port.onDisconnect` with `chrome.runtime.lastError` set (connectNative doesn't throw) and shows a clear one-screen setup message with the exact command to run.

## 7. Review page

```
┌────────────────────────────────────────────────────────────────────┐
│ Repo: [gist_be ▾]  Base: [origin/develop ▾] ← Compare: [TXT-123 ▾]  [⟳ Fetch] │
│ [ Commits (4) ]  [ Files changed (12) ]        7/12 viewed  ▓▓▓▓░░  │
├──────────────────┬─────────────────────────────────────────────────┤
│ 🔍 Filter files   │ ▾ src/api/users.py            +40 −12  ☐ Viewed │
│ ▾ src/           │   @@ -10,6 +10,9 @@                              │
│   ▾ api/         │   10  def get_user(id):                          │
│     users.py  ●  │ + 11      if not id:                             │
│     auth.py   ✓  │ + 12          raise ValueError                   │
│ package-lock 🚫  │ ▸ src/api/auth.py  (viewed, collapsed)  ☑ Viewed │
└──────────────────┴─────────────────────────────────────────────────┘
```

### 7.1 Header: repo and branch switching

- **Repo picker**: searchable dropdown of discovered repos, shown as path relative to its root (e.g. `textalize/gist_be`). Worktrees are folded into their repo (§6.3). Most recently used repos first.
- **Base / Compare pickers**: searchable; local and remote branches; recently used at top; each shows last-commit age.
- **Remembers place per repo**: last base + compare per repo are restored on switch.
- **Smart defaults** (first time in a repo): compare = the branch checked out in the main working copy (`symbolic-ref --short HEAD`); base = `origin/HEAD` target (e.g. `origin/develop`), falling back to `origin/main`, `origin/master`, then local `main`/`master`/`develop`.
- **Summary line**: `N commits · M files changed · +A −D`.
- **URL reflects state** (`review.html?repo=…&base=…&compare=…`) so reload/back keeps your place.
- Repo list is cached; re-discovery runs in the background on page open and via a "Rescan" action — switching must never wait on a filesystem walk.

**Edge states:** compare == base, or no commits ahead → "Nothing to review — this branch has no commits that aren't on base." Detached HEAD → compare defaults to `HEAD` with a label. Unrelated histories (no merge-base) → clear error.

### 7.2 Commits tab

- List of `base..compare` commits (`--topo-order`), newest first: message (first line, expandable to full), author, relative time, short hash (click to copy).
- **Click a commit** → switches to Files tab showing only that commit's changes, with a banner "Showing changes from 1 commit · [Show all changes]".
- **Shift-click** selects a contiguous range → shows the combined diff of that range.
- Selection is part of the URL state.

**Merge commits (the user merges `develop` into feature branches):**
- The **full-branch view is unaffected**: the three-dot diff starts from the latest merge-base, so `develop`'s changes brought in by a merge never show up — same as GitHub.
- In the list, merge commits are shown in a lighter style with a `merge` tag (e.g. "Merge develop into TXT-123").
- **Clicking a merge commit** shows only what *you* changed while merging — conflict resolutions and any edits made during the merge — via `git show --remerge-diff <merge>` (needs git ≥ 2.36; user has 2.50). If that's empty: "Clean merge — no changes of your own in this commit." It never diffs against the first parent, which would show `develop`'s changes as yours.
- **Ranges can't span a merge commit.** Merge commits act as boundaries: shift-clicking across one selects up to the merge, and a hint explains why ("Ranges stop at merges so develop's changes aren't shown as yours. Use 'Show all changes' for the whole branch."). *(My call: an exact range diff across merges would need git to re-run merges, which is slow and fragile; the full-branch view already covers "everything I did".)*
- The installer checks git ≥ 2.36 and warns if older (merge commits then fall back to `--cc`, the combined diff).

### 7.3 Files tab

- **File tree** (left): directories collapsible; status icon per file — unreviewed ●, viewed ✓, skipped 🚫; added/modified/deleted/renamed indicated. Clicking a file scrolls to it.
- **Filter box**: case-insensitive substring match on full path; filters tree and diff list together.
- **Diff list** (right): one card per file, header shows path (renames as `old → new`), `+A −D`, and the Viewed checkbox.
- **Split / unified toggle**, remembered globally.
- **Syntax highlighting** by file extension.
- **Expand context**: "expand up/down" controls between hunks, using `fileContent` to fill in hidden lines, like GitHub.
- **Lazy loading**: per-file diffs are fetched as cards scroll into view (keeps big branches fast and respects the 1 MB message limit). Large generated diffs (> ~1,500 lines) start collapsed with "Load diff".

### 7.4 Keyboard shortcuts

`j`/`k` next/previous file · `v` toggle Viewed on current file · `/` focus file filter · `?` show shortcut help.

### 7.5 Viewed

- Ticking **Viewed** collapses the file and marks ✓ in the tree; progress counter `viewed / reviewable` in the header (skipped files excluded from the count).
- Stored per `(repo, base, compare, path)` together with the file's **blob SHA at the compare tip**.
- On load, if the current blob SHA differs from the stored one (a new commit touched the file), the Viewed mark is cleared, and the file shows a small "changed since viewed" tag. *(Matches GitHub.)*
- Viewed state applies to the full-branch view. In single-commit / range view, the checkbox reflects and edits the same per-file state. *(My call, for simplicity.)*

## 8. Project roots (Options page)

- User adds one or more **parent folders** (e.g. `~/projects`). All git repos inside are discovered automatically; new repos appear on next scan.
- First-run: if no roots configured, Review page shows an inline "Add your projects folder" step (text input with path; `~` expanded by host). *(Folder picking is a typed path because extensions can't open a native folder picker that returns a real path.)*
- Option to hide individual repos from the list.

## 9. Skip rules

- **Two levels**: Global rules (all repos) and Repo rules (one repo). A file is skipped if **any** rule from either level matches.
- **Pattern syntax**: `.gitignore`-style globs — `package-lock.json` matches at any depth, `dist/` matches a directory, `**/*.min.js`, `migrations/**`. Matching runs in the extension (e.g. via `picomatch`/`ignore` library) against the file's new path (and old path for renames).
- **Seeded global defaults** (deletable): `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Pipfile.lock`, `Cargo.lock`, `dist/`, `build/`, `*.map`, `*.min.js`, `*.min.css`.
- **Skipped files**: stay in the tree greyed out with 🚫; their diff card is collapsed with a "Skipped by rule `<pattern>`" note and can be expanded on demand; excluded from Viewed progress.
- **Rule editor** (Options page): tabs "Global" + one per repo. Each rule shows how many files it matches **in the currently open comparison**, so typos are obvious. Rule changes apply live to an open Review tab.
- Quick action: right-click / "⋯" on a file in the tree → "Skip files like this…" pre-fills a repo rule.

## 10. Persisted state (`chrome.storage.local`)

| Key | Contents |
|---|---|
| *(roots live in the host's config file, §6.2)* | |
| `repoCache` | discovered repos (keyed by common git dir) + last scan time |
| `hiddenRepos` | repo paths hidden from picker |
| `repoState[repo]` | last base, last compare, recent branches, last opened |
| `rules.global` / `rules.repo[repo]` | pattern lists |
| `viewed[repo][base][compare][path]` | blob SHA when marked viewed |
| `prefs` | split/unified, other UI prefs |

Stale `viewed` entries for branches that no longer exist are pruned on repo load.

## 11. Constraints

- macOS, Google Chrome, Manifest V3, unpacked extension.
- Requires `git` (≥ 2.36 for merge-commit view; user has Apple Git 2.50.1) and `node` on the user's machine.
- Chrome native messaging: 1 MB host→extension message cap; host launched with minimal environment.
- Read-only toward repos, except user-triggered `git fetch`.

## 12. Left to the builder

- UI framework, bundler, diff-rendering and highlighting libraries.
- Visual styling (should feel familiar to GitHub users; light/dark following system).
- Exact chunking scheme for very large diffs.
- Test strategy (suggest: unit tests for host command builders and rule matching; a fixture git repo built by a script for integration tests of host methods).
- Exact names/IDs (host name, storage key spelling).

## 13. Future (not v1)

- Line notes / to-fix list (user deferred).
- Uncommitted changes view.
- "Open in editor" link per file/line.
- Windows/Linux installers.
