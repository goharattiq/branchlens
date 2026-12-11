# Publishing BranchLens to the Chrome Web Store

Everything that goes into the store is prepared in this repo. The steps marked **(you)** happen in the
[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) and need your Google account.

## 0. One-time: developer account (you)

1. Open the Developer Dashboard and sign in with the Google account that should own the listing. The account email
   can't be changed later.
2. Accept the developer agreement and pay the one-time registration fee (the dashboard shows the current amount).
3. On the **Account** tab, set a contact email and verify it. Publishing is blocked until it's verified.

## 1. Build the upload

```bash
npm install
```

```bash
npm run package
```

This writes `release/branchlens-<version>.zip`, with `manifest.json` at the zip root. The `key` field is removed from
the packaged manifest only, because the store assigns the item's ID itself.

## 2. Upload as a draft and pin the ID (do this before submitting)

The native helper only answers the extension ID listed in `extension/extension-id.txt`. The store ID will differ from the
current dev ID (`dblpaimabafeheimpikflddiefimeoga`), so it has to be adopted **before** the listing goes live, or store
users get a helper that refuses to connect.

1. **(you)** Dashboard → **Add new item** → upload `release/branchlens-0.1.0.zip`. Don't submit yet.
2. **(you)** Open the item's **Package** tab → **View public key**. Copy the text between `-----BEGIN PUBLIC KEY-----`
   and `-----END PUBLIC KEY-----` and join it into one line.
3. Replace `"key"` in `extension/manifest.json` with that line, then regenerate the ID file:

   ```bash
   node scripts/extension-id.mjs > extension/extension-id.txt
   ```

4. Check that the new ID equals the **Item ID** shown at the top of the dashboard, then update the ID quoted in
   `README.md`.
5. Re-run the checks and re-register the helper with the new ID:

   ```bash
   npm run build && npm run test:e2e
   ```

   ```bash
   ./install/install.sh
   ```

6. Rebuild the zip with `npm run package` and upload it again on the **Package** tab.

Anyone who installed the helper before this change must re-run `./install/install.sh`.

> **Alternative (what this repo does now):** keep the dev `key`, and put the store Item ID in
> `extension/store-extension-id.txt`. `install.sh` then allows both IDs, so unpacked and store installs both connect.

## 3. Store listing tab (you, copy from here)

**Name (from the manifest, ≤75 characters):** BranchLens: Local Git Branch Diff & PR Review

**Summary (from the manifest, ≤132 characters):**
Review local git branch diffs like a GitHub pull request before you push: commits, split diffs, pre-push checks. Needs macOS helper.

The name and summary ship inside the package, so they change on the store only with a new version. Store search
weighs the name and summary most, then the description: keep the main phrases (git diff, local branch, code review,
pull request) in plain sentences near the top, and don't add keyword lists, which the store's spam policy rejects.

**Category:** Developer Tools  **Language:** English

**Description:**

```text
BranchLens is a git diff viewer for code review of your own local branch. It gives the branch a GitHub-style pull request page, so you can self-review every commit and file before you push or open the PR.

Compare any two branches (base...compare, three-dot, with rename detection) and the diff matches what GitHub will show on the pull request.

REVIEW LIKE A REVIEWER
• Files changed: file tree, path filter, unified or split diffs, word-level and syntax highlighting, expandable context.
• Group the file list as a folder tree, by folder, by status or flat, sorted by path, size of change or status.
• Commits: a dated timeline. Click a commit to see only its changes, shift-click for a range, filter by author or type. Merge commits show only what you changed while merging.
• Viewed ticks with a progress bar. A tick clears when a later commit changes the file.
• Hide whitespace changes, soft-wrap long lines, hide viewed files, collapse or expand everything.

CATCH IT BEFORE YOUR REVIEWER DOES
• Pre-flight: checks every line your branch adds for console.log, debugger, .only/.skip tests, conflict markers, likely secrets and TODOs, and lists only those, worst first. Add your own patterns.
• Private line notes: jot a note on any line, then copy them all as a Markdown checklist for your PR description.
• Analytics tab: a summary of the branch: what kind of files changed, where the weight is, the biggest files and the commits.

FITS YOUR WORKFLOW
• Every git repo under your project folders in one picker, with linked worktrees folded in.
• On a github.com compare or pull request page, a "Review locally" button opens the same comparison against your checkout.
• Open on GitHub: jump from your branch to github.com's compare page to start the pull request.
• Open any changed file in VS Code or Cursor.
• Skip rules (.gitignore syntax) fold away lockfiles, build output and minified files.
• Light, dark and system themes.

Read-only: nothing is written to your repository. The Fetch button runs git fetch --prune only when you press it. While you type a project folder, the helper lists folder names (never files or their contents) under your home folder to suggest completions; nothing is stored or sent anywhere.

REQUIREMENT: BranchLens uses a small open-source helper that runs your real git on your Mac (macOS, Node.js 18+, git). Install it once:
  1. Open Terminal and run: curl -fsSL https://raw.githubusercontent.com/goharattiq/branchlens/main/install/get.sh | bash
  2. Click the BranchLens toolbar icon and add the folder that holds your repositories.
The helper's code is at https://github.com/goharattiq/branchlens

Privacy: no tracking, no telemetry, no accounts, no servers. Your code, notes and settings stay on your computer. On github.com, BranchLens reads only the page address and branch names to show its button, and sends nothing anywhere.
```

**Icon:** taken from the package (`icons/icon-128.png`).

**Screenshots (1280×800, the store takes at most 5; upload in this order):**
`docs/screenshots/files-dark.png`, `split-dark.png`, `preflight-dark.png`, `notes-dark.png`, `commits-dark.png`.

**Homepage URL:** https://github.com/goharattiq/branchlens
**Support URL:** https://github.com/goharattiq/branchlens/issues

## 4. Privacy tab (you, copy from here)

**Single purpose:**
Show the committed changes on a local git branch as a GitHub-style pull-request review page.

**Permission justifications:**

- `nativeMessaging`: The extension's only data source is a local helper program, installed by the user, that runs
  read-only git commands on repositories in folders the user chose. Native messaging is how the review page asks it for
  branches, commits and diffs. While the user types a project folder it also lists folder names (never files or their
  contents) under the user's home folder to suggest completions; nothing is stored or sent. Without it the extension
  can't show anything.
- `storage`: Saves the user's settings (skip rules, hidden repos, view preferences), the last base/compare branches per
  repo, which files were marked "Viewed" and the user's private line notes, in the user's own browser profile.
- Host access `https://github.com/*` (content script): On github.com compare and pull request pages, the extension
  shows a "Review locally" button that opens the same comparison against the user's local checkout. The script reads
  only the page URL and, on pull request pages, the base/head branch names in the header. It sends nothing off the
  device; clicking the button passes the repository and branch names to the extension's own review page.

**Remote code:** No, I am not using remote code. All JavaScript is bundled in the package.

**Data usage:** tick none of the data types. Tick all three limited-use certifications (no selling, no unrelated use,
no creditworthiness use).

**Privacy policy URL:** https://github.com/goharattiq/branchlens/blob/main/PRIVACY.md
(This link works only after `PRIVACY.md` is merged to `main`.)

## 5. Distribution tab (you)

- **Visibility:** *Unlisted* is a safe first release: only people with the link can install it. Switch to *Public* later.
- **Regions:** all regions. **Pricing:** free.

## 6. Test instructions for the reviewer (Test instructions tab)

```text
BranchLens needs a local companion program (native messaging host) and macOS. Without it the extension shows a "One more step: install the git helper" screen, which is the expected state.

To test fully on macOS with Node.js 18+ and git:
1. git clone https://github.com/goharattiq/branchlens && cd branchlens
2. npm install && ./install/install.sh
3. bash scripts/make-demo-repo.sh   (creates ~/branchlens-demo/demo with a feature branch)
4. Click the BranchLens toolbar icon, add ~/branchlens-demo as a project folder, choose the "demo" repo, set Base = develop and Compare = feature.
No account or credentials are needed.
```

## 7. Submit (you)

Click **Submit for review**. Reviews usually take from a few days to a few weeks. Extensions that use
`nativeMessaging` can get a closer look.

## Releasing an update

1. Bump `version` in `extension/manifest.json` and `package.json` to the same value, and merge that to `main`.
2. Tag the merge commit and push the tag:

   ```bash
   git tag v0.1.2 && git push origin v0.1.2
   ```

3. The **Release** workflow checks that the tag, `package.json` and `manifest.json` agree, runs the typecheck and tests,
   builds `branchlens-<version>.zip` and the prebuilt helper `branchlens-host.tar.gz`, then in parallel:
   - creates the GitHub release `BranchLens <version>` with generated notes and both files attached (`install/get.sh`
     downloads the helper from the latest release, so every release must carry it);
   - uploads the zip to the store item in `extension/store-extension-id.txt` and submits it for review.

The store refuses a version it has already received, so every release needs a new version number.

To do it by hand instead: `npm run package`, then Dashboard → **Package** → **Upload new package** → **Submit for review**.

## Automated releases

The workflow lives in `.github/workflows/release.yml`; the store calls are in `scripts/publish-cws.mjs`
(Chrome Web Store API v2). The API can only update an item that already exists, which BranchLens does.

### One-time setup (you)

1. **Google Cloud project.** In the [Google Cloud console](https://console.cloud.google.com/), create a project and
   enable the **Chrome Web Store API**.
2. **OAuth consent screen.** User type *External*, add your Google account as a test user, then set the publishing
   status to **In production**. While it stays in *Testing*, Google expires refresh tokens after 7 days and the
   workflow starts failing a week later. You don't need Google's verification for your own account; you'll just click
   through an "unverified app" warning once in step 4.
3. **OAuth client.** Credentials → **Create credentials** → **OAuth client ID**, type *Web application*, authorized
   redirect URI `https://developers.google.com/oauthplayground`. Keep the client ID and secret.
4. **Refresh token.** Open the [OAuth Playground](https://developers.google.com/oauthplayground), click the gear →
   **Use your own OAuth credentials** and paste the client ID and secret. Authorize the scope
   `https://www.googleapis.com/auth/chromewebstore` with the Google account that owns the store item, then
   **Exchange authorization code for tokens** and copy the refresh token.
5. **Publisher ID.** Developer Dashboard → **Publisher** → **Settings**.
6. **GitHub secrets.** In the repo, Settings → Environments → **New environment** named `chrome-web-store`, and add
   these environment secrets: `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_PUBLISHER_ID`.
   Optionally add yourself under **Required reviewers** so each store submission waits for your approval.

### Options

- **Upload without submitting, or skip the store:** Actions → **Release** → **Run workflow**, enter the existing tag and
  pick `upload` or `skip`. This also re-runs a release (the GitHub release asset is replaced, not duplicated).
- **Staged publish:** set the repository variable `CWS_PUBLISH_TYPE` to `STAGED_PUBLISH`. After review passes, the
  new version waits until you press **Publish** in the dashboard.
- If you change the listing's visibility in the dashboard, publish once by hand before the API can publish again.
