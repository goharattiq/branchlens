# Local Branch Review

A Chrome extension for self-reviewing committed work on a local git branch before you open a GitHub PR.
Go through your branch the way a reviewer would on GitHub's PR page: commits, file-by-file diffs,
"Viewed" checkboxes, split/unified view. Nothing needs to be pushed, and nothing is ever written to your
repository (the only exception is the Fetch button, which runs `git fetch --prune`).

It works through a small native messaging host (Node.js) that runs your real `git`, so diffs match what
GitHub will show: the branch diff is always three-dot (`base...compare`) with rename detection on.

Requirements: macOS, Google Chrome, Node.js 18+, git (2.36+ recommended for the merge-commit view).

## Install

```sh
npm install
npm run build            # builds the native host (host/dist) and the extension (extension/dist)
./install/install.sh     # installs the host into ~/.local-branch-review and registers it with Chrome
```

Then load the extension:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/dist` folder of this project.
3. The extension ID shown must equal the one in `extension/extension-id.txt`
   (`dblpaimabafeheimpikflddiefimeoga`); the `key` in the manifest pins it.
4. Click the toolbar icon. On first run, add your projects folder (for example `~/projects`).

`install.sh` accepts `--prefix DIR` and `--manifest-dir DIR` to install somewhere else (used by the tests).
It records the absolute paths of `node` and `git` as your login shell resolves them, so Chrome (which starts
the host with a minimal `PATH`) runs the same tools you use in a terminal.

## Use

- The toolbar icon opens (or focuses) the Review tab.
- **Repo**: every git repo under your project folders is listed (up to 4 levels deep). Linked worktrees are
  folded into their repo. Recently used repos come first.
- **Base / Compare**: searchable branch pickers (local and remote). On first use, compare is the branch
  checked out in the main working copy and base is `origin/HEAD`'s target, falling back to `origin/main`,
  `origin/master`, `develop`, `main`, `master`. Your last choice is restored per repo.
- **Fetch** runs `git fetch --prune` for the current repo, then refreshes. It never runs automatically. If it
  fails, git's error text is shown and the review keeps working with the refs you have.
- **Refresh** re-reads branches and commits from your local repo (no fetch). This also happens on its own
  when you come back to the Review tab, so new local commits show up without reloading the page.
- **Commits** tab: click a commit to see only its changes; shift-click selects a contiguous range. Merge
  commits show only what you changed while merging (`git show --remerge-diff`); ranges stop at merges so
  that `develop`'s changes are never shown as yours.
- **Files changed** tab: file tree, filter box (substring match on the path), unified/split toggle, syntax
  highlighting, expandable context, lazy-loaded diffs.
- **Viewed** collapses a file and counts toward the progress bar. If a later commit changes the file, the
  tick is cleared and the file shows "changed since viewed".
- The URL (`review.html?repo=...&base=...&compare=...`) records where you are, so reload keeps your place.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `j` / `k` | next / previous file |
| `v` | toggle Viewed on the current file |
| `/` | focus the file filter |
| `?` | show the shortcut help |

### Skip rules

Skipped files stay in the tree (greyed, with a no-entry icon) but their diff is collapsed with a
"Skipped by rule ..." note, and they are excluded from the Viewed progress. Rules use `.gitignore` syntax
and exist at two levels: global (all repos) and per repo. A file is skipped if any rule matches.

Default global rules: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Pipfile.lock`,
`Cargo.lock`, `dist/`, `build/`, `*.map`, `*.min.js`, `*.min.css`.

Edit rules, project folders and hidden repos on the **Settings** page (the button in the header). Each rule
shows how many files it matches in the comparison currently open. In the file tree, the `...` menu next to a
file offers "Skip files like this..." with a pre-filled repo rule.

## Try it on a demo repo

```sh
bash scripts/make-demo-repo.sh            # creates ~/lbr-demo/demo (or pass a target directory)
```

Add `~/lbr-demo` as a project folder. The demo has a `feature` branch against `develop` with a rename, a
binary file, a lockfile, a unicode path, a merge from `develop` with a hand-resolved conflict, and a linked
worktree.

## Development

```sh
npm test              # unit and integration tests (vitest)
npm run typecheck
npm run test:install  # installer test (temp dirs only)
npm run test:e2e      # loads extension/dist in a throw-away Chromium profile and drives the Review page
node scripts/check-real-repo.mjs <repo> [base] [--root DIR]   # read-only: host vs `git diff --shortstat`
```

`test:e2e` needs a Chromium already cached by Playwright (`~/Library/Caches/ms-playwright/chromium-*`, or set
`LBR_CHROMIUM`). It builds its own demo repo and its own profile and never touches your real Chrome profile
or `~/.local-branch-review`. Set `KEEP=1` to keep the temp directory.

## Uninstall

1. Delete the host and its config: `rm -rf ~/.local-branch-review`
2. Delete the host manifest:
   `rm "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.localbranchreview.host.json"`
3. Remove the extension at `chrome://extensions`.

## Troubleshooting

- **"Install the git helper" screen / host not found**: re-run `./install/install.sh`, then reload the Review
  tab. Make sure you loaded the extension from `extension/dist` so its ID matches `extension/extension-id.txt`;
  the host only accepts that origin.
- **It stopped working after switching Node versions (nvm, etc.)**: the installer records the absolute path of
  the `node` it found. Switch to the Node you want and re-run `./install/install.sh`.
- **A repo is missing**: it must be inside a project folder (Settings), at most 4 levels deep, and not
  hidden. Use Rescan, or check that its folder is not named `node_modules`, `dist`, `build`, `.venv`, `venv`
  or `.cache` (those are not scanned).
- **Fetch fails**: the error is git's own. Run `git fetch` in a terminal (for example to enter an SSH
  passphrase), then press Fetch again. Fetch on a repo with no remote succeeds without doing anything.
- **Merge commit view is empty or odd**: it needs git 2.36 or newer; older versions fall back to a combined diff.
