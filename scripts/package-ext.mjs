#!/usr/bin/env node
// Builds the Chrome Web Store upload: release/branchlens-<version>.zip, with manifest.json at the zip root.
//
//   npm run package
//
// The dev "key" is removed from the packaged manifest only: the store assigns the item's ID from its own key
// and does not accept a "key" field in an upload. extension/manifest.json keeps it, so unpacked builds keep a
// fixed ID for the native host's allowed_origins.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'extension', 'dist');
const OUT_DIR = join(ROOT, 'release');
const STAGE = join(OUT_DIR, 'stage');

execFileSync('npm', ['run', 'build:ext'], { cwd: ROOT, stdio: 'inherit' });

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });
cpSync(DIST, STAGE, { recursive: true });

const manifestPath = join(STAGE, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
delete manifest.key;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

for (const icon of Object.values(manifest.icons ?? {})) {
  if (!existsSync(join(STAGE, icon))) throw new Error(`manifest icon ${icon} is missing from the build`);
}

const zip = join(OUT_DIR, `branchlens-${manifest.version}.zip`);
rmSync(zip, { force: true });
// -X drops macOS extended attributes; run inside STAGE so manifest.json sits at the zip root.
execFileSync('zip', ['-r', '-X', '-q', zip, '.', '-x', '.DS_Store', '*/.DS_Store'], { cwd: STAGE, stdio: 'inherit' });
rmSync(STAGE, { recursive: true, force: true });

console.log(`\nWrote ${zip}`);
