#!/usr/bin/env bash
# Installs the BranchLens native messaging host (macOS + Google Chrome).
#   install.sh [--prefix DIR] [--manifest-dir DIR]
# BRANCHLENS_INSTALL_NODE=/path/to/node uses that node instead of the one your login shell finds.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

HOST_NAME="com.branchlens.host"
PREFIX="$HOME/.branchlens"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"

usage() { echo "Usage: install.sh [--prefix DIR] [--manifest-dir DIR]" >&2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix)       [ $# -ge 2 ] || { usage; exit 2; }; PREFIX="$2"; shift 2 ;;
    --manifest-dir) [ $# -ge 2 ] || { usage; exit 2; }; MANIFEST_DIR="$2"; shift 2 ;;
    -h|--help)      usage; exit 0 ;;
    *)              echo "Unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

# Resolve a tool via the login shell (picks up nvm etc.), falling back to this shell.
resolve() {
  local found=""
  found="$(zsh -lc "command -v $1" 2>/dev/null | tail -n 1 || true)"
  case "$found" in
    /*) ;;
    *) found="$(command -v "$1" 2>/dev/null || true)" ;;
  esac
  case "$found" in
    /*) printf '%s\n' "$found" ;;
    *) return 1 ;;
  esac
}

if [ -n "${BRANCHLENS_INSTALL_NODE:-}" ]; then
  NODE="$BRANCHLENS_INSTALL_NODE"
else
  NODE="$(resolve node)" || { echo "Error: node was not found. Install Node.js 18+ and re-run." >&2; exit 1; }
fi
NODE_VERSION="$("$NODE" --version 2>/dev/null || true)"
NODE_MAJOR="$(printf '%s\n' "$NODE_VERSION" | sed -n 's/^v\([0-9][0-9]*\)\..*/\1/p' | head -n 1)"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js 18+ is required, but $NODE is ${NODE_VERSION:-not a working node}. Install a newer Node.js and re-run." >&2
  exit 1
fi
GIT="$(resolve git)" || { echo "Error: git was not found. Install git (>= 2.36 recommended) and re-run." >&2; exit 1; }

GIT_VERSION="$("$GIT" --version)"
GIT_NUMS="$(printf '%s\n' "$GIT_VERSION" | sed -n 's/^git version \([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p')"
if [ -n "$GIT_NUMS" ]; then
  read -r GIT_MAJOR GIT_MINOR <<<"$GIT_NUMS"
  if [ "$GIT_MAJOR" -lt 2 ] || { [ "$GIT_MAJOR" -eq 2 ] && [ "$GIT_MINOR" -lt 36 ]; }; then
    echo "Warning: $GIT_VERSION is older than 2.36; merge commits will fall back to --cc instead of --remerge-diff." >&2
  fi
fi

EXT_ID="$(tr -d '[:space:]' < "$ROOT/extension/extension-id.txt")"
[ -n "$EXT_ID" ] || { echo "Error: extension/extension-id.txt is empty." >&2; exit 1; }
# The Chrome Web Store build has its own ID (the store strips the dev "key"), so the helper accepts both.
STORE_EXT_ID=""
[ -f "$ROOT/extension/store-extension-id.txt" ] && STORE_EXT_ID="$(tr -d '[:space:]' < "$ROOT/extension/store-extension-id.txt")"

# Always rebuild, so re-running after a pull installs the current host rather than a stale dist.
echo "Building host..."
(cd "$ROOT" && npm run build:host)
[ -f "$ROOT/host/dist/host/src/main.js" ] || { echo "Error: host build did not produce host/dist/host/src/main.js." >&2; exit 1; }

mkdir -p "$PREFIX" "$MANIFEST_DIR"

# Host files (whole dist tree: main.js imports ../../shared/types.js relatively).
rm -rf "$PREFIX/host"
cp -R "$ROOT/host/dist" "$PREFIX/host"
# The host is CommonJS; this stops node from applying a package.json further up (e.g. a ~/package.json
# with "type": "module").
printf '{"type":"commonjs"}\n' > "$PREFIX/host/package.json"

# Launcher, config and manifest are written with node so paths with spaces/quotes stay safe.
"$NODE" -e '
const fs = require("fs");
const [tmpl, launcher, node, main, config, cfgPath, git, manifestPath, name, ...extIds] = process.argv.slice(1);
const q = (s) => "\x27" + s.replace(/\x27/g, "\x27\\\x27\x27") + "\x27";

fs.writeFileSync(
  launcher,
  fs.readFileSync(tmpl, "utf8").replace("@CONFIG@", () => q(config)).replace("@NODE@", () => q(node)).replace("@MAIN@", () => q(main)),
  { mode: 0o755 },
);
fs.chmodSync(launcher, 0o755);

let cfg = { roots: [], gitPath: git };
if (fs.existsSync(cfgPath)) {
  try { cfg = { ...JSON.parse(fs.readFileSync(cfgPath, "utf8")), gitPath: git }; }
  catch (e) { console.error("Warning: existing config.json is not valid JSON; recreating it."); }
}
if (!Array.isArray(cfg.roots)) cfg.roots = [];
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");

fs.writeFileSync(manifestPath, JSON.stringify({
  name,
  description: "BranchLens git helper",
  path: launcher,
  type: "stdio",
  allowed_origins: [...new Set(extIds.filter(Boolean))].map((id) => "chrome-extension://" + id + "/"),
}, null, 2) + "\n");
' "$HERE/launcher.sh.tmpl" "$PREFIX/launcher.sh" "$NODE" "$PREFIX/host/host/src/main.js" "$PREFIX/config.json" "$PREFIX/config.json" "$GIT" "$MANIFEST_DIR/$HOST_NAME.json" "$HOST_NAME" "$EXT_ID" "$STORE_EXT_ID"

cat <<MSG
Installed BranchLens native host.
  host:      $PREFIX/host
  launcher:  $PREFIX/launcher.sh
  config:    $PREFIX/config.json  (node: $NODE, git: $GIT)
  manifest:  $MANIFEST_DIR/$HOST_NAME.json

Next steps:
  1. Install BranchLens from the Chrome Web Store, or load \`extension/dist\` unpacked in chrome://extensions (enable Developer mode;
     run \`npm run build:ext\` first if extension/dist does not exist).
  2. Click the toolbar icon and add a root folder that contains your repositories.
MSG
