#!/usr/bin/env bash
# Builds a demo repository for trying BranchLens.
#   make-demo-repo.sh [TARGET_DIR]        (default: ~/branchlens-demo)
#
# Creates TARGET_DIR/demo with:
#   - branch `develop` and branch `feature` (checked out), no remote
#   - on feature: a rename (old-name.txt -> new-name.txt), a binary file, a changed lockfile,
#     a unicode path (`dir with space/ünï "q".txt`)
#   - develop moved on too, and was merged into feature with a hand-resolved conflict in conflict.txt
#   - a linked worktree at demo/.claude/worktrees/wt1 (branch wt1, cut from feature) with two uncommitted
#     changes: an edit to src/app.js and a new file, scratch.txt
# Add TARGET_DIR as a project folder in the extension.
set -euo pipefail

TARGET="${1:-$HOME/branchlens-demo}"
REPO="$TARGET/demo"

if [ -e "$REPO" ]; then
  echo "Error: $REPO already exists. Remove it first." >&2
  exit 1
fi

# Reproducible and independent of the user's git config.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME="Demo Author" GIT_AUTHOR_EMAIL="demo@example.com"
export GIT_COMMITTER_NAME="Demo Author" GIT_COMMITTER_EMAIL="demo@example.com"

mkdir -p "$REPO"
cd "$REPO"
git init -q -b develop
git config user.name "Demo Author"
git config user.email "demo@example.com"
git config commit.gpgsign false

c() { git add -A && git commit -q -m "$1"; }

# ---- develop: the shared base -------------------------------------------------------------
mkdir -p src
printf 'demo repository\n' > README.md
printf 'alpha\nbeta\ngamma\n' > conflict.txt
printf '{"lockfileVersion":3,"packages":{}}\n' > package-lock.json
printf 'const a = 1;\nconst b = 2;\nmodule.exports = { a, b };\n' > src/app.js
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "line $i of the file that will be renamed"; done > old-name.txt
c "Initial commit"

# ---- feature: branch off, then work -------------------------------------------------------
git checkout -q -b feature

git mv old-name.txt new-name.txt
sed -i.bak 's/line 6 of/line six of/' new-name.txt && rm new-name.txt.bak
printf '\000\001\002\003binary\000data\377\376' > logo.bin
c "Rename old-name.txt and add a logo"

printf '{"lockfileVersion":3,"packages":{"node_modules/x":{"version":"1.0.0"}}}\n' > package-lock.json
mkdir -p "dir with space"
printf 'hello\nunicode path\n' > "dir with space/ünï \"q\".txt"
c "Add x dependency and a unicode-named file"

printf 'alpha\nfeature change\ngamma\n' > conflict.txt
c "Change conflict.txt on feature"

# ---- develop moves on, creating a conflict -------------------------------------------------
git checkout -q develop
printf 'alpha\ndevelop change\ngamma\n' > conflict.txt
printf 'only on develop\n' > develop-only.txt
c "Change conflict.txt on develop"

# ---- merge develop into feature, resolving the conflict by hand ----------------------------
git checkout -q feature
if git merge --no-ff -q -m "Merge develop into feature" develop >/dev/null 2>&1; then
  echo "Error: expected a merge conflict in conflict.txt" >&2
  exit 1
fi
printf 'alpha\nfeature change and develop change, resolved\ngamma\n' > conflict.txt
git add conflict.txt
git commit -q -m "Merge develop into feature"

# One more commit on top of the merge.
printf 'const a = 1;\nconst b = 2;\nconst c = 3;\nmodule.exports = { a, b, c };\n' > src/app.js
c "Export c from app.js"

# ---- linked worktree inside the repo (must fold into this repo, not appear separately) -----
mkdir -p .claude/worktrees
echo ".claude/" >> .git/info/exclude
git worktree add -q -b wt1 .claude/worktrees/wt1 feature

# ---- the worktree has work in progress: one edit to a file the branch changed, one new file -----
printf '// wip: cache the exports\n' >> .claude/worktrees/wt1/src/app.js
printf 'scratch notes\n' > .claude/worktrees/wt1/scratch.txt

echo "Demo repo created at $REPO (checked out: feature, base: develop)."
echo "Add \"$TARGET\" as a project folder in BranchLens."
