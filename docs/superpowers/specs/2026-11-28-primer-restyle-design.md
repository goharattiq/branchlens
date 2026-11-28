# BranchLens Primer restyle — UI/UX audit and component plan

Date: 2026-11-28
Scope decided by the user: **restyle only**. No GitHub API, PR list, review submission, token screens, popup or side panel.

## Intent

Make the two existing surfaces (Review tab, Options page) look and behave like a GitHub-built tool: Primer colours and type, dense layout, keyboard-first, with a manual theme switch. Behaviour, data flow and the native host stay as they are.

## Audit

| Area | Today | Problem |
|---|---|---|
| Colour | ~20 ad-hoc variables in `review/styles.css`, system scheme only | No manual theme; no semantic tokens (success/danger/attention/done); white on `#2f81f7` fails AA |
| Icons | Text glyphs (`▾ ▸ ⟳ ● ✓ 🚫 ⋯ ↑ ↓`) | Render differently per font, emoji in the tree, not Primer |
| Header | Label + picker pairs, plain buttons, tabs are `aria-pressed` buttons | Reads as a form, not a context bar; tabs have no tab semantics |
| Pickers | Plain dropdown | No title, no selected mark, branch names not monospace |
| File tree | Status letter, name, glyph | No file icon, no line counts |
| Diff card | Chevron glyph, title, text stats, bare checkbox | No copy-path, no diffstat blocks, no sticky header, no `e` shortcut |
| Loading | "Loading…" text | Layout jumps when content arrives |
| Empty / error | A bare `<p>` in a narrow column | No hierarchy, no illustration, weak recovery affordance |
| Skipped files | `opacity: .55` | Drops text below AA |
| Focus | Browser default | Inconsistent ring |
| Options | Headings and lists on the page background | No page header, no grouping, tabs lack arrow keys |

## Goals

- Primer token set (light and dark) in one file, shared by both surfaces.
- Theme: follow the system by default, with a System / Light / Dark switch that persists.
- SVG icon set replacing every text glyph.
- Skeleton loaders, blankslate empty and error states with small geometric illustrations.
- `e` expands/collapses the current file; `Esc` closes every menu and dialog; `<kbd>` hints.
- WCAG AA text contrast, visible `#1f6feb`-family focus ring, tab/listbox roles with arrow keys.

## Non-goals

- Any GitHub integration or new product surface.
- Changing diff logic, storage keys, host protocol or URL state.
- Tailwind or a component library.

## Approaches

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Keep plain CSS, replace the variables with a Primer token file, add a few small shared components | Smallest diff; no new dependencies; class names the e2e script selects on stay | **Chosen** (my call) |
| B | React + Tailwind with Primer variables | New build dependency and a rewrite of every class name for no visual gain | Rejected |
| C | `@primer/react` | Large dependency, its own styling runtime, fights the existing markup and tests | Rejected |

## My calls

- "Sync with the user's GitHub theme" is not possible (the extension never touches a GitHub page), so sync is with the system scheme.
- Theme is stored in `prefs.theme` (optional; missing means system) and mirrored to `localStorage` so the page paints in the right theme before `chrome.storage` answers.
- Icons are hand-drawn 16px SVGs in Primer's style, not the Octicons package, and the illustrations are abstract (no Octocat).
- Header tabs become `role="tab"`; their accessible names stay `Commits (n)` / `Files changed (n)`.
- Skipped files use muted colour instead of opacity.

## Component plan

New, shared (`extension/src/ui/`):
- `tokens.css` — Primer tokens, light and dark, `data-theme` override.
- `Icon.tsx` — icon set.
- `Blankslate.tsx` — illustration + title + body + action.
- `Skeleton.tsx` — file-tree, diff-card and commit-row skeletons.
- `ThemeToggle.tsx` + `lib/theme.ts` — theme preference.
- `tabs.ts` — arrow-key handling for tab lists.

Restyled in place: `Header`, `Picker`, `FileTree`, `FilesTab`, `DiffCard`, `DiffView` notes, `ExpandControl`, `CommitsTab`, `FileMenu`, `ShortcutHelp`, `Screens`, `ReviewShell`, `FilesPane`, and the four Options components.

Tests: only assertions that pin presentation being redesigned change (tree glyph characters, tab role, shortcut list).
