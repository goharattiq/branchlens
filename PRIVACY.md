# BranchLens privacy policy

_Last updated: 28 November 2026_

BranchLens is a Chrome extension that shows the diff of a local git branch in a GitHub-style page. It works entirely on your
own computer.

## What BranchLens collects

Nothing. BranchLens does not collect, transmit, sell or share any personal data, browsing activity or source code.
There is no analytics, no telemetry, no account and no server.

## What stays on your computer

- **Settings and review state** (skip rules, the branches you last compared, which files you marked "Viewed") are kept in
  `chrome.storage` in your own browser profile.
- **Git data** (branch names, commits, diffs) is read by a small helper program that you install yourself
  (`~/.branchlens`). The extension talks to it through Chrome's native messaging, which never leaves your machine. The
  helper only runs read-only git commands, except `git fetch --prune` when you press the **Fetch** button. That command
  contacts your repository's own remote exactly as running `git fetch` in a terminal would.
- **Project folders** you add on the Settings page are stored in `~/.branchlens/config.json`.

Uninstalling the extension removes its `chrome.storage` data. To remove the helper, delete `~/.branchlens` and
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.branchlens.host.json`.

## Permissions

- `nativeMessaging`: to talk to the local git helper.
- `storage`: to remember your settings and Viewed ticks.

BranchLens requests no host permissions and cannot read the web pages you visit.

## Contact

Questions or concerns: open an issue at <https://github.com/goharattiq/branchlens/issues>.
