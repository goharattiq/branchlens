#!/usr/bin/env node
// Read-only cross-check of the host against plain git on a real repository.
//
//   node scripts/check-real-repo.mjs <repoPath> [base] [--root DIR]
//
// Runs the built host (host/dist) against a temporary config whose only root is DIR (default: the
// repo's parent folder), asks it for discoverRepos / listBranches / compareSummary, and compares the
// file count and +/- totals with `git diff --shortstat <base>...HEAD`.
// Only read-only git commands are used: this script never fetches, checks out or writes in the repo.
// `base` defaults to the repo's origin/HEAD target as reported by the host.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST_MAIN = join(ROOT, 'host', 'dist', 'host', 'src', 'main.js');

const argv = process.argv.slice(2);
let rootArg;
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--root') rootArg = argv[++i];
  else positional.push(argv[i]);
}
const [repoArg, baseArg] = positional;
if (!repoArg) {
  console.error('Usage: check-real-repo.mjs <repoPath> [base] [--root DIR]');
  process.exit(2);
}
const repoPath = realpathSync(resolve(repoArg));
const root = realpathSync(resolve(rootArg ?? dirname(repoPath)));

const gitRead = (...args) => execFileSync('git', ['-C', repoPath, ...args], { encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });

const tmp = mkdtempSync(join(tmpdir(), 'lbr-real-'));
const configFile = join(tmp, 'config.json');
writeFileSync(configFile, JSON.stringify({ roots: [root], gitPath: 'git' }));

const host = spawn('node', [HOST_MAIN], { env: { ...process.env, BRANCHLENS_CONFIG: configFile }, stdio: ['pipe', 'pipe', 'inherit'] });
let buf = Buffer.alloc(0);
const waiting = new Map();
host.stdout.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const len = buf.readUInt32LE(0);
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'));
    buf = buf.subarray(4 + len);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  }
});
let nextId = 1;
function call(method, params = {}) {
  const id = nextId++;
  const payload = Buffer.from(JSON.stringify({ id, method, params }), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  return new Promise((res, rej) => {
    waiting.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.code} ${m.error.message}`)) : res(m.result)));
    host.stdin.write(Buffer.concat([header, payload]));
  });
}

let ok = false;
try {
  const repos = await call('discoverRepos');
  const repo = repos.find((r) => r.path === repoPath || realpathSync(r.path) === repoPath);
  if (!repo) throw new Error(`host did not discover ${repoPath} under ${root} (found ${repos.length} repos)`);
  console.log(`discoverRepos: ${repos.length} repos under ${root}; ${repo.displayName} found once, worktrees folded: ${repo.worktrees.length}`);
  const dupes = repos.filter((r) => r.id === repo.id).length;
  if (dupes !== 1) throw new Error(`repo listed ${dupes} times`);

  const list = await call('listBranches', { repo: repo.id });
  const compare = list.current ?? 'HEAD';
  const base = baseArg ?? list.originHead;
  if (!base) throw new Error('no base given and origin/HEAD is not set');
  console.log(`listBranches: ${list.branches.length} refs, current=${list.current}, originHead=${list.originHead}`);
  console.log(`compare: ${base} <- ${compare}`);

  const s = await call('compareSummary', { repo: repo.id, base, compare });
  const hostFiles = s.files.length;
  const hostAdd = s.files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const hostDel = s.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  console.log(`host:   ${s.commits.length} commits, ${hostFiles} files, +${hostAdd} -${hostDel}`);

  const stat = gitRead('diff', '--shortstat', `${base}...${compare === 'HEAD' ? 'HEAD' : compare}`).trim();
  const m = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(stat);
  const gitFiles = Number(m?.[1] ?? 0), gitAdd = Number(m?.[2] ?? 0), gitDel = Number(m?.[3] ?? 0);
  const gitCommits = Number(gitRead('rev-list', '--count', `${base}..${compare}`).trim());
  console.log(`git:    ${gitCommits} commits, ${gitFiles} files, +${gitAdd} -${gitDel}   (${stat || 'no changes'})`);

  ok = hostFiles === gitFiles && hostAdd === gitAdd && hostDel === gitDel && s.commits.length === gitCommits;
  console.log(ok ? 'PASS  host matches git diff --shortstat' : 'FAIL  host disagrees with git');
} catch (e) {
  console.error(`FAIL  ${e instanceof Error ? e.message : e}`);
} finally {
  host.stdin.end();
  host.kill();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
