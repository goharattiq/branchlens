# GitHub integration: where BranchLens can go next

_Research note, 1 December 2026. What more BranchLens could do with GitHub, and why each step
would help people adopt it. Companion to [feature-research.md](feature-research.md), which compares
the diff view itself to other tools._

## The one-line position

Every GitHub review tool we found works **on a pull request that already exists** — it reshapes the
diff on `github.com`, or it reviews a diff you paste in. BranchLens is the only one that reviews the
**local branch before the PR exists**, by reading your own git through a native helper. That gap is
the whole opportunity: BranchLens owns the minutes *before* "Create pull request", where no one else
is.

The GitHub integration added on this branch — a content script that spots a compare or pull-request
page and offers **Review locally**, handing the `owner/repo` and branch names to the review tab,
which matches them to a local checkout by git remote (`lib/ghMatch`, `review/useGithubHandoff`) — is
the first bridge across that gap. The ideas below extend the same bridge.

## The landscape we're measuring against

| Tool | What it does | Where it runs |
| --- | --- | --- |
| pulls.review (Anthony Fu) | Review a diff with no PR; paste or upload a diff, everything stays in the browser | Userscript over `github.com` |
| DiffTick | Bulk "viewed" marking, filters, recursive folder selection on a PR | Chrome extension on `github.com` |
| DiffSanity | Whole-file (not just hunks) unified diff on a PR | Chrome extension on `github.com` |
| focus-diff | Filter a PR's files by saved presets; AI-assisted review | Browser extension on `github.com` |
| JayJay Diff | Review any public PR or comparison; open a local patch file | Chrome/Edge extension + web |

Two things stand out. First, all of them live **inside** the GitHub PR page; none touches your local
checkout. Second, "no upload, stays in your browser" is a selling point several of them lead with — so
BranchLens's **local-and-private by construction** story is understood and wanted by this audience,
not a hard sell.

## What more we could do, most valuable first

Each item says what it is, why it drives adoption, and what it costs. "Token" means an optional
GitHub OAuth app or fine-grained PAT that the user supplies and that never leaves their machine —
consistent with the privacy policy.

1. **Carry review notes back to the PR.** Line notes (`lib/notes`) and pre-flight findings already
   read like review comments. Let the user turn them into a PR description, a task list, or — with a
   token — draft review comments on the matching PR.
   - _Adoption:_ closes the loop. People review locally, then one click puts the result where their
     team reads it. Nothing else turns a private pre-PR pass into a shareable artifact.
   - _Cost:_ Markdown export exists; posting comments needs the token path and the PR number (item 3).

2. **"Create / open the PR" from the local review.** When the compare branch has no PR, offer a
   prefilled compare URL (base, head, and a body built from notes); when it has one, deep-link to it.
   - _Adoption:_ makes BranchLens the natural last step before pushing, not a detour. The handoff
     today is GitHub → local; this is the missing local → GitHub return trip.
   - _Cost:_ low. A compare URL needs no token; a prefilled body is a query string.

3. **Show the branch's PR and its checks, read-only.** With a token, look up the open PR for the
   compare branch and show its state, requested reviewers, and CI result in the header.
   - _Adoption:_ one place to see "is my branch green and is anyone waiting on me?" without leaving
     the review. Turns a single-use tool into something kept open.
   - _Cost:_ token + GitHub REST/GraphQL; cache and respect rate limits; strictly read-only.

4. **Sync "Viewed" with the PR.** Map BranchLens's per-file Viewed ticks to the PR's viewed state (and
   back), so a local pass isn't re-done on `github.com`.
   - _Adoption:_ removes duplicated work for anyone who reviews in both places — a concrete daily
     saving.
   - _Cost:_ token; GitHub's viewed-state API is per-file and coarse, so expect partial fidelity.

5. **Offer the button on more GitHub surfaces.** The content script matches compare and pull pages
   today; extend it to a PR's Files-changed tab, commit pages, and the notifications inbox.
   - _Adoption:_ more entry points, each one teaching the local-review habit at the moment of intent.
   - _Cost:_ low and incremental; each surface is another URL pattern and a place to inject the pill.

6. **Read the PR's real base.** On a pull page, use the PR's actual base branch rather than inferring
   it, so the local comparison matches what reviewers will see.
   - _Adoption:_ correctness — the local diff equals the PR diff, which is the product's core promise.
   - _Cost:_ low with a token; without one, parse what the page exposes (as the content script does
     now).

7. **GitHub Enterprise and self-hosted.** Matching already keys off git remotes, so supporting
   `github.<company>.com` is mostly host-pattern configuration.
   - _Adoption:_ unlocks teams who can't use cloud tools at all — often the ones most sold on
     "everything stays local."
   - _Cost:_ configurable host list; enterprise OAuth app registration.

## The adoption through-line

- **Meet people where PRs already are.** The content script is the cheapest, highest-leverage GitHub
  work precisely because it reaches users without asking them to change habits first.
- **Own the round trip.** GitHub → local exists; local → GitHub (items 1–2) is what makes the loop
  worth staying in.
- **Privacy is the differentiator, not a constraint.** Every optional GitHub call must keep the
  promise in [PRIVACY.md](../PRIVACY.md): the token is the user's, stays on the machine, and
  read-only features never write without an explicit action. Said plainly, that is a reason to switch,
  given the audience already values it.

## Constraints to respect

- **Permissions.** The content script is scoped to `https://github.com/*` and reads only the page
  address and the branch names in a PR header. Any widening (Enterprise hosts, more surfaces) is a
  manifest change users will see and must stay this narrow.
- **Tokens.** Everything beyond public, unauthenticated reads needs a user-supplied token. Store it
  like other secrets, scope it as tightly as GitHub allows, and make every token feature opt-in.
- **Rate limits and offline.** API features must degrade to the current behaviour when a token is
  absent, a call fails, or the user is offline — the local review must never depend on the network.

## Sources

- [pulls.review](https://pulls.review/)
- [DiffTick](https://github.com/seoeliseu/difftick)
- [DiffSanity](https://github.com/zubeirom/DiffSanity)
- [focus-diff](https://github.com/hyanmandian/focus-diff/releases/tag/desktop-v1.5.0)
- [JayJay Diff](https://diff.hewig.dev/)
