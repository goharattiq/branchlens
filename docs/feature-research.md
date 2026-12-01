# Feature research: how BranchLens compares to other diff and review tools

_November 2026. Survey of the review surfaces people already use, to decide what a local, read-only
pre-PR review needs. Each row says what BranchLens does after the `feat/github-detect-tooltips-wholefile`
branch, and why anything is left out._

## The third view: why Pre-flight and not "whole file"

Every review surface already has unified and split. A whole-file view was the obvious third, but desktop git
clients and editors already show a file in full, so it added little. What none of the tools above does for *your own*
branch is the thing reviewers spend their first pass on: spotting leftovers. Linters cover some of it, but only for
the languages and rules a repo has configured, and only when they run. Pre-flight looks at exactly the lines the
branch adds, in any language, and turns the diff into a short checklist of what to fix before the PR goes up.

## Tools looked at

| Tool | Kind | What it is known for |
| --- | --- | --- |
| GitHub "Files changed" | Hosted PR review | File tree, Viewed ticks, split/unified, hide whitespace (now a saved preference), file-type filter, hide viewed files, collapse all |
| GitLab merge request "Changes" | Hosted MR review | Inline / side-by-side, whitespace toggle, file browser, collapse files, show one file at a time |
| Graphite | PR review client | Keyboard-first (`?` lists shortcuts), toggleable file tree (`F`), continuous diff, comments beside the diff |
| Reviewable | PR review client | Diffs since you last looked, expand context in either direction or all at once, tracked discussions |
| Gerrit / Google Critique | Code review | `n`/`p` to jump between changes, side-by-side, per-line drafts sent together |
| Review Board | Code review | Diff viewer settings incl. ignoring whitespace, interdiffs |
| diff2html, delta, riff, difftastic | Diff renderers | Word/character-level highlighting inside changed lines; difftastic ignores layout-only changes |
| GitLens, Sublime Merge, Fork | Desktop git clients | Open the file in your editor at the line, full-file view, blame |

## Feature matrix

✅ already in BranchLens before this branch · 🆕 added on this branch · ⏭ deliberately left out

| Feature | Seen in | BranchLens |
| --- | --- | --- |
| Three-dot branch diff with rename detection | GitHub | ✅ |
| File tree with filter, per-file status and +/− counts | GitHub, GitLab, Graphite | ✅ |
| Viewed ticks that reset when the file changes again | GitHub | ✅ |
| Unified and split layouts | everyone | ✅ |
| Expand hidden context up / down / all | GitHub, Reviewable | ✅ |
| Keyboard navigation and a shortcut sheet | Graphite, Gerrit, GitHub | ✅ (extended, see below) |
| Skip rules for generated files | GitHub (`linguist-generated`) | ✅ |
| Per-commit and commit-range views | GitHub, Reviewable | ✅ |
| Whole-file view with changes marked | Sublime Merge, GitLens | ⏭ tried, then replaced by Pre-flight (your editor already shows the whole file; "Open in editor" goes there) |
| Leftover checks on added lines (debug calls, focused tests, conflict markers, secrets, TODOs) | linters, secret scanners — not review tools | 🆕 **Pre-flight**, the third view; configurable, with custom patterns |
| Settings with sections, defaults and data tools | GitHub settings, Graphite preferences | 🆕 side navigation, helper status, review defaults, more editors and a custom URL template, GitHub button switch and link opener, code size, export / import / clear |
| Open the comparison from the GitHub page you're on | Graphite's GitHub extension | 🆕 "Review locally" pill on compare and PR pages |
| Styled tooltips on every control | GitHub (Primer) | 🆕 |
| Hide whitespace changes | GitHub, GitLab, Review Board | 🆕 saved preference, `git diff -w` in the helper |
| Word-level highlighting inside changed lines | GitHub, diff2html, delta | 🆕 |
| Collapse all / expand all files | GitHub, GitLab | 🆕 |
| Hide viewed files | GitHub file filter | 🆕 |
| Wrap long lines on / off | GitLab, GitHub | 🆕 saved preference |
| Hide / show the file tree | Graphite (`F`), GitLab | 🆕 `t`, saved preference |
| Jump to next / previous change | Gerrit (`n`/`p`), GitLab | 🆕 `n` / `p` |
| Open file in your editor at the line | GitLens, Sublime Merge, Fork | 🆕 VS Code or Cursor, chosen in Settings |
| File actions menu (copy path, open, mark viewed, skip) | GitHub `⋯` menu | 🆕 replaces the single-action menu, which was clipped by the tree and did nothing visible |
| Private line notes, copied out as Markdown | Gerrit drafts, Graphite comments | 🆕 notes stay in the browser; "Copy as Markdown" for your PR description |
| Syntax-aware (structural) diff | difftastic | ⏭ needs a parser per language; out of proportion for a browser extension |
| Diff since last review (interdiff) | Reviewable, Review Board | ⏭ BranchLens already flags "changed since viewed" per file; a full interdiff needs history of reviewed SHAs |
| Blame / history per line | GitLens | ⏭ a different question than "is my branch ready"; would add a new host method |
| Posting comments to GitHub | GitHub, Graphite | ⏭ BranchLens never writes anywhere; notes are copied out by hand instead |
| AI summaries | Graphite | ⏭ would send code off the machine |

## Keyboard map after this branch

| Key | Action |
| --- | --- |
| `j` / `k` | Next / previous file |
| `n` / `p` | Next / previous change |
| `v` | Toggle Viewed on the current file |
| `e` | Collapse / expand the current file |
| `t` | Show / hide the file tree |
| `/` | Filter files |
| `?` | Shortcut sheet |

## Sources

- [GitHub changelog: saved whitespace preferences and improved split view (Oct 2026)](https://github.blog/changelog/2026-10-22-pull-requests-saved-whitespace-preferences-and-improved-split-view)
- [GitHub changelog: hiding whitespace remembered per pull request (2021)](https://github.blog/changelog/2021-10-14-hiding-whitespace-is-now-remembered-for-each-pull-request)
- [GitLab docs: changes in merge requests](https://docs.gitlab.com/user/project/merge_requests/changes)
- [Graphite docs: review pull requests](https://graphite.com/docs/review-pull-requests)
- [GitLab issue: feature review of reviewable.io](https://gitlab.com/gitlab-org/gitlab-foss/-/issues/27116)
- [Review Board: diff viewer settings](https://reviewboard.org/docs/manual/1.5/admin/admin-ui/diffviewer-settings)
- [diff2html](https://npmjs.com/package/diff2html) · [difftastic](https://docs.rs/crate/difftastic/0.26.3/source/README.md) · [riff](https://github.com/walles/riff)
