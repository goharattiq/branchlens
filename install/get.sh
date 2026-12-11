#!/usr/bin/env bash
# Installs the BranchLens native messaging host (macOS + Google Chrome) from a prebuilt release, with no
# checkout, `npm install` or build:
#
#   curl -fsSL https://raw.githubusercontent.com/goharattiq/branchlens/main/install/get.sh | bash
#
#   get.sh [--prefix DIR] [--manifest-dir DIR]
# BRANCHLENS_VERSION=v1.2.0         installs that release instead of the latest one.
# BRANCHLENS_HOST_URL=URL           downloads the host archive from URL instead (the tests use a file:// URL).
# BRANCHLENS_INSTALL_NODE=/path/to/node uses that node instead of the one your login shell finds.
#
# install.sh does the same from a checkout (it builds the host itself); keep the two in step.
set -euo pipefail

# Everything runs from main, called on the last line, so a download cut off halfway runs nothing.
main() {
  local HOST_NAME="com.branchlens.host"
  local REPO_URL="https://github.com/goharattiq/branchlens"
  local ARCHIVE="branchlens-host.tar.gz"
  # The unpacked dev build (extension/extension-id.txt) and the Chrome Web Store build
  # (extension/store-extension-id.txt). The installer test checks these against those files.
  local EXT_ID="dblpaimabafeheimpikflddiefimeoga"
  local STORE_EXT_ID="enobchglodcjghanmmhdlgdapefdgklb"

  local PREFIX="$HOME/.branchlens"
  local MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"

  usage() { echo "Usage: get.sh [--prefix DIR] [--manifest-dir DIR]" >&2; }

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

  local NODE NODE_VERSION NODE_MAJOR GIT GIT_VERSION GIT_NUMS GIT_MAJOR GIT_MINOR
  if [ -n "${BRANCHLENS_INSTALL_NODE:-}" ]; then
    NODE="$BRANCHLENS_INSTALL_NODE"
  else
    NODE="$(resolve node)" || { echo "Error: node was not found. Install Node.js 18+ (https://nodejs.org) and re-run." >&2; exit 1; }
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

  local URL="${BRANCHLENS_HOST_URL:-}"
  if [ -z "$URL" ]; then
    if [ -n "${BRANCHLENS_VERSION:-}" ]; then
      URL="$REPO_URL/releases/download/$BRANCHLENS_VERSION/$ARCHIVE"
    else
      URL="$REPO_URL/releases/latest/download/$ARCHIVE"
    fi
  fi

  # Download and unpack into a scratch directory first, so a failed download leaves any installed host alone.
  local WORK
  WORK="$(mktemp -d)"
  trap "rm -rf '$WORK'" EXIT
  echo "Downloading the BranchLens helper..."
  curl -fsSL --retry 2 -o "$WORK/$ARCHIVE" "$URL" \
    || { echo "Error: could not download $URL. Check your connection and re-run." >&2; exit 1; }
  mkdir "$WORK/host"
  tar -xzf "$WORK/$ARCHIVE" -C "$WORK/host" \
    || { echo "Error: the downloaded helper archive could not be unpacked." >&2; exit 1; }
  [ -f "$WORK/host/host/src/main.js" ] || { echo "Error: the downloaded helper archive has no host/src/main.js." >&2; exit 1; }

  mkdir -p "$PREFIX" "$MANIFEST_DIR"

  # Host files (the whole build tree: main.js imports ../../shared/types.js relatively).
  rm -rf "$PREFIX/host"
  mv "$WORK/host" "$PREFIX/host"
  # The host is CommonJS; this stops node from applying a package.json further up (e.g. a ~/package.json
  # with "type": "module").
  printf '{"type":"commonjs"}\n' > "$PREFIX/host/package.json"

  # Launcher, config and manifest are written with node so paths with spaces/quotes stay safe.
  # The launcher text matches install/launcher.sh.tmpl.
  "$NODE" -e '
const fs = require("fs");
const [launcher, node, main, cfgPath, git, manifestPath, name, ...extIds] = process.argv.slice(1);
const q = (s) => "\x27" + s.replace(/\x27/g, "\x27\\\x27\x27") + "\x27";

fs.writeFileSync(launcher, [
  "#!/bin/sh",
  "# Generated by install.sh -- Chrome starts this as the native messaging host.",
  "# Chrome passes the calling extension origin as an argument; the host ignores it.",
  "BRANCHLENS_CONFIG=" + q(cfgPath),
  "export BRANCHLENS_CONFIG",
  "exec " + q(node) + " " + q(main) + " \"$@\"",
  "",
].join("\n"), { mode: 0o755 });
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
' "$PREFIX/launcher.sh" "$NODE" "$PREFIX/host/host/src/main.js" "$PREFIX/config.json" "$GIT" "$MANIFEST_DIR/$HOST_NAME.json" "$HOST_NAME" "$EXT_ID" "$STORE_EXT_ID"

  cat <<MSG
Installed the BranchLens helper.
  host:      $PREFIX/host
  launcher:  $PREFIX/launcher.sh
  config:    $PREFIX/config.json  (node: $NODE, git: $GIT)
  manifest:  $MANIFEST_DIR/$HOST_NAME.json

Go back to the BranchLens tab in Chrome: it connects by itself.
To update the helper later, run the same command again.
MSG
}

main "$@"
