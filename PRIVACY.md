# BranchLens privacy policy

_Last updated: 1 December 2026_

BranchLens is a Chrome extension that shows the diff of a local git branch in a GitHub-style page. It works entirely on your
own computer.

## What BranchLens collects

Nothing. BranchLens does not collect, transmit, sell or share any personal data, browsing activity or source code.
There is no analytics, no telemetry, no account and no server.

## What stays on your computer

- **Settings and review state** (skip rules, the branches you last compared, which files you marked "Viewed", your
  private line notes and view preferences) are kept in `chrome.storage` in your own browser profile.
- **Git data** (branch names, commits, diffs) is read by a small helper program that you install yourself
  (`~/.branchlens`). The extension talks to it through Chrome's native messaging, which never leaves your machine. The
  helper only runs read-only git commands, except `git fetch --prune` when you press the **Fetch** button. That command
  contacts your repository's own remote exactly as running `git fetch` in a terminal would.
- **Project folders** you add on the Settings page are stored in `~/.branchlens/config.json`. While you type a project
  folder, the helper lists folder names (never files or their contents) under your home folder to suggest completions;
  nothing is stored or sent anywhere.
- **Pre-flight checks** run inside your browser on the diffs the helper returns; nothing is uploaded. **Export
  settings** writes a JSON file to your Downloads folder and **Import** reads one you choose; neither contacts a server.

## Opening a comparison on GitHub

When the branch you are reviewing has a GitHub remote and is pushed, the **Open on GitHub** button opens github.com's
compare page for that branch in a new tab. This is the one action that leaves your computer, and only because you asked
for it: BranchLens builds a plain `github.com/.../compare/...` link and opens it — it uses no token and sends nothing on
its own. If you choose **Open with your notes as the description**, your private line notes for that comparison are
placed into the address of that link so github.com's new-pull-request form opens with them already filled in. Nothing is
submitted to GitHub until you fill in and submit that form yourself.

Uninstalling the extension removes its `chrome.storage` data. To remove the helper, delete `~/.branchlens` and
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.branchlens.host.json`.

## Permissions

- `nativeMessaging`: to talk to the local git helper.
- `storage`: to remember your settings, Viewed ticks and notes.
- **Content script on `https://github.com/*`**: on github.com pages only, BranchLens reads the page address and, on a
  pull request page, the base and head branch names shown in its header, to offer a **Review locally** button on
  compare and pull request pages. Nothing is read from any other site, nothing from the page is stored, and nothing is
  sent anywhere: clicking the button only passes the repository and branch names to BranchLens's own review tab.

BranchLens does not run on any other website.

## Contact

Questions or concerns: open an issue at <https://github.com/goharattiq/branchlens/issues>.
