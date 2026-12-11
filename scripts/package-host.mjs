#!/usr/bin/env node
// Builds the prebuilt helper that install/get.sh downloads: release/branchlens-host.tar.gz, holding the
// compiled host tree (host/src/main.js, shared/...) at the archive root.
//
//   npm run package:host
//
// The release workflow attaches it to each GitHub release, so users can install the helper without a
// checkout, `npm install` or a build.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'host', 'dist');
const OUT_DIR = join(ROOT, 'release');

// Start from an empty dist so files from an older build never end up in the archive.
rmSync(DIST, { recursive: true, force: true });
execFileSync('npm', ['run', 'build:host'], { cwd: ROOT, stdio: 'inherit' });
if (!existsSync(join(DIST, 'host', 'src', 'main.js'))) throw new Error('host build did not produce host/dist/host/src/main.js');

mkdirSync(OUT_DIR, { recursive: true });
const archive = join(OUT_DIR, 'branchlens-host.tar.gz');
rmSync(archive, { force: true });
// COPYFILE_DISABLE keeps macOS tar from adding ._ resource-fork entries.
execFileSync('tar', ['-czf', archive, '-C', DIST, 'host', 'shared'], {
  stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' },
});

console.log(`\nWrote ${archive}`);
