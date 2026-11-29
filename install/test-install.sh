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
RESPONSE="$(js '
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
' "$PREFIX/launcher.sh")" || fail "hostInfo round trip failed"
echo "hostInfo response: $RESPONSE"
js '
const r = JSON.parse(process.argv[1]);
if (r.id !== 1 || !r.result || typeof r.result.gitVersion !== "string" || !r.result.gitVersion) {
  console.error("FAIL: bad hostInfo response"); process.exit(1);
}
' "$RESPONSE"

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

echo "PASS: install tests"
