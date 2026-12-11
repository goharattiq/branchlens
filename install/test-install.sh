#!/usr/bin/env bash
# Hermetic installer test: only ever installs under a mktemp dir, never the real
# ~/.branchlens or Chrome's NativeMessagingHosts directory.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PREFIX="$TMP/p dir"          # a space in the path on purpose
MANIFEST_DIR="$TMP/m"
MANIFEST="$MANIFEST_DIR/com.branchlens.host.json"
EXT_ID="$(tr -d '[:space:]' < "$ROOT/extension/extension-id.txt")"
STORE_EXT_ID="$(tr -d '[:space:]' < "$ROOT/extension/store-extension-id.txt")"

# Resolve node the same way the installer does.
NODE="$(zsh -lc 'command -v node' 2>/dev/null || command -v node)"

fail() { echo "FAIL: $*" >&2; exit 1; }
js() { "$NODE" -e "$@"; }

# Sends a framed hostInfo request to the launcher and checks the framed reply.
check_host_info() {
  local response
  response="$(js '
const { spawn } = require("child_process");
const child = spawn(process.argv[1], [], { stdio: ["pipe", "pipe", "inherit"] });
const body = Buffer.from(JSON.stringify({ id: 1, method: "hostInfo", params: {} }));
const head = Buffer.alloc(4); head.writeUInt32LE(body.length, 0);
child.stdin.write(Buffer.concat([head, body]));
let buf = Buffer.alloc(0);
const timer = setTimeout(() => { console.error("timeout waiting for response"); child.kill(); process.exit(1); }, 15000);
child.stdout.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  if (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    clearTimeout(timer);
    process.stdout.write(buf.subarray(4, 4 + buf.readUInt32LE(0)).toString("utf8"));
    child.kill();
  }
});
child.on("error", (e) => { console.error(e.message); process.exit(1); });
' "$1")" || fail "hostInfo round trip failed ($1)"
  echo "hostInfo response: $response"
  js '
const r = JSON.parse(process.argv[1]);
if (r.id !== 1 || !r.result || typeof r.result.gitVersion !== "string" || !r.result.gitVersion) {
  console.error("FAIL: bad hostInfo response"); process.exit(1);
}
' "$response"
}

run_install() { bash "$HERE/install.sh" --prefix "$PREFIX" --manifest-dir "$MANIFEST_DIR" >"$TMP/install.out" 2>&1 || { cat "$TMP/install.out" >&2; fail "install.sh exited non-zero"; }; }

# A package.json above the install prefix that makes .js files ES modules (like a stray ~/package.json
# with "type": "module") must not break the CommonJS host.
printf '{"type":"module"}\n' > "$TMP/package.json"

run_install
grep -q "Building host" "$TMP/install.out" || fail "installer did not build the host (it must rebuild on every run)"

[ -f "$MANIFEST" ] || fail "manifest not written at $MANIFEST"
js '
const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const [prefix, id, storeId] = process.argv.slice(2);
const assert = (c, msg) => { if (!c) { console.error("FAIL: " + msg); process.exit(1); } };
assert(m.name === "com.branchlens.host", "name: " + m.name);
assert(m.description === "BranchLens git helper", "description: " + m.description);
assert(m.type === "stdio", "type: " + m.type);
assert(m.path === prefix + "/launcher.sh", "path: " + m.path);
assert(Array.isArray(m.allowed_origins) && m.allowed_origins.length === 2, "allowed_origins length");
assert(m.allowed_origins[0] === "chrome-extension://" + id + "/", "allowed_origins[0]: " + m.allowed_origins[0]);
assert(m.allowed_origins[1] === "chrome-extension://" + storeId + "/", "allowed_origins[1]: " + m.allowed_origins[1]);
' "$MANIFEST" "$PREFIX" "$EXT_ID" "$STORE_EXT_ID"

[ -x "$PREFIX/launcher.sh" ] || fail "launcher.sh is not executable"
[ -f "$PREFIX/host/host/src/main.js" ] || fail "host/host/src/main.js not copied"
[ -f "$PREFIX/host/shared/types.js" ] || fail "host/shared/types.js not copied"
js '
const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
if (p.type !== "commonjs") { console.error("FAIL: host package.json type: " + p.type); process.exit(1); }
' "$PREFIX/host/package.json" || fail "host/package.json missing or not commonjs"

js '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const assert = (cond, msg) => { if (!cond) { console.error("FAIL: " + msg); process.exit(1); } };
assert(require("path").isAbsolute(c.gitPath), "gitPath not absolute: " + c.gitPath);
assert(Array.isArray(c.roots) && c.roots.length === 0, "roots should start empty");
' "$PREFIX/config.json"

# Framed hostInfo round trip through the launcher.
check_host_info "$PREFIX/launcher.sh"

# Re-running the installer keeps an existing roots value.
js '
const fs = require("fs"); const f = process.argv[1];
const c = JSON.parse(fs.readFileSync(f, "utf8"));
c.roots = ["/some/root"]; c.gitPath = "/stale/git";
fs.writeFileSync(f, JSON.stringify(c));
' "$PREFIX/config.json"
run_install
grep -q "Building host" "$TMP/install.out" || fail "re-running the installer did not rebuild the host"
js '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const assert = (cond, msg) => { if (!cond) { console.error("FAIL: " + msg); process.exit(1); } };
assert(JSON.stringify(c.roots) === JSON.stringify(["/some/root"]), "roots not preserved: " + JSON.stringify(c.roots));
assert(c.gitPath !== "/stale/git" && require("path").isAbsolute(c.gitPath), "gitPath not refreshed: " + c.gitPath);
' "$PREFIX/config.json"

# Node older than 18 is refused before anything is written.
mkdir -p "$TMP/old-node"
printf '#!/bin/sh\necho v16.20.2\n' > "$TMP/old-node/node"
chmod +x "$TMP/old-node/node"
if BRANCHLENS_INSTALL_NODE="$TMP/old-node/node" bash "$HERE/install.sh" --prefix "$TMP/old-prefix" --manifest-dir "$TMP/old-m" >"$TMP/old.out" 2>&1; then
  cat "$TMP/old.out" >&2; fail "installer accepted node v16"
fi
grep -q "Node.js 18" "$TMP/old.out" || { cat "$TMP/old.out" >&2; fail "no clear message for an old node"; }
[ ! -e "$TMP/old-m" ] && [ ! -e "$TMP/old-prefix" ] || fail "installer wrote files despite an old node"

# --- get.sh: the same install from a prebuilt archive, with no checkout or build --------------------------
(cd "$ROOT" && npm run package:host) >"$TMP/package.out" 2>&1 || { cat "$TMP/package.out" >&2; fail "npm run package:host failed"; }
mkdir -p "$TMP/a"
cp "$ROOT/release/branchlens-host.tar.gz" "$TMP/a/branchlens-host.tar.gz"
ARCHIVE_URL="file://$TMP/a/branchlens-host.tar.gz"

GET_PREFIX="$TMP/g dir"
GET_MANIFEST_DIR="$TMP/gm"
run_get() { BRANCHLENS_HOST_URL="$1" bash "$HERE/get.sh" --prefix "$GET_PREFIX" --manifest-dir "$GET_MANIFEST_DIR" >"$TMP/get.out" 2>&1; }

# Piped to bash, exactly as the setup screen's command runs it.
BRANCHLENS_HOST_URL="$ARCHIVE_URL" bash -s -- --prefix "$GET_PREFIX" --manifest-dir "$GET_MANIFEST_DIR" <"$HERE/get.sh" >"$TMP/get.out" 2>&1 \
  || { cat "$TMP/get.out" >&2; fail "get.sh exited non-zero"; }

[ -x "$GET_PREFIX/launcher.sh" ] || fail "get.sh: launcher.sh is not executable"
[ -f "$GET_PREFIX/host/host/src/main.js" ] || fail "get.sh: host/host/src/main.js not installed"
[ -f "$GET_PREFIX/host/shared/types.js" ] || fail "get.sh: host/shared/types.js not installed"

# get.sh carries its own copy of the extension IDs and the launcher text: both must match install.sh's output.
js '
const fs = require("fs");
const [a, b, aPrefix, bPrefix] = process.argv.slice(1);
const same = (file, what) => {
  const x = fs.readFileSync(a + "/" + file, "utf8").split(aPrefix).join("<prefix>");
  const y = fs.readFileSync(b + "/" + file, "utf8").split(bPrefix).join("<prefix>");
  if (x !== y) { console.error("FAIL: get.sh and install.sh write a different " + what + "\n--- install.sh\n" + x + "\n--- get.sh\n" + y); process.exit(1); }
};
same("launcher.sh", "launcher");
same("host/package.json", "host package.json");
const m = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const [ma, mb] = [m(process.argv[5]), m(process.argv[6])];
if (JSON.stringify(ma.allowed_origins) !== JSON.stringify(mb.allowed_origins)) { console.error("FAIL: get.sh allowed_origins differ: " + JSON.stringify(mb.allowed_origins)); process.exit(1); }
if (mb.path !== bPrefix + "/launcher.sh" || mb.name !== ma.name || mb.type !== ma.type) { console.error("FAIL: get.sh manifest: " + JSON.stringify(mb)); process.exit(1); }
' "$PREFIX" "$GET_PREFIX" "$PREFIX" "$GET_PREFIX" "$MANIFEST" "$GET_MANIFEST_DIR/com.branchlens.host.json"

check_host_info "$GET_PREFIX/launcher.sh"

# A failed download says so and leaves the installed helper and its config alone.
js '
const fs = require("fs"); const f = process.argv[1];
const c = JSON.parse(fs.readFileSync(f, "utf8")); c.roots = ["/kept/root"]; fs.writeFileSync(f, JSON.stringify(c));
' "$GET_PREFIX/config.json"
if run_get "file://$TMP/a/missing.tar.gz"; then cat "$TMP/get.out" >&2; fail "get.sh succeeded with a missing archive"; fi
grep -q "could not download" "$TMP/get.out" || { cat "$TMP/get.out" >&2; fail "no clear message for a failed download"; }
[ -f "$GET_PREFIX/host/host/src/main.js" ] || fail "a failed download removed the installed host"

# An archive that is not the helper is refused, again without touching the installed one.
mkdir -p "$TMP/bad" && echo hi > "$TMP/bad/readme" && tar -czf "$TMP/a/bad.tar.gz" -C "$TMP/bad" readme
if run_get "file://$TMP/a/bad.tar.gz"; then cat "$TMP/get.out" >&2; fail "get.sh accepted an archive without the host"; fi
[ -f "$GET_PREFIX/host/host/src/main.js" ] || fail "a bad archive removed the installed host"

# Re-running updates the host and keeps the configured roots.
run_get "$ARCHIVE_URL" || { cat "$TMP/get.out" >&2; fail "re-running get.sh failed"; }
js '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
if (JSON.stringify(c.roots) !== JSON.stringify(["/kept/root"])) { console.error("FAIL: get.sh did not keep roots: " + JSON.stringify(c.roots)); process.exit(1); }
' "$GET_PREFIX/config.json"

# Node older than 18 is refused before anything is downloaded or written.
if BRANCHLENS_INSTALL_NODE="$TMP/old-node/node" BRANCHLENS_HOST_URL="$ARCHIVE_URL" bash "$HERE/get.sh" --prefix "$TMP/old-get" --manifest-dir "$TMP/old-gm" >"$TMP/old-get.out" 2>&1; then
  cat "$TMP/old-get.out" >&2; fail "get.sh accepted node v16"
fi
grep -q "Node.js 18" "$TMP/old-get.out" || { cat "$TMP/old-get.out" >&2; fail "get.sh: no clear message for an old node"; }
[ ! -e "$TMP/old-gm" ] && [ ! -e "$TMP/old-get" ] || fail "get.sh wrote files despite an old node"

echo "PASS: install tests"
