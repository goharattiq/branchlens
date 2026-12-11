<!-- ░▒▓█ BRANCHLENS — review your local git branch before you open the PR █▓▒░ -->

# BranchLens: local git branch diff and pull request review for Chrome

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:2DA44E,50:1F883D,100:8250DF&height=220&section=header&text=BranchLens&fontSize=60&fontColor=ffffff&fontAlignY=36&desc=Review%20your%20local%20branch%20before%20you%20open%20the%20PR&descAlignY=58&descSize=18&animation=fadeIn" width="100%" alt="BranchLens: review your local git branch diff before you open the pull request" />

<a href="https://git.io/typing-svg">
  <img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=20&duration=3000&pause=800&color=1F883D&center=true&vCenter=true&width=720&lines=%F0%9F%94%8D+A+GitHub-style+PR+page+for+your+local+branch;%F0%9F%8C%BF+Commits%2C+diffs+and+Viewed+ticks%2C+no+push+needed;%F0%9F%94%92+Read-only%3A+nothing+is+written+to+your+repo" alt="Typing tagline" />
</a>

<br/>

<!-- ── CORE STACK ─────────────────────────────────────────── -->
<p>
<a href="https://chromewebstore.google.com/detail/branchlens/enobchglodcjghanmmhdlgdapefdgklb"><img src="https://img.shields.io/chrome-web-store/v/enobchglodcjghanmmhdlgdapefdgklb?style=for-the-badge&logo=googlechrome&logoColor=white&label=Chrome%20Web%20Store" alt="Install BranchLens from the Chrome Web Store" /></a>
<img src="https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome extension, Manifest V3" />
<img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5" />
<img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React 18" />
<img src="https://img.shields.io/badge/Node.js-18%2B-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 18+" />
<img src="https://img.shields.io/badge/git-2.36%2B-F05032?style=for-the-badge&logo=git&logoColor=white" alt="git 2.36+" />
</p>
<p>
<img src="https://img.shields.io/badge/macOS-only-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS only" />
<img src="https://img.shields.io/badge/diffs-three--dot%2C_like_GitHub-8250DF?style=flat-square" alt="Three-dot diffs, like GitHub" />
<img src="https://img.shields.io/badge/your_repo-read--only-555555?style=flat-square" alt="Read-only: your repo is never written" />
<img src="https://img.shields.io/badge/no_server-native_messaging-2EA44F?style=flat-square" alt="No server: native messaging" />
<img src="https://img.shields.io/badge/tests-vitest_%2B_e2e-0CA30C?style=flat-square" alt="Tests: vitest and e2e" />
</p>

</div>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/rainbow.png" width="100%" alt="divider" />

## 📡 What is BranchLens?

> **BranchLens** is a Chrome extension for **self-reviewing committed work on a local git branch** before you open a
> GitHub PR. Go through your branch the way a reviewer would on GitHub's PR page: commits, file-by-file diffs,
> "Viewed" checkboxes, split or unified view.

**[Install BranchLens from the Chrome Web Store](https://chromewebstore.google.com/detail/branchlens/enobchglodcjghanmmhdlgdapefdgklb)**, then set up the free macOS helper (see [Install](#-install)).
It's a local git diff viewer and code review tool: compare two branches, step through each commit, and catch
`console.log`, `.only` tests, conflict markers and leaked secrets with pre-push checks, all without pushing.

Nothing needs to be pushed, and nothing is ever written to your repository. The one exception is the **Fetch**
button, which runs `git fetch --prune` when you press it. If you opt in to a worktree's uncommitted changes, they are
read from disk, never written, and no tool your repo configures (hooks, filters, fsmonitor) is run.

It works through a small native messaging host (Node.js) that runs your real `git`, so the diffs match what GitHub
will show: the branch diff is always three-dot (`base...compare`) with rename detection on.

## 🖼️ Screenshots

The UI follows GitHub's Primer design language and your system theme, with a System / Light / Dark switch in the header.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/files-dark.png" alt="Files changed tab in the dark theme: file tree, unified diffs and Viewed checkboxes" /><br/><sub><b>Files changed</b> · dark</sub></td>
<td width="50%"><img src="docs/screenshots/files-light.png" alt="Files changed tab in the light theme" /><br/><sub><b>Files changed</b> · light</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/split-dark.png" alt="Split diff view" /><br/><sub><b>Split view</b></sub></td>
<td><img src="docs/screenshots/commits-dark.png" alt="Commits tab listing the branch's commits" /><br/><sub><b>Commits</b></sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/preflight-dark.png" alt="Pre-flight view: only the leftovers a reviewer would flag, grouped by file with a summary" /><br/><sub><b>Pre-flight</b></sub></td>
<td><img src="docs/screenshots/notes-dark.png" alt="A private line note and the notes panel with Copy as Markdown" /><br/><sub><b>Private notes</b></sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/options-dark.png" alt="Settings page with side navigation, helper status, project folders and repos" /><br/><sub><b>Settings</b></sub></td>
<td><img src="docs/screenshots/settings-preflight-dark.png" alt="Pre-flight checks in Settings: switch built-in checks on or off and add your own patterns" /><br/><sub><b>Pre-flight checks</b></sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/picker-dark.png" alt="Searchable branch picker" /><br/><sub><b>Branch picker</b></sub></td>
<td><img src="docs/screenshots/worktrees-dark.png" alt="Worktrees overview: each working copy with its branch, path, ahead and behind counts, changed files and age" /><br/><sub><b>Worktrees</b></sub></td>
</tr>
</table>

<sub>Regenerate with <code>npm run screenshots</code> (drives the built extension against a demo repo).</sub>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## ✨ Features

| | |
|---|---|
| 🗂️ **Every repo, one picker** | Finds every git repo under your project folders (up to 4 levels deep). Linked worktrees fold into their repo, and recently used repos come first. |
| 🌿 **Base / Compare pickers** | Searchable, with local and remote branches. Sensible defaults on first use, and your last choice is restored per repo. |
| 🧾 **Commits tab** | Click a commit to see only its changes, or shift-click for a range. Merge commits show only what *you* changed while merging. |
| 📄 **Files changed tab** | File tree, path filter, Unified / Split views, word-level highlighting, syntax highlighting, expandable context and lazy-loaded diffs. |
| 🗃️ **Group the file list** | Nested folder tree, one heading per folder, by status (added / modified / renamed / deleted), or a flat list — sorted by path, by size of change, or by status. Folders carry their file count and `+/−` totals, and grey out once everything in them is reviewed. |
| 🛡️ **Pre-flight view** | Checks every line your branch adds for what a reviewer would flag — `console.log`, `debugger`, `.only` / `.skip` tests, conflict markers, likely secrets, TODOs — and lists only those, worst first, with a summary you can filter. Add your own patterns in Settings. |
| 🧹 **Hide whitespace & wrap** | `git diff -w` at the flick of a toggle, soft wrap on or off, hide viewed files, collapse or expand everything. All saved. |
| 📝 **Private notes** | Leave yourself a note on any line; copy them all as a Markdown checklist for your PR description. They never leave your browser. |
| 🌳 **Worktrees** | One button lists every working copy of the repo: its branch, path, how far it is ahead of or behind the base, how many files are changed and how old the last commit is. Click a row to review that branch. When a worktree has uncommitted changes, opt in to see them in the Files tab: edits, new files and files you reverted are labelled, and a switch on each card narrows it to just the uncommitted part. Off by default; read from disk, never written. |
| 🖊️ **Open in editor** | Jump from a diff to the file in VS Code or Cursor (from the branch's own worktree when it has one). |
| 🐙 **From GitHub** | On a github.com compare or pull request page, a **Review locally** pill opens the same comparison against your checkout. |
| ✅ **Viewed ticks** | Collapse a file and fill the progress bar. If a later commit changes the file, the tick clears and it shows "changed since viewed". |
| 🚫 **Skip rules** | `.gitignore`-style rules, global and per repo, fold away lockfiles, build output and minified files. |
| 🔄 **Fetch on demand** | `git fetch --prune` only when you press the button. Refresh happens by itself when you come back to the tab. |
| 🔗 **Linkable state** | `review.html?repo=...&base=...&compare=...` records where you are, so a reload keeps your place. |

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🛰️ Architecture

```mermaid
flowchart LR
    subgraph EXT["🧩 Chrome extension (Manifest V3)"]
        SW["⚙️ Service worker<br/>toolbar icon → Review tab"]
        REVIEW["🔍 Review page<br/>commits · files · diffs"]
        OPTS["🛠️ Settings page<br/>folders · rules · hidden repos"]
        STORE[("💾 chrome.storage<br/>viewed · rules · last branches")]
    end

    subgraph HOST["🟩 Native host (~/.branchlens)"]
        MAIN["📨 JSON-RPC over stdio<br/>1 MB message cap"]
        CFG[("📝 config.json<br/>project folders · git path")]
    end

    REPO[("🌿 Your git repos<br/>read-only")]

    SW --> REVIEW
    REVIEW <-->|chrome.runtime · nativeMessaging| MAIN
    OPTS <-->|getRoots · addRoot · removeRoot| MAIN
    REVIEW --> STORE
    OPTS --> STORE
    MAIN --> CFG
    MAIN -->|execFile git · never a shell| REPO
```

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🚀 Install

**Prerequisites** → macOS · Google Chrome · Node.js 18+ · git (2.36+ recommended for the merge-commit view)

**Quick install** (the same command the extension shows on first run): paste into Terminal.

```bash
curl -fsSL https://raw.githubusercontent.com/goharattiq/branchlens/main/install/get.sh | bash
```

[`install/get.sh`](install/get.sh) downloads the prebuilt helper from the latest GitHub release into `~/.branchlens`
and registers it with Chrome: no checkout, no `npm install`, no build. Run the same command again to update the
helper. Set `BRANCHLENS_VERSION=v1.2.0` (for example) to install a specific release.

Or build it yourself, from a checkout:

```bash
# 1 ── Install dependencies
npm install

# 2 ── Build the native host (host/dist) and the extension (extension/dist)
npm run build

# 3 ── Install the host into ~/.branchlens and register it with Chrome
./install/install.sh
```

Then add the extension, either way works:

- 🏪 **From the store:** install [BranchLens from the Chrome Web Store](https://chromewebstore.google.com/detail/branchlens/enobchglodcjghanmmhdlgdapefdgklb) and click its toolbar icon.
- 🧪 **Unpacked, from this checkout:**

1. 🧪 Open `chrome://extensions` and turn on **Developer mode**.
2. 📂 Click **Load unpacked** and choose the `extension/dist` folder of this project.
3. 🪪 Check that the extension ID equals the one in `extension/extension-id.txt` (`dblpaimabafeheimpikflddiefimeoga`).
   The `key` in the manifest pins it, and the host only accepts that ID.
4. 🗂️ Click the toolbar icon. On first run, add your projects folder (for example `~/projects`).

`install.sh` records the absolute paths of `node` and `git` as your login shell resolves them, so Chrome (which starts
the host with a minimal `PATH`) runs the same tools you use in a terminal. It accepts `--prefix DIR` and
`--manifest-dir DIR` to install somewhere else (the tests use these).

<div align="center">

**🔍 Toolbar icon → pick a repo → set Base and Compare → review like it's a PR**

</div>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🔍 The Review Page

The toolbar icon opens the Review tab, or focuses it if it's already open.

<table>
<tr><td valign="top">

**🧭 Header**

| Control | Does |
|---|---|
| **Repo** | Every git repo under your project folders. Linked worktrees are folded into their repo (the **Worktrees** button lists them), and their uncommitted changes are read from disk, never written. |
| **Base** | Defaults to `origin/HEAD`'s target, falling back to `origin/main`, `origin/master`, `main`, `master`, `develop` |
| **Compare** | Defaults to the branch checked out in the main working copy |
| **Fetch** (download icon) | `git fetch --prune` for this repo, then refresh. On failure, git's error is shown and you keep the refs you have. |
| **Refresh** | Re-reads branches and commits locally (no fetch). Also runs when you come back to the tab. |
| **Settings** | Project folders, skip rules and hidden repos |

</td><td valign="top">

**📑 Tabs**

| Tab | Shows |
|---|---|
| **Commits** | Every commit on the branch. Click one for only its changes; shift-click selects a contiguous range. |
| **Files changed** | The file tree with a path filter, and each file's diff in unified or split view, or the Pre-flight checklist |

**⌨️ Keyboard**

| Key | Action |
|---|---|
| `j` / `k` | next / previous file |
| `n` / `p` | next / previous change |
| `v` | toggle Viewed on the current file |
| `e` | expand or collapse the current file |
| `t` | show or hide the file tree |
| `/` | focus the file filter |
| `?` | show the shortcut help |

</td></tr>
</table>

**Merge commits** show only what you changed while merging, such as conflict resolutions
(`git show --remerge-diff`). Ranges stop at merges, so `develop`'s changes are never shown as yours. The full-branch
view is unaffected: like GitHub, the three-dot diff starts from the latest merge base.

**Viewed** collapses a file and counts toward the progress bar. The tick is tied to the file's content, so if a later
commit changes the file, the tick is cleared and the file shows "changed since viewed".

**Files toolbar** (icons, each with a tooltip): file tree · Unified / Split / Pre-flight · hide whitespace · wrap lines ·
collapse or expand all · notes · keyboard shortcuts. The `⋯` on a tree row copies the path, shows the diff, opens the
file in your editor, marks it viewed, or adds a skip rule.

**File list:** above the tree sit the number of files listed, a button that collapses or expands every folder at once,
and a view menu that chooses how the files are grouped (folder tree, one heading per folder, by status, or flat) and in
what order (path, most changed, status). Both choices are remembered. The layout is responsive: the list narrows with
the window, trades the per-file `+/−` counts for longer names when it gets tight, and moves above the diffs on a narrow
screen.

**From GitHub:** on `github.com/<owner>/<repo>/compare/…` and pull request pages, a **Review locally** pill appears in
the corner. It finds the local repo whose remote points at that GitHub repo (or, failing that, a folder with the same
name, which it tells you about) and opens base and compare as local branches, preferring your local copy of the
branch under review and `origin/<base>` for the base. Anything it can't match is reported in a banner instead of
guessed.

**Pre-flight** is the third view. Instead of the whole diff it shows only the added lines that trip a check, each
with two lines of context, files with errors first. The bar on top counts errors, warnings and notes; click a check to
narrow the list to it, or show the clean files too. `n` / `p` step from finding to finding. Built-in checks:

| Severity | Check |
|---|---|
| error | merge conflict markers · likely secrets (private keys, AWS/GitHub/Slack/Stripe tokens, hard-coded passwords) · focused tests (`.only`, `fit`, `fdescribe`) |
| warning | `debugger` and friends · `console.log` and friends · skipped tests (`.skip`, `xit`) |
| note | `TODO` / `FIXME` / `XXX` / `HACK` · trailing whitespace |

Code-only checks (debug calls, tests) apply to source files, not to docs or data. Each can be switched off in
Settings, where you can also add your own regular-expression checks with a severity and try them on a sample line.

**Settings** has a section for each area, with a side navigation and the helper's status (version and git version)
at the top: project folders, repos, skip rules, pre-flight checks, review defaults (view, whitespace, wrap, tree,
viewed files), open in editor (VS Code, Cursor, Windsurf, Zed, or any editor through a custom URL template), GitHub
(switch the in-page button off, or paste a compare / PR link to open it locally), appearance (theme and code size),
keyboard shortcuts, and data (what's stored, export / import as JSON, clear Viewed ticks or notes, reset).

See [docs/feature-research.md](docs/feature-research.md) for how these compare with GitHub, GitLab, Graphite,
Reviewable and others.

### 🚫 Skip rules

Skipped files stay in the tree (greyed, with a no-entry icon), but their diff is collapsed with a
"Skipped by rule ..." note and they don't count toward the Viewed progress. Rules use `.gitignore` syntax and exist
at two levels, global (all repos) and per repo. A file is skipped if any rule matches.

Default global rules: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Pipfile.lock`,
`Cargo.lock`, `dist/`, `build/`, `*.map`, `*.min.js`, `*.min.css`.

Edit them on the **Settings** page, where each rule shows how many files it matches in the comparison currently
open. In the file tree, the `...` menu next to a file offers **Skip files like this...** with a pre-filled repo rule.

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🛠️ Build, test and release

<table>
<tr><td valign="top">

**⚙️ Build & Install**
```bash
npm install
npm run build
./install/install.sh
```

</td><td valign="top">

**🧪 Test**
```bash
npm test              # vitest
npm run typecheck
npm run test:install  # temp dirs only
npm run test:e2e      # throw-away Chromium
```

</td><td valign="top">

**🎭 Demo repo**
```bash
# creates ~/branchlens-demo/demo
# (or pass a target directory)
bash scripts/make-demo-repo.sh
```

</td></tr>
</table>

**🎭 The demo repo.** Add `~/branchlens-demo` as a project folder. It has a `feature` branch against `develop` with a
rename, a binary file, a lockfile, a unicode path, a merge from `develop` with a hand-resolved conflict, and a linked
worktree.

**🧪 End-to-end tests.** `test:e2e` loads `extension/dist` in a throw-away Chromium profile and drives the Review
page. It needs a Chromium already cached by Playwright (`~/Library/Caches/ms-playwright/chromium-*`), or set
`BRANCHLENS_CHROMIUM`. It builds its own demo repo and profile and never touches your real Chrome profile or
`~/.branchlens`. Set `KEEP=1` to keep the temp directory.

**🏪 Chrome Web Store.** `npm run package` builds `release/branchlens-<version>.zip` for upload. See
[docs/chrome-web-store.md](docs/chrome-web-store.md) for the listing text, the Privacy-tab answers and the steps.

**🚀 Releases.** Pushing a `v<version>` tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml): it
tests and packages the extension and the prebuilt helper (`npm run package:host` → `release/branchlens-host.tar.gz`,
which `install/get.sh` downloads), attaches both to a GitHub release and submits the zip to the Chrome Web Store. See
[Automated releases](docs/chrome-web-store.md#automated-releases) for the one-time secret setup.

**🔬 Check against a real repo.** This is read-only and compares the host's numbers with `git diff --shortstat`:

```bash
node scripts/check-real-repo.mjs <repo> [base] [--root DIR]
```

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🧬 Tech stack

<div align="center">

| Layer | Technology |
|-------|-----------|
| **Extension** | Chrome Manifest V3 · a service worker for the toolbar icon · `nativeMessaging` and `storage` permissions |
| **UI** | React 18 · `highlight.js` for syntax highlighting · `ignore` for `.gitignore`-style skip rules |
| **Host** | Node.js 18+ · length-prefixed JSON over stdio · `execFile` on your real `git` |
| **State** | `chrome.storage.local` for viewed ticks, rules and branch choices · `config.json` for the host's project folders |
| **Build** | `tsc` for the host · Vite for the extension · `install.sh` for the launcher and Chrome host manifest |
| **Quality** | Vitest with Testing Library and jsdom · a Playwright-driven e2e run · an installer test |

</div>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🔧 Data & Storage

<details>
<summary><b>▶ What lives where</b></summary>

| Item | Where |
|-------|--------|
| **Host** | `~/.branchlens/host/`, started through `~/.branchlens/launcher.sh` |
| **Host config** | `~/.branchlens/config.json`: your project folders and the path to `git` |
| **Host manifest** | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.branchlens.host.json` |
| **Review state** | `chrome.storage.local`: viewed ticks, private line notes, global and repo skip rules, hidden repos, last base/compare per repo, view preferences (layout, whitespace, wrap, tree, editor, code size, GitHub button), pre-flight checks and the cached repo list. Settings → Data exports and imports them as JSON. |
| **Your repos** | Read only. BranchLens reads committed history; a worktree's uncommitted files are read from disk only when you include them, and never written. No tool your repo configures is run, and only `git fetch --prune` changes anything (remote refs). While you type a project folder, the host lists folder names (never files or contents) under your home folder for autocomplete; nothing is stored or sent. |

</details>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## ⚠️ Design rules

> Load-bearing rules. Break them and either the review lies to you or a web page could read your code.

- 🔺 **Three-dot, renames on.** The branch diff is always `base...compare` with rename detection, so it matches GitHub's PR page.
- 🐚 **Never a shell.** Git always runs through `execFile` with an argument array, never a shell string.
- 🗂️ **The host owns the project folders.** Every repo path must resolve inside one of them, and the page can only change the list through `getRoots`, `addRoot` and `removeRoot`.
- 🪪 **Known origins only.** The host manifest only allows the dev ID in `extension/extension-id.txt` and the Chrome Web Store ID in `extension/store-extension-id.txt` (`install/get.sh` carries a copy of both; the installer test checks they match).
- 🔎 **Validate before use.** Refs are checked before git sees them, and file paths always go after `--`.
- 📦 **Stay under 1 MB.** Chrome drops any native message over 1 MB, so the file list and each file's diff are fetched separately, and a very large diff waits for a "load anyway".
- 🔀 **Merges aren't yours.** A merge commit is never diffed against its first parent, and commit ranges never include one.
- 🔒 **Read-only by default.** Only the Fetch button may change anything, and it never runs on its own. Uncommitted changes are read from disk only when you include them, and git is told not to refresh the index or run your repo's filters and fsmonitor. Folder autocomplete only lists folder names under your home folder, never files or contents.

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🩺 Troubleshooting

| Symptom | Fix |
|---|---|
| **"Install the git helper"** screen, or host not found | Expected on a first install: run the command on that screen (or, from a checkout, `./install/install.sh`), then return to the Review tab, which reconnects by itself. The host only accepts the IDs in `extension/extension-id.txt` (unpacked `extension/dist`) and `extension/store-extension-id.txt` (Chrome Web Store). "Access to the specified native messaging host is forbidden" means the installed helper predates one of those IDs: re-run the installer. |
| It stopped working after switching Node versions (nvm, etc.) | The installer records the absolute path of the `node` it found. Switch to the Node you want and re-run the installer (the quick-install command, or `./install/install.sh` from a checkout). |
| A repo is missing | It must be inside a project folder (Settings), at most 4 levels deep, and not hidden. Use **Rescan**, and check that it isn't under a folder named `node_modules`, `dist`, `build`, `.venv`, `venv` or `.cache` (those aren't scanned). |
| Fetch fails | The error is git's own. Run `git fetch` in a terminal (for example to enter an SSH passphrase), then press Fetch again. Fetch on a repo with no remote succeeds without doing anything. |
| Merge commit view is empty or odd | It needs git 2.36 or newer. Older versions fall back to a combined diff. |

<details>
<summary><b>▶ Uninstall</b></summary>

1. Delete the host and its config:

   ```bash
   rm -rf ~/.branchlens
   ```

2. Delete the host manifest:

   ```bash
   rm "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.branchlens.host.json"
   ```

3. Remove the extension at `chrome://extensions`.

</details>

<img src="https://raw.githubusercontent.com/andreasbm/readme/master/assets/lines/aqua.png" width="100%" alt="divider" />

## 🧭 Project Layout

| Path | Role |
|---|---|
| `extension/` | The Chrome extension: `manifest.json`, the Review page (`src/review/`), the Settings page (`src/options/`), shared logic (`src/lib/`) and the service worker (`src/sw.ts`). `extension-id.txt` holds the pinned ID. |
| `host/` | The native messaging host: message framing, the RPC methods, repo discovery, config and the `git` runner. |
| `shared/` | Types shared by the extension and the host: the RPC methods, error codes and data shapes. |
| `install/` | `get.sh` (installs the prebuilt helper), `install.sh` (builds and installs from a checkout), the launcher template and the installer test. |
| `scripts/` | The demo repo generator, the e2e runner and the real-repo check. |
| `docs/` | The design spec and the implementation plan. |

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:8250DF,50:1F883D,100:2DA44E&height=140&section=footer&text=Review%20it%20before%20they%20do%20%F0%9F%94%8D&fontSize=26&fontColor=ffffff&fontAlignY=70" width="100%" alt="footer" />

<div align="center">

_Built with React, TypeScript & your own git · no server, no push, just your branch_

</div>
