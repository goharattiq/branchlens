#!/usr/bin/env node
// End-to-end check: loads the built extension (extension/dist) into a throw-away Chromium profile,
// installs the native host into that profile only, and drives the Review page against a demo repo.
//
//   npm run build && npm run test:e2e
//
// Env: KEEP=1 keeps the temp dir; BRANCHLENS_E2E_SCREENSHOT=<file> overrides where the Files-tab screenshot goes
// (default: <os tmpdir>/branchlens-e2e-files-tab.png, outside the cleaned-up temp dir);
// BRANCHLENS_E2E_SHOTS=<dir> also writes the README screenshots there (npm run screenshots).
// Never touches the real Chrome profile or ~/.branchlens.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = join(ROOT, 'extension', 'dist');
const EXT_ID = readFileSync(join(ROOT, 'extension', 'extension-id.txt'), 'utf8').trim();
const REVIEW = `chrome-extension://${EXT_ID}/review.html`;
const SHOT = process.env.BRANCHLENS_E2E_SCREENSHOT ?? join(tmpdir(), 'branchlens-e2e-files-tab.png');
const SHOTS_DIR = process.env.BRANCHLENS_E2E_SHOTS ? resolve(process.env.BRANCHLENS_E2E_SHOTS) : null;
const TIMEOUT = 20_000;

// ---------------------------------------------------------------- environment

function findChromium() {
  if (process.env.BRANCHLENS_CHROMIUM) return process.env.BRANCHLENS_CHROMIUM;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const dirs = existsSync(cache)
    ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    : [];
  for (const d of dirs) {
    const base = join(cache, d);
    for (const arch of readdirSync(base).filter((n) => n.startsWith('chrome-mac'))) {
      for (const app of ['Google Chrome for Testing', 'Chromium']) {
        const exe = join(base, arch, `${app}.app`, 'Contents', 'MacOS', app);
        if (existsSync(exe)) return exe;
      }
    }
  }
  return null;
}

const SYSTEM_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/**
 * Starts a browser with the built extension loaded and returns its context.
 *
 * Playwright's cached Chromium still honours --load-extension. Branded Chrome (137+) ignores that
 * switch, so with only the installed Google Chrome the extension is loaded the supported way: over a
 * --remote-debugging-pipe with --enable-unsafe-extension-debugging, via CDP Extensions.loadUnpacked,
 * and Playwright then attaches over a debugging port.
 */
async function launchWithExtension(profile) {
  const cached = findChromium();
  if (cached) {
    console.log(`Chromium: ${cached}`);
    const ctx = await chromium.launchPersistentContext(profile, {
      executablePath: cached,
      headless: false,
      viewport: { width: 1400, height: 900 },
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--headless=new', `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
    });
    return { context: ctx, close: () => ctx.close() };
  }
  if (!existsSync(SYSTEM_CHROME)) {
    throw new Error('No Chromium found: install Google Chrome, or set BRANCHLENS_CHROMIUM / cache one with Playwright.');
  }
  console.log(`Chrome (CDP extension loading): ${SYSTEM_CHROME}`);
  mkdirSync(profile, { recursive: true });
  const proc = spawn(SYSTEM_CHROME, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--remote-debugging-port=0',
    '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const toChrome = proc.stdio[3];
  const fromChrome = proc.stdio[4];
  let buf = '';
  const pending = new Map();
  fromChrome.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\0'); i >= 0; i = buf.indexOf('\0')) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 0;
  const cdp = (method, params = {}) => new Promise((res) => {
    const id = ++nextId;
    pending.set(id, res);
    toChrome.write(`${JSON.stringify({ id, method, params })}\0`);
  });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let t = 0; !existsSync(portFile) && t < 100; t++) await new Promise((r) => setTimeout(r, 100));
  const loaded = await cdp('Extensions.loadUnpacked', { path: EXT_DIR });
  if (loaded.error) throw new Error(`Extensions.loadUnpacked failed: ${loaded.error.message}`);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const ctx = browser.contexts()[0];
  return {
    context: ctx,
    close: async () => {
      await browser.close().catch(() => {});
      // Wait for Chrome to exit so it is not still writing the profile while the temp dir is removed.
      const exited = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    },
  };
}

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'E2E', GIT_AUTHOR_EMAIL: 'e2e@example.com',
  GIT_COMMITTER_NAME: 'E2E', GIT_COMMITTER_EMAIL: 'e2e@example.com',
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' });

// ---------------------------------------------------------------- tiny check runner

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ''}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${String(e instanceof Error ? e.message : e).split('\n').join('\n      ')}`);
  }
}
function expect(cond, message) {
  if (!cond) throw new Error(message);
}
function expectEq(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// ---------------------------------------------------------------- main

for (const [what, file] of [['extension/dist', join(EXT_DIR, 'manifest.json')], ['host/dist', join(ROOT, 'host', 'dist', 'host', 'src', 'main.js')]]) {
  if (!existsSync(file)) {
    console.error(`${what} is missing (${file}): run \`npm run build\` first.`);
    process.exit(2);
  }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'branchlens-e2e-')));
let context;
let closeBrowser = null;
let exitCode = 1;
let cleanup_ = null;
let signalExit = null;
/** Idempotent; every caller awaits the same run, so an early process.exit can't skip the rm. */
function cleanup() {
  cleanup_ ??= (async () => {
    await (closeBrowser ? closeBrowser() : context?.close())?.catch?.(() => {});
    if (process.env.KEEP === '1') console.log(`KEEP=1: temp dir kept at ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  })();
  return cleanup_;
}
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sig, () => { signalExit = code; void cleanup().finally(() => process.exit(code)); });
}
try {
  const projects = join(tmp, 'projects');
  const profile = join(tmp, 'profile');
  const prefix = join(tmp, 'host-prefix');
  mkdirSync(projects, { recursive: true });

  // Demo repo (+ a second repo whose remote cannot be reached, for the Fetch error check).
  execFileSync('bash', [join(ROOT, 'scripts', 'make-demo-repo.sh'), projects], { stdio: 'inherit' });
  const demo = join(projects, 'demo');
  const second = join(projects, 'second');
  mkdirSync(second);
  git(second, 'init', '-q', '-b', 'main');
  writeFileSync(join(second, 'a.txt'), 'one\n');
  git(second, 'add', '-A'); git(second, 'commit', '-q', '-m', 'init');
  git(second, 'checkout', '-q', '-b', 'feat');
  writeFileSync(join(second, 'a.txt'), 'one\ntwo\n');
  git(second, 'commit', '-qam', 'second change');
  git(second, 'branch', 'alt', 'main');
  git(second, 'remote', 'add', 'origin', join(tmp, 'does-not-exist.git'));

  // Install the native host into the throw-away profile only.
  const manifestDir = join(profile, 'NativeMessagingHosts');
  execFileSync('bash', [join(ROOT, 'install', 'install.sh'), '--prefix', prefix, '--manifest-dir', manifestDir], { stdio: 'pipe' });
  const cfgPath = join(prefix, 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  writeFileSync(cfgPath, JSON.stringify({ ...cfg, roots: [projects] }, null, 2) + '\n');

  git(demo, 'branch', 'release', 'develop~1'); // a non-default base for the restore check

  // Showcase repo for the newer features: whitespace-only and mixed edits, a one-word change, a long
  // line, a file with three separate hunks, and enough files that the tree's last rows sit at the
  // bottom of the window (where the old ⋯ menu was clipped). Its remote names a GitHub repo.
  const showcase = join(projects, 'showcase');
  mkdirSync(join(showcase, 'src'), { recursive: true });
  mkdirSync(join(showcase, 'data'), { recursive: true });
  git(showcase, 'init', '-q', '-b', 'main');
  git(showcase, 'remote', 'add', 'origin', 'https://github.com/acme/showcase.git');
  const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n') + '\n';
  writeFileSync(join(showcase, 'src', 'format.js'), lines(8, (i) => `const v${i} = ${i};`));
  writeFileSync(join(showcase, 'src', 'mixed.js'), 'function add(a, b) {\nreturn a + b;\n}\n');
  writeFileSync(join(showcase, 'src', 'words.js'), 'export const greeting = "hello world";\nexport const answer = 42;\n');
  writeFileSync(join(showcase, 'src', 'long.js'), `export const long = "${'x'.repeat(300)}";\n`);
  writeFileSync(join(showcase, 'guide.md'), lines(60, (i) => `Guide line ${i}.`));
  for (let i = 1; i <= 25; i++) writeFileSync(join(showcase, 'data', `f${String(i).padStart(2, '0')}.txt`), `row ${i}\n`);
  git(showcase, 'add', '-A'); git(showcase, 'commit', '-q', '-m', 'init');
  git(showcase, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(showcase, 'src', 'format.js'), lines(8, (i) => `    const v${i} = ${i};`));
  writeFileSync(join(showcase, 'src', 'mixed.js'), 'function add(a, b) {\n  return a + b + 0;\n}\n');
  writeFileSync(join(showcase, 'src', 'words.js'), 'export const greeting = "hello there";\nexport const answer = 42;\n');
  writeFileSync(join(showcase, 'src', 'long.js'), `export const long = "${'y'.repeat(300)}";\n`);
  writeFileSync(join(showcase, 'guide.md'), lines(60, (i) => ([5, 30, 55].includes(i) ? `Guide line ${i}, revised.` : `Guide line ${i}.`)));
  for (let i = 1; i <= 25; i++) writeFileSync(join(showcase, 'data', `f${String(i).padStart(2, '0')}.txt`), `row ${i} changed\n`);
  // Leftovers for the Pre-flight view: 3 errors, 1 warning, 1 note in 4 files.
  mkdirSync(join(showcase, 'test'), { recursive: true });
  writeFileSync(join(showcase, 'src', 'debug.js'), "export function load(id) {\n  console.log('loading', id);\n  // TODO: cache this\n  return fetch(`/api/${id}`);\n}\n");
  writeFileSync(join(showcase, 'test', 'load.test.js'), "it.only('loads', () => {});\n");
  writeFileSync(join(showcase, 'src', 'config.js'), `export const GITHUB_TOKEN = "ghp_${'A1b2C3d4E5'.repeat(4)}";\n`);
  writeFileSync(join(showcase, 'merge-notes.txt'), 'kept both\n<<<<<<< HEAD\nours\n');
  git(showcase, 'add', '-A'); git(showcase, 'commit', '-q', '-m', 'Showcase changes');

  const launched = await launchWithExtension(profile);
  context = launched.context;
  closeBrowser = launched.close;
  const ours = () => context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${EXT_ID}/`));
  for (let t = 0; !ours() && t < 100; t++) await new Promise((r) => setTimeout(r, 100));
  expect(ours(), `extension service worker never started (workers: ${context.serviceWorkers().map((w) => w.url()).join(', ')})`);

  const page = await context.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const card = (path) => page.locator(`.diff-card[data-path=${JSON.stringify(path)}]`);
  const picker = (label) => page.locator(`.picker-button[aria-label^="${label}:"]`);
  const waitLoaded = async () => {
    await page.locator('.header-summary').waitFor();
    await page.locator('.files-tab .diff-card').first().waitFor();
  };
  const open = async (query = '') => {
    await page.goto(`${REVIEW}${query}`);
    await waitLoaded();
  };
  const reload = async () => { await page.reload(); await waitLoaded(); };
  const chooseFromPicker = async (label, optionText) => {
    await picker(label).click();
    await page.locator('.picker-option', { has: page.getByText(optionText, { exact: true }) }).first().click();
  };

  // Expected numbers come from git itself.
  const shortstat = git(demo, 'diff', '--shortstat', 'develop...feature');
  const m = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(shortstat);
  const exp = { files: Number(m[1]), add: Number(m[2] ?? 0), del: Number(m[3] ?? 0) };
  exp.commits = Number(git(demo, 'rev-list', '--count', 'develop..feature').trim());

  await open();

  await check('1. repo appears once (worktree folded)', async () => {
    await picker('Repo').click();
    const labels = await page.locator('.picker-option-label').allTextContents();
    await page.keyboard.press('Escape');
    expectEq(labels.sort(), ['demo', 'second', 'showcase'], 'repo picker entries');
    const wt = git(demo, 'worktree', 'list').trim().split('\n').length;
    expectEq(wt, 2, 'worktrees on disk');
  });

  await check('2. defaults pick feature vs develop', async () => {
    expectEq(await picker('Repo').getAttribute('aria-label'), 'Repo: demo', 'repo');
    expectEq(await picker('Base').getAttribute('aria-label'), 'Base: develop', 'base');
    expectEq(await picker('Compare').getAttribute('aria-label'), 'Compare: feature', 'compare');
  });

  await check('3. summary counts match git diff --shortstat develop...feature', async () => {
    const want = `${exp.commits} commits · ${exp.files} files changed · +${exp.add} −${exp.del}`;
    expectEq((await page.locator('.header-summary').textContent()).trim(), want, 'summary line');
    expectEq(await page.locator('.files-tab .diff-card').count(), exp.files, 'file cards');
    mkdirSync(dirname(SHOT), { recursive: true });
    await page.screenshot({ path: SHOT });
    return want;
  });

  await check('4. lockfile greyed + collapsed', async () => {
    const c = card('package-lock.json');
    expectEq(await c.getAttribute('data-skipped'), 'true', 'card skipped');
    expectEq(await c.getAttribute('data-expanded'), 'false', 'card expanded');
    expectEq(await page.locator('.tree-file[data-path="package-lock.json"]').getAttribute('data-skipped'), 'true', 'tree row skipped');
    expect((await c.textContent()).includes('Skipped by rule'), 'skip note missing');
    // Non-skipped files are expanded and their diff body loads.
    expectEq(await card('src/app.js').getAttribute('data-expanded'), 'true', 'src/app.js expanded');
  });

  const UNI = 'dir with space/ünï "q".txt';
  await check('5. unicode path renders and the filter finds it', async () => {
    const paths = (await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-path'))))
      .map((p) => p.normalize('NFC'));
    expect(paths.includes(UNI), `unicode path not rendered; cards: ${JSON.stringify(paths)}`);
    await page.getByLabel('Filter files').fill('ünï');
    await page.waitForFunction(() => document.querySelectorAll('.diff-card').length === 1);
    const only = (await page.locator('.diff-card').first().getAttribute('data-path')).normalize('NFC');
    expectEq(only, UNI, 'filtered card');
    await page.getByLabel('Filter files').fill('');
    await page.waitForFunction((n) => document.querySelectorAll('.diff-card').length === n, exp.files);
  });

  await check('6. rename shows old → new', async () => {
    expectEq((await card('new-name.txt').locator('.diff-card-title').textContent()).trim(), 'old-name.txt → new-name.txt', 'card title');
    expectEq((await page.locator('.tree-file[data-path="new-name.txt"] .tree-name').textContent()).trim(), 'old-name.txt → new-name.txt', 'tree label');
  });

  await check('7. split/unified toggle persists across reload', async () => {
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.diff-toolbar-button.active')?.getAttribute('aria-label') === 'Split');
    // Wait for the write to reach storage before reloading.
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.diffMode === 'split');
    await reload();
    expectEq(await page.getByRole('button', { name: 'Split', exact: true }).getAttribute('aria-pressed'), 'true', 'split pressed after reload');
    await page.getByRole('button', { name: 'Unified', exact: true }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.diffMode === 'unified');
  });

  const viewedBox = (path) => card(path).locator('input[type=checkbox]');
  await check('8. Viewed survives reload; new commit clears it with "changed since viewed"', async () => {
    await viewedBox('src/app.js').check();
    await page.waitForFunction(async () => Object.keys((await chrome.storage.local.get('viewed')).viewed ?? {}).length === 1);
    await reload();
    expect(await viewedBox('src/app.js').isChecked(), 'tick lost after reload');
    expectEq(await card('src/app.js').getAttribute('data-expanded'), 'false', 'viewed card collapsed');
    expect((await page.locator('.header-progress').textContent()).includes(`1/${exp.files - 1} viewed`), 'progress counter');

    writeFileSync(join(demo, 'src', 'app.js'), 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nmodule.exports = { a, b, c, d };\n');
    git(demo, 'commit', '-qam', 'Export d from app.js');
    await reload();
    expect(!(await viewedBox('src/app.js').isChecked()), 'tick should be cleared after a new commit');
    expect((await card('src/app.js').textContent()).includes('changed since viewed'), '"changed since viewed" tag missing');
    expectEq(await card('src/app.js').getAttribute('data-expanded'), 'true', 'card re-expanded');
  });

  await check('9. clicking the merge commit shows only conflict.txt', async () => {
    await page.getByRole('tab', { name: /^Commits/ }).click();
    const row = (subject) => page.locator('.commit-row', { has: page.locator('.commit-subject', { hasText: subject }) });
    expect(await row('Merge develop into feature').locator('.card-tag').count() === 1, 'merge tag missing');
    await row('Merge develop into feature').locator('.commit-subject').click();
    await page.locator('.selection-banner').waitFor();
    expect((await page.locator('.selection-banner').textContent()).includes('while merging'), 'merge banner text');
    await page.locator('.files-tab .diff-card').first().waitFor();
    const paths = await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-path')));
    expectEq(paths, ['conflict.txt'], 'merge view files');
  });

  await check('10. shift-click across the merge shows the range-stop hint', async () => {
    const row = (subject) => page.locator('.commit-row', { has: page.locator('.commit-subject', { hasText: subject }) });
    await page.getByRole('tab', { name: /^Commits/ }).click();
    await row('Export d from app.js').locator('.commit-subject').click();
    await page.locator('.selection-banner').waitFor();
    await page.getByRole('tab', { name: /^Commits/ }).click();
    await row('Change conflict.txt on feature').locator('.commit-subject').click({ modifiers: ['Shift'] });
    // Export d + Export c are above the merge, so the range stops there: Files tab, 2 commits, hint under the banner.
    const hint = page.locator('.selection-hint, .commit-hint');
    await hint.first().waitFor();
    expect((await hint.first().textContent()).includes('Ranges stop at merges'), `hint text: ${await hint.first().textContent()}`);
    expect((await page.locator('.selection-banner').textContent()).includes('2 commits'), 'range should stop before the merge (2 commits)');
    await page.locator('.files-tab .diff-card').first().waitFor();
    const paths = await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-path')));
    expectEq(paths, ['src/app.js'], 'range files');
  });

  await check('11. j / k / v keyboard shortcuts work', async () => {
    await open('?tab=files');
    // Cards follow the tree's order (folders first), so read the first two from the page.
    const [first, second] = await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-path')));
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('j');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, first);
    await page.keyboard.press('j');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, second);
    await page.keyboard.press('k');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, first);
    expect(!(await viewedBox(first).isChecked()), 'precondition: not viewed');
    await page.keyboard.press('v');
    await page.waitForFunction((p) => document.querySelector(`.diff-card[data-path="${CSS.escape(p)}"] input[type=checkbox]`).checked, first);
    await page.keyboard.press('v');
    await page.waitForFunction((p) => !document.querySelector(`.diff-card[data-path="${CSS.escape(p)}"] input[type=checkbox]`).checked, first);
  });

  // Clicks Fetch and waits for the whole busy cycle: the label goes to "Fetching…" (button disabled) and back.
  const fetchAndSettle = async () => {
    const btn = page.getByRole('button', { name: /Fetch/ });
    await page.evaluate(() => {
      window.__fetching = false;
      new MutationObserver(() => {
        if ([...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Fetching…' && b.disabled)) window.__fetching = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await btn.click();
    await page.waitForFunction(() => window.__fetching === true);
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find((x) => /^Fetch/.test(x.getAttribute('aria-label') ?? ''));
      return b && !b.disabled && b.getAttribute('aria-label') === 'Fetch';
    });
  };

  await check('12. Fetch failure shows git\'s error text (unreachable remote); no-remote fetch is a quiet no-op', async () => {
    // The demo repo has no remote: git fetch succeeds silently, so there is nothing to show.
    await fetchAndSettle();
    expectEq(await page.locator('.notice-error').count(), 0, 'error notices after fetch with no remote');
    // A repo whose remote cannot be reached surfaces git's own message.
    await chooseFromPicker('Repo', 'second');
    await page.locator('.header-summary').waitFor();
    await fetchAndSettle();
    const alert = page.locator('.notice-error[role=alert]');
    await alert.waitFor();
    const text = await alert.textContent();
    expect(/Fetch failed:/.test(text) && /fatal|does not appear to be a git repository|could not read/i.test(text), `alert text: ${text}`);
    expect(text.includes('Try running git fetch in a terminal.'), `terminal hint missing: ${text}`);
    return text.trim().slice(0, 100);
  });

  await check('13. switching repos and back restores each repo\'s chosen (non-default) branches', async () => {
    const expectLabels = async (what, base, compare) => {
      try {
        await page.waitForFunction(([b, c]) => {
          const label = (n) => document.querySelector(`.picker-button[aria-label^="${n}:"]`)?.getAttribute('aria-label');
          return label('Base') === `Base: ${b}` && label('Compare') === `Compare: ${c}`;
        }, [base, compare], { timeout: 8000 });
      } catch {
        const got = await page.locator('.picker-button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
        throw new Error(`${what}: expected Base: ${base} / Compare: ${compare}, got ${JSON.stringify(got)}`);
      }
    };
    // Currently in "second" (defaults main <- feat). Choose a non-default compare.
    await expectLabels('second defaults', 'main', 'feat');
    await chooseFromPicker('Compare', 'alt');
    await expectLabels('second after choosing', 'main', 'alt');
    // In demo choose a non-default base and compare (defaults would be develop <- feature).
    await chooseFromPicker('Repo', 'demo');
    await expectLabels('demo defaults', 'develop', 'feature');
    await chooseFromPicker('Base', 'release');
    await chooseFromPicker('Compare', 'develop');
    await expectLabels('demo after choosing', 'release', 'develop');
    await page.locator('.header-summary').waitFor();
    // Away and back: each repo shows what was chosen there, not the defaults.
    await chooseFromPicker('Repo', 'second');
    await expectLabels('second restored', 'main', 'alt');
    await chooseFromPicker('Repo', 'demo');
    await expectLabels('demo restored', 'release', 'develop');
    // A fresh page load without URL state reopens the last repo with its chosen branches.
    await page.goto(REVIEW);
    await expectLabels('fresh load', 'release', 'develop');
  });

  await check('14. theme switch forces light or dark over the system scheme and survives a reload', async () => {
    const state = () => page.evaluate(() => ({
      attr: document.documentElement.dataset.theme ?? null,
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    const DARK = 'rgb(13, 17, 23)';
    const LIGHT = 'rgb(255, 255, 255)';
    await page.emulateMedia({ colorScheme: 'light' });
    await open('?tab=files');
    expectEq((await state()).bg, LIGHT, 'system light background');
    await page.getByRole('radio', { name: 'Dark theme' }).click();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: 'dark', bg: DARK }), 'forced dark under a light system');
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.theme === 'dark');
    await reload();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: 'dark', bg: DARK }), 'dark after reload');
    expectEq((await page.evaluate(async () => (await chrome.storage.local.get('prefs')).prefs)).diffMode, 'unified', 'diff layout preference kept');
    // Settings cards start closed; the hash opens Appearance.
    await page.goto(REVIEW.replace('review.html', 'options.html#appearance'));
    await page.getByRole('radio', { name: 'Dark', exact: true }).waitFor();
    expectEq((await state()).bg, DARK, 'options page follows');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('radio', { name: 'Light', exact: true }).click();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: 'light', bg: LIGHT }), 'forced light under a dark system');
    await page.getByRole('radio', { name: 'System', exact: true }).click();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: null, bg: DARK }), 'system follows the dark scheme again');
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.theme === 'system');
    await page.emulateMedia({ colorScheme: null });
  });

  // ------------------------------------------------------------ features added with the design refresh

  const SHOWCASE_FILES = 34; // format, mixed, words, long, guide, 25 data files + 4 files with leftovers
  const prefs = () => page.evaluate(async () => (await chrome.storage.local.get('prefs')).prefs ?? {});
  const openShowcase = async () => {
    await open('?tab=files');
    await chooseFromPicker('Repo', 'showcase');
    await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Compare:"]')?.getAttribute('aria-label') === 'Compare: feature');
    await page.waitForFunction((n) => document.querySelectorAll('.diff-card').length === n, SHOWCASE_FILES);
  };
  // The review page scrolls inside .main, and the Files tab inside its diff list, not the window.
  const scrollToTop = () => page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelectorAll('.main, .files-scroll').forEach((el) => el.scrollTo(0, 0));
  });
  const inViewport = (box) => box && box.y >= 0 && box.x >= 0 && box.y + box.height <= 900 && box.x + box.width <= 1400;
  // Headless Chrome only lets a page read the clipboard once that permission is granted.
  try {
    const session = await context.newCDPSession(page);
    await session.send('Browser.grantPermissions', {
      origin: `chrome-extension://${EXT_ID}`, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
  } catch {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `chrome-extension://${EXT_ID}` }).catch(() => {});
  }
  /** Diff bodies load as their card nears the viewport, so bring a card into view before reading its rows. */
  const showCard = async (path) => {
    await card(path).scrollIntoViewIfNeeded();
    // The loading skeleton is a .diff-note too; wait for the real body.
    await card(path).locator('.diff-table, .diff-note:not(.diff-skeleton)').first().waitFor();
    return card(path);
  };
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

  await check('15. ⋯ file menu on the last tree row opens fully on screen; every action works', async () => {
    await openShowcase();
    const last = 'data/f25.txt';
    const row = page.locator(`.tree-file[data-path="${last}"]`);
    await row.scrollIntoViewIfNeeded();
    await row.hover();
    const button = page.getByRole('button', { name: `Actions for ${last}` });
    await button.click();
    const menu = page.getByRole('menu', { name: `Actions for ${last}` });
    await menu.waitFor();
    const box = await menu.boundingBox();
    expect(inViewport(box), `menu off screen: ${JSON.stringify(box)}`);
    const onTop = await menu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
    expect(onTop, 'menu is covered by something else');
    const items = await menu.getByRole('menuitem').allTextContents();
    expectEq(items, ['Copy path', 'Show diff', 'Open in VS Code', 'Mark as viewed', 'Skip files like this…'], 'menu items');
    const href = await menu.getByRole('menuitem', { name: 'Open in VS Code' }).getAttribute('href');
    expectEq(href, `vscode://file${showcase.split('/').map(encodeURIComponent).join('/')}/data/f25.txt:1:1`, 'editor link');

    // Copy path
    await menu.getByRole('menuitem', { name: 'Copy path' }).click();
    await menu.waitFor({ state: 'detached' });
    expectEq(await clipboard(), last, 'clipboard after Copy path');

    // Keyboard: Enter opens with the first item focused, arrows move, Escape closes back onto the button.
    await button.focus();
    await page.keyboard.press('Enter');
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Copy path');
    await page.keyboard.press('ArrowDown');
    expectEq(await page.evaluate(() => document.activeElement?.textContent), 'Show diff', 'focus after ArrowDown');
    await page.keyboard.press('End');
    expectEq(await page.evaluate(() => document.activeElement?.textContent), 'Skip files like this…', 'focus after End');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    expectEq(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), `Actions for ${last}`, 'focus back on ⋯');

    // Mark as viewed, then not viewed
    await button.click();
    await menu.getByRole('menuitem', { name: 'Mark as viewed' }).click();
    await page.waitForFunction((p) => document.querySelector(`.tree-file[data-path="${p}"] .tree-icon`)?.classList.contains('icon-viewed'), last);
    expect(await card(last).locator('input[type=checkbox]').isChecked(), 'card checkbox not ticked');
    await row.hover();
    await button.click();
    await menu.getByRole('menuitem', { name: 'Mark as not viewed' }).click();
    await page.waitForFunction((p) => !document.querySelector(`.tree-file[data-path="${p}"] .tree-icon`)?.classList.contains('icon-viewed'), last);

    // Show diff scrolls the card into view
    await scrollToTop();
    await row.hover();
    await button.click();
    await menu.getByRole('menuitem', { name: 'Show diff' }).click();
    await page.waitForFunction((p) => document.querySelector(`.diff-card[data-path="${p}"]`)?.getAttribute('aria-current') === 'true', last);
    expect(inViewport(await card(last).boundingBox()), 'card not scrolled into view');

    // Skip files like this…
    await row.hover();
    await button.click();
    await menu.getByRole('menuitem', { name: 'Skip files like this…' }).click();
    const input = page.getByRole('textbox', { name: 'Skip rule' });
    expectEq(await input.inputValue(), last, 'suggested rule');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await page.waitForFunction((p) => document.querySelector(`.tree-file[data-path="${p}"]`)?.getAttribute('data-skipped') === 'true', last);
    // Undo the rule so later checks see every file.
    await page.evaluate(async () => { await chrome.storage.local.set({ rulesRepo: {} }); });
    await page.waitForFunction((p) => document.querySelector(`.tree-file[data-path="${p}"]`)?.getAttribute('data-skipped') === 'false', last);
  });

  await check('16. Pre-flight lists only the leftovers, worst first, with a summary that filters', async () => {
    await page.getByRole('button', { name: 'Pre-flight', exact: true }).click();
    const summary = page.getByRole('region', { name: 'Pre-flight summary' });
    await page.waitForFunction(() => document.querySelector('.preflight-summary')?.getAttribute('aria-busy') === 'false');
    const totals = (await summary.locator('.preflight-totals').textContent()).replace(/\s+/g, ' ').trim();
    expectEq(totals, '3 errors1 warning1 notein 4 files', 'totals');
    const paths = await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.dataset.path));
    expectEq(paths.length, 4, 'flagged cards');
    expectEq(paths[paths.length - 1], 'src/debug.js', 'warning-only file listed after the error files');
    const debug = await showCard('src/debug.js');
    expectEq(await debug.locator('mark.diff-flag').count() > 0, true, 'matched text marked');
    expect((await debug.locator('.diff-finding').textContent()).includes('Debug logging'), 'finding header');
    expectEq(await debug.locator('.card-tag-finding').textContent(), '2 findings', 'card tag');
    // Chip filter
    await summary.getByRole('button', { name: /^Debug logging/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.diff-card').length === 1);
    await summary.getByRole('button', { name: /^Debug logging/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.diff-card').length === 4);
    // Clean files on demand
    await summary.getByRole('button', { name: /^Show \d+ clean files/ }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.diff-card').length === n, SHOWCASE_FILES);
    await summary.getByRole('button', { name: 'Hide clean files' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.diff-card').length === 4);
    // n jumps between findings
    await scrollToTop();
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await page.keyboard.press('n');
    await page.waitForFunction(() => document.querySelector('.diff-finding.is-flash, .is-flash.diff-finding'));
    expectEq((await prefs()).diffMode, 'preflight', 'saved mode');
  });

  await check('16b. Pre-flight follows Settings: switched-off and custom checks', async () => {
    const options = await context.newPage();
    try {
      await options.goto(REVIEW.replace('review.html', 'options.html#preflight'));
      await options.getByRole('switch', { name: /Debug logging/ }).click();
      await options.getByRole('textbox', { name: 'Name' }).fill('Raw fetch');
      await options.getByRole('textbox', { name: 'Pattern (regular expression)' }).fill('fetch\\(');
      await options.getByRole('radio', { name: 'Note' }).click();
      await options.getByRole('button', { name: 'Add check' }).click();
      await options.getByText('/fetch\\(/').waitFor();
    } finally {
      await options.close();
    }
    // The review tab picks the change up live.
    await page.waitForFunction(() => document.querySelector('.preflight-totals')?.textContent.replace(/\s+/g, ' ').includes('3 errors2 notes'));
    expect(!(await page.locator('.preflight-summary').textContent()).includes('Debug logging'), 'switched-off check still shown');
    expect((await page.locator('.preflight-summary').textContent()).includes('Raw fetch'), 'custom check missing');
    await page.evaluate(async () => { await chrome.storage.local.set({ preflight: { disabled: [], custom: [] } }); });
    await page.waitForFunction(() => document.querySelector('.preflight-totals')?.textContent.replace(/\s+/g, ' ').includes('3 errors1 warning1 note'));
  });

  await check('16c. a branch with no leftovers is cleared for review', async () => {
    await open('?tab=files');
    await chooseFromPicker('Repo', 'demo');
    await page.locator('.preflight-summary.is-clear').waitFor();
    expect((await page.locator('.preflight-clear').textContent()).includes('No leftovers'), 'clear message');
    expectEq(await page.locator('.diff-card').count(), 0, 'no cards when clean');
    await page.getByRole('button', { name: 'Unified', exact: true }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.diffMode === 'unified');
    await openShowcase();
  });

  await check('17. Hide whitespace drops whitespace-only changes (saved preference)', async () => {
    const changed = async (path) => (await showCard(path)).locator('.diff-row.add, .diff-row.del').count();
    const got = await changed('src/mixed.js');
    if (got !== 2) {
      const html = (await card('src/mixed.js').locator('.diff-body').innerHTML()).replace(/\s+/g, ' ').slice(0, 900);
      throw new Error(`mixed.js changed lines: expected 2, got ${got}; prefs ${JSON.stringify(await prefs())}; card: ${html}`);
    }
    expectEq(await changed('src/format.js'), 16, 'format.js changed lines with whitespace shown');
    await page.getByRole('button', { name: 'Hide whitespace changes' }).click();
    await card('src/format.js').getByText('Only whitespace changed').waitFor();
    await showCard('src/mixed.js');
    await page.waitForFunction(() => document.querySelectorAll('.diff-card[data-path="src/mixed.js"] .diff-row.add').length === 1);
    expectEq((await prefs()).ignoreWhitespace, true, 'saved preference');
    await reload();
    await showCard('src/format.js');
    await card('src/format.js').getByText('Only whitespace changed').waitFor();
    await page.getByRole('button', { name: 'Hide whitespace changes' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.diff-card[data-path="src/format.js"] .diff-row.add').length === 8);
  });

  await check('18. word-level marks highlight only the words that changed', async () => {
    const words = await showCard('src/words.js');
    await words.locator('mark.diff-word').first().waitFor();
    const marks = await words.locator('mark.diff-word').allTextContents();
    expectEq(marks, ['world', 'there'], 'marked words (removed, then added)');
  });

  await check('19. Wrap lines toggle: long lines wrap by default and scroll sideways when off', async () => {
    const long = await showCard('src/long.js');
    const ws = () => long.locator('.diff-code.add').first().evaluate((el) => getComputedStyle(el).whiteSpace);
    expectEq(await ws(), 'pre-wrap', 'default wrapping');
    await page.getByRole('button', { name: 'Wrap lines' }).click();
    await page.waitForFunction(() => document.querySelector('.diff-card[data-path="src/long.js"]')?.classList.contains('is-nowrap'));
    expectEq(await ws(), 'pre', 'no wrap');
    const scrolls = await long.locator('.diff-body').evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(scrolls, 'body should scroll sideways');
    expectEq((await prefs()).wrap, false, 'saved preference');
    await page.getByRole('button', { name: 'Wrap lines' }).click();
  });

  await check('20. Collapse all and Expand all', async () => {
    await page.getByRole('button', { name: 'Collapse all files' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.diff-card')].every((c) => c.dataset.expanded === 'false'));
    await page.getByRole('button', { name: 'Expand all files' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.diff-card')].every((c) => c.dataset.expanded === 'true'));
  });

  await check('21. Hide viewed files removes viewed files from the tree and the list', async () => {
    await card('src/words.js').locator('input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Hide viewed files' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.diff-card').length === n - 1, SHOWCASE_FILES);
    expectEq(await page.locator('.tree-file[data-path="src/words.js"]').count(), 0, 'tree row hidden');
    await page.getByRole('button', { name: 'Hide viewed files' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.diff-card').length === n, SHOWCASE_FILES);
    await card('src/words.js').locator('input[type=checkbox]').uncheck();
  });

  await check('22. t and the toolbar button hide and show the file tree (saved)', async () => {
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await page.keyboard.press('t');
    await page.waitForFunction(() => !document.querySelector('.files-sidebar'));
    expectEq((await prefs()).showTree, false, 'saved preference');
    await reload();
    expectEq(await page.locator('.files-sidebar').count(), 0, 'tree stays hidden after reload');
    await page.getByRole('button', { name: 'File tree' }).click();
    await page.locator('.files-sidebar').waitFor();
  });

  await check('23. n / p jump between change blocks across files', async () => {
    await scrollToTop();
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    const flashed = () => page.evaluate(() => {
      const all = [...document.querySelectorAll('[data-change-start]')];
      const el = document.querySelector('.is-flash');
      return { index: all.indexOf(el), path: el?.closest('.diff-card')?.dataset.path ?? null };
    });
    await page.keyboard.press('n');
    const a = await flashed();
    await page.keyboard.press('n');
    const b = await flashed();
    await page.keyboard.press('n');
    const c = await flashed();
    expect(a.index >= 0 && b.index > a.index && c.index > b.index, `n should move forward: ${JSON.stringify([a, b, c])}`);
    await page.keyboard.press('p');
    const d = await flashed();
    expectEq(d.index, b.index, 'p goes back one block');
    expectEq(await page.evaluate(() => document.querySelector('.diff-card[aria-current="true"]')?.dataset.path), d.path, 'active file follows');
  });

  await check('24. private notes: add on a line, persist, edit, export as Markdown, delete', async () => {
    const words = await showCard('src/words.js');
    const addRow = words.locator('.diff-row.add').first();
    await addRow.scrollIntoViewIfNeeded();
    await addRow.hover();
    await addRow.locator('.diff-add-note').click();
    await page.getByRole('textbox', { name: 'Note' }).fill('Say hello to the world again');
    await page.keyboard.press('Meta+Enter');
    await words.locator('.note-text', { hasText: 'Say hello to the world again' }).waitFor();
    expectEq((await page.getByRole('button', { name: /^Notes/ }).getAttribute('aria-label')), 'Notes (1)', 'toolbar count');
    await reload();
    await showCard('src/words.js');
    await card('src/words.js').locator('.note-text').waitFor();
    // Edit
    await card('src/words.js').getByRole('button', { name: 'Edit note' }).click();
    await page.getByRole('textbox', { name: 'Note' }).fill('Say hello there');
    await page.getByRole('button', { name: 'Save note' }).click();
    await card('src/words.js').locator('.note-text', { hasText: 'Say hello there' }).waitFor();
    // Export
    await page.getByRole('button', { name: 'Notes (1)' }).click();
    const panel = page.getByRole('dialog', { name: 'Notes' });
    await panel.waitFor();
    expect(inViewport(await panel.boundingBox()), 'notes panel off screen');
    await panel.getByRole('button', { name: 'Copy as Markdown' }).click();
    await panel.getByRole('button', { name: 'Copied' }).waitFor();
    const md = await clipboard();
    expect(md.includes('## Review notes: feature → main') && md.includes('### `src/words.js`') && md.includes('- [ ] **L1** Say hello there'),
      `markdown: ${md}`);
    await page.keyboard.press('Escape');
    // Delete
    await card('src/words.js').getByRole('button', { name: 'Delete note' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.note').length === 0);
    expectEq(await page.getByRole('button', { name: /^Notes/ }).getAttribute('aria-label'), 'Notes (0)', 'count after delete');
  });

  await check('25. tooltips appear on hover and on keyboard focus', async () => {
    // One shared bubble on <body> (ui/tooltipLayer.ts), filled from the control's data-tooltip.
    const fetchBtn = page.getByRole('button', { name: 'Fetch' });
    const bubble = () => page.evaluate(() => {
      const b = document.querySelector('.tip-bubble');
      return { text: b?.textContent ?? null, shown: !!b?.classList.contains('is-shown') };
    });
    await fetchBtn.hover();
    await page.waitForTimeout(700);
    expectEq(await bubble(), { text: 'Fetch from remotes (git fetch --prune)', shown: true }, 'tooltip on hover');
    const box = await page.locator('.tip-bubble').boundingBox();
    expect(inViewport(box), `tooltip off screen: ${JSON.stringify(box)}`);
    await page.mouse.move(700, 600);
    await page.waitForTimeout(300);
    expectEq((await bubble()).shown, false, 'tooltip hidden after the pointer leaves');
    // Clicking leaves focus on the button; that must not keep its bubble up.
    const wrapBtn = page.getByRole('button', { name: 'Wrap lines' });
    await wrapBtn.click();
    await page.mouse.move(700, 600);
    await page.waitForTimeout(300);
    expectEq((await bubble()).shown, false, 'tooltip after a click');
    await wrapBtn.click();
    // Keyboard focus does show it.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(700);
    const focused = await bubble();
    expectEq(focused.shown, true, 'tooltip on keyboard focus');
    expectEq(focused.text, await wrapBtn.getAttribute('data-tooltip'), 'keyboard tooltip text');
    const missing = await page.evaluate(() => [...document.querySelectorAll('button')]
      .filter((b) => !b.closest('.popover, .picker-menu, .tree-row, .file-menu-form, .note-editor, .blankslate, .shortcut-dialog'))
      .filter((b) => !(b.dataset.tooltip || b.closest('[data-tooltip]')) && !b.textContent.trim())
      .map((b) => b.getAttribute('aria-label') ?? b.outerHTML.slice(0, 60)));
    expectEq(missing, [], 'icon-only buttons without a tooltip');
  });

  await check('26. editor setting picks the URL scheme; Off removes the links', async () => {
    await page.goto(REVIEW.replace('review.html', 'options.html#editor'));
    await page.getByRole('radio', { name: 'Cursor' }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.editor === 'cursor');
    await openShowcase();
    const link = card('src/words.js').getByRole('link', { name: /^Open src\/words\.js in Cursor/ });
    expect((await link.getAttribute('href')).startsWith('cursor://file/'), 'cursor link');
    await page.goto(REVIEW.replace('review.html', 'options.html#editor'));
    await page.getByRole('radio', { name: 'Off' }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.editor === 'none');
    await openShowcase();
    expectEq(await page.locator('.diff-card a[href*="://file/"]').count(), 0, 'links when off');
    await page.goto(REVIEW.replace('review.html', 'options.html#editor'));
    await page.getByRole('radio', { name: 'VS Code' }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.editor === 'vscode');
  });

  const labels = () => page.evaluate(() => Object.fromEntries(['Repo', 'Base', 'Compare'].map((n) => [n,
    document.querySelector(`.picker-button[aria-label^="${n}:"]`)?.getAttribute('aria-label')?.slice(n.length + 2)])));

  await check('27. GitHub hand-off URL resolves to the local repo and refs, and explains what it could not match', async () => {
    await page.goto(`${REVIEW}?gh=acme/showcase&ghBase=main&ghCompare=feature`);
    await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Repo:"]')?.getAttribute('aria-label') === 'Repo: showcase');
    await page.locator('.header-summary').waitFor();
    expectEq(await labels(), { Repo: 'showcase', Base: 'main', Compare: 'feature' }, 'matched by remote');
    expectEq(await page.locator('.handoff-notice').count(), 0, 'no banner for a clean match');
    expect(!page.url().includes('gh='), `hand-off params left in the URL: ${page.url()}`);

    await page.goto(`${REVIEW}?gh=acme/demo&ghBase=develop&ghCompare=nope`);
    const banner = page.locator('.handoff-notice');
    await banner.waitFor();
    const text = await banner.textContent();
    expect(text.includes('matched to demo by folder name') && text.includes('Branch nope not found locally'), `banner: ${text}`);
    expectEq((await labels()).Repo, 'demo', 'repo by folder name');

    await page.goto(`${REVIEW}?gh=acme/nothing-here`);
    await page.locator('.handoff-notice', { hasText: 'No local repository matches acme/nothing-here' }).waitFor();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    expectEq(await page.locator('.handoff-notice').count(), 0, 'banner dismissed');
  });

  await check('28. github.com compare and PR pages get a "Review locally" pill that opens the local comparison', async () => {
    const pages = {
      '/acme/showcase/compare/main...feature': '<main>compare</main>',
      '/acme/showcase/pull/7/files': '<span class="base-ref">main</span><span class="head-ref">acme:feature</span>',
      '/acme/showcase': '<main>repo home</main>',
    };
    await context.route('https://github.com/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><body>${pages[path] ?? '<p>404</p>'}</body></html>` });
    });
    const gh = await context.newPage();
    try {
      const pill = gh.locator('#branchlens-detect-root button');
      await gh.goto('https://github.com/acme/showcase');
      await gh.waitForTimeout(800);
      expectEq(await pill.count(), 0, 'pill on a non-comparison page');

      await gh.goto('https://github.com/acme/showcase/pull/7/files');
      await pill.waitFor();
      expectEq(await pill.getAttribute('aria-label'), 'Review main…feature locally in BranchLens', 'PR pill label');

      // Turbo-style navigation without a page load.
      await gh.evaluate(() => { history.pushState(null, '', '/acme/showcase'); window.dispatchEvent(new Event('turbo:load')); });
      await gh.waitForFunction(() => !document.getElementById('branchlens-detect-root'));
      await gh.evaluate(() => { history.pushState(null, '', '/acme/showcase/compare/main...feature'); window.dispatchEvent(new Event('turbo:load')); });
      await pill.waitFor();

      await page.goto(`${REVIEW}?tab=commits`); // the review tab the pill should reuse
      await pill.click();
      await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Repo:"]')?.getAttribute('aria-label') === 'Repo: showcase', null, { timeout: TIMEOUT });
      await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Compare:"]')?.getAttribute('aria-label') === 'Compare: feature');
      expectEq(await labels(), { Repo: 'showcase', Base: 'main', Compare: 'feature' }, 'review tab after the pill');
      expectEq(context.pages().filter((p) => p.url().startsWith(REVIEW)).length, 1, 'review tab reused, not duplicated');
    } finally {
      await gh.close();
      await context.unroute('https://github.com/**');
    }
  });

  await check('31. Settings: navigation, helper status, code size, export and import', async () => {
    await page.goto(REVIEW.replace('review.html', 'options.html'));
    await page.getByText(/^Helper \S+ · git \d/).waitFor();
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    await nav.getByRole('link', { name: 'Data' }).click();
    await page.waitForFunction(() => location.hash === '#data', null, { timeout: 5000 });
    try {
      await page.waitForFunction(() => document.querySelector('.settings-nav-link[aria-current="true"]')?.textContent === 'Data', null, { timeout: 5000 });
    } catch {
      throw new Error(`nav highlights ${await page.locator('.settings-nav-link[aria-current="true"]').textContent()} after clicking Data`);
    }
    expect(inViewport(await page.locator('#data').boundingBox().then((b) => ({ ...b, height: 10 }))), 'Data section not scrolled into view');
    // Code size reaches the review page. It lives in Appearance, which a nav click opens.
    await nav.getByRole('link', { name: 'Appearance' }).click();
    await page.getByRole('radio', { name: '14px' }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.codeSize === 14);
    // Export, then import the same file.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const exported = join(tmp, 'settings.json');
    await download.saveAs(exported);
    const json = JSON.parse(readFileSync(exported, 'utf8'));
    expectEq(json.format, 'branchlens-settings', 'export format');
    expectEq(json.data.prefs.codeSize, 14, 'exported pref');
    await page.evaluate(async () => { await chrome.storage.local.set({ prefs: { diffMode: 'unified' } }); });
    await page.locator('input[type=file][aria-label="Settings file"]').setInputFiles(exported);
    await page.getByText('Settings imported.').waitFor();
    expectEq((await prefs()).codeSize, 14, 'imported pref');
    await openShowcase();
    const size = await (await showCard('src/words.js')).locator('.diff-table').evaluate((t) => getComputedStyle(t).fontSize);
    expectEq(size, '14px', 'diff text size');
    await page.evaluate(async () => {
      const p = (await chrome.storage.local.get('prefs')).prefs;
      await chrome.storage.local.set({ prefs: { ...p, codeSize: 12 } });
    });
  });

  await check('32. Settings: a pasted GitHub link opens locally; the github.com button can be switched off', async () => {
    await page.goto(REVIEW.replace('review.html', 'options.html#github'));
    const s = page.locator('#github');
    await s.getByRole('textbox', { name: 'GitHub link' }).fill('https://github.com/acme/showcase/compare/main...feature');
    await s.getByRole('status').filter({ hasText: 'showcase' }).waitFor();
    const [review] = await Promise.all([context.waitForEvent('page'), s.getByRole('button', { name: 'Open locally' }).click()]);
    await review.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Compare:"]')?.getAttribute('aria-label') === 'Compare: feature');
    expectEq(await review.evaluate(() => document.querySelector('.picker-button[aria-label^="Repo:"]')?.getAttribute('aria-label')), 'Repo: showcase', 'repo');
    await review.close();
    // Switch the github.com button off and check a compare page stays clean.
    await s.getByRole('switch', { name: /Review locally/ }).click();
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.githubButton === false);
    await context.route('https://github.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>compare</p>' }));
    const gh = await context.newPage();
    try {
      await gh.goto('https://github.com/acme/showcase/compare/main...feature');
      await gh.waitForTimeout(1000);
      expectEq(await gh.locator('#branchlens-detect-root').count(), 0, 'pill while switched off');
      await s.getByRole('switch', { name: /Review locally/ }).click();
      await gh.locator('#branchlens-detect-root button').waitFor();
    } finally {
      await gh.close();
      await context.unroute('https://github.com/**');
    }
  });

  await check('33. Settings: clearing Viewed ticks asks first, then clears', async () => {
    await openShowcase();
    await (await showCard('src/words.js')).locator('input[type=checkbox]').check();
    await page.goto(REVIEW.replace('review.html', 'options.html#data'));
    const s = page.locator('#data');
    await s.getByRole('button', { name: 'Clear', exact: true }).click();
    await s.getByRole('alertdialog').waitFor();
    await s.getByRole('button', { name: 'Cancel' }).click();
    expect(Object.keys(await page.evaluate(async () => (await chrome.storage.local.get('viewed')).viewed ?? {})).length > 0, 'cancel kept ticks');
    await s.getByRole('button', { name: 'Clear', exact: true }).click();
    await s.getByRole('button', { name: 'Clear ticks' }).click();
    await page.waitForFunction(async () => Object.keys((await chrome.storage.local.get('viewed')).viewed ?? {}).length === 0);
  });

  await check('29. split view keeps word marks and notes on both sides; commit views have no notes', async () => {
    await openShowcase();
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    const words = await showCard('src/words.js');
    await words.locator('.diff-split').waitFor();
    expectEq(await words.locator('[data-side="left"] mark.diff-word').allTextContents(), ['world'], 'left marks');
    expectEq(await words.locator('[data-side="right"] mark.diff-word').allTextContents(), ['there'], 'right marks');
    // A note on the removed (base) side.
    const row = words.locator('.diff-row.change').first();
    await row.hover();
    await row.locator('[data-side="left"] .diff-add-note').click();
    await page.getByRole('textbox', { name: 'Note' }).fill('Base side note');
    await page.getByRole('button', { name: 'Save note' }).click();
    await words.locator('.note-text', { hasText: 'Base side note' }).waitFor();
    const saved = await page.evaluate(async () => Object.values((await chrome.storage.local.get('notes')).notes ?? {}).flat());
    expectEq(saved.map((n) => [n.path, n.side, n.line]), [['src/words.js', 'old', 1]], 'stored anchor');
    await words.getByRole('button', { name: 'Delete note' }).click();
    await page.getByRole('button', { name: 'Unified', exact: true }).click();
    // Commit view: line numbers belong to the commit, so notes are off there.
    await page.getByRole('tab', { name: /^Commits/ }).click();
    await page.locator('.commit-row .commit-subject', { hasText: 'Showcase changes' }).click();
    await page.locator('.selection-banner').waitFor();
    await page.locator('.files-tab .diff-card').first().waitFor();
    expectEq(await page.getByRole('button', { name: /^Notes/ }).count(), 0, 'notes button in a commit view');
  });

  await check('34. worktrees: overview row, include uncommitted changes, show only uncommitted', async () => {
    await open('?tab=files');
    await chooseFromPicker('Repo', 'demo');
    await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Repo:"]')?.getAttribute('aria-label') === 'Repo: demo');
    await chooseFromPicker('Base', 'develop');
    await chooseFromPicker('Compare', 'feature');
    await waitLoaded();
    const wtPath = join(demo, '.claude', 'worktrees', 'wt1');
    await page.getByRole('button', { name: /^Worktrees \(\d+\)$/ }).click();
    const panel = page.getByRole('dialog', { name: 'Worktrees' });
    const row = panel.getByRole('button', { name: 'Review wt1' });
    await row.waitFor();
    const rowText = await row.textContent();
    expect(rowText.includes('✎ 2'), `wt1 row should show "✎ 2", got: ${rowText}`);
    expect(rowText.includes(wtPath), `wt1 row should show its full path, got: ${rowText}`);
    await row.click();
    await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Compare:"]')?.getAttribute('aria-label') === 'Compare: wt1');
    await waitLoaded();
    const banner = page.locator('.uncommitted-banner');
    await banner.waitFor();
    expect((await banner.textContent()).includes(`2 files in ${wtPath} have uncommitted changes.`), `banner text: ${await banner.textContent()}`);
    await banner.getByRole('button', { name: 'Include them' }).click();
    await banner.getByText('Uncommitted changes included').waitFor();
    const modified = card('src/app.js');
    const untracked = card('scratch.txt');
    await modified.locator('.card-tag-uncommitted', { hasText: 'Uncommitted' }).waitFor();
    await untracked.locator('.card-tag-uncommitted', { hasText: 'Untracked' }).waitFor();
    const changed = (c) => c.locator('.diff-row.add, .diff-row.del').count();
    await modified.locator('.diff-row.add').first().waitFor();
    const before = await changed(modified);
    await modified.getByRole('switch', { name: 'Show only uncommitted' }).check();
    await page.waitForFunction(({ sel, n }) => document.querySelectorAll(sel).length > 0
      && document.querySelectorAll(sel).length < n, { sel: '.diff-card[data-path="src/app.js"] .diff-row.add, .diff-card[data-path="src/app.js"] .diff-row.del', n: before });
    const after = await changed(modified);
    expect(after < before, `uncommitted-only diff should shrink (${before} -> ${after} changed rows)`);
    await banner.getByRole('button', { name: 'Hide them' }).click();
    await page.waitForFunction(() => !document.querySelector('.diff-card[data-path="scratch.txt"]'));
    return `${before} -> ${after} changed rows`;
  });

  await check('30. no uncaught page errors on any page so far', async () => {
    expect(errors.length === 0, `uncaught page errors: ${errors.join(' | ')}`);
  });

  if (SHOTS_DIR) {
    // README screenshots, in the dark and the light theme. Waits let the 150ms transitions settle.
    mkdirSync(SHOTS_DIR, { recursive: true });
    const shot = async (name) => {
      await scrollToTop();
      await page.mouse.move(1, 799); // off every control, so no tooltip is in the picture
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) });
    };
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const scheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${REVIEW}?tab=files`);
      await chooseFromPicker('Repo', 'demo');
      await page.waitForFunction(() => document.querySelector('.picker-button[aria-label^="Repo:"]')?.getAttribute('aria-label') === 'Repo: demo');
      await chooseFromPicker('Base', 'develop');
      await chooseFromPicker('Compare', 'feature');
      await waitLoaded();
      await page.locator('.diff-table').first().waitFor();
      await shot(`files-${scheme}`);
      if (scheme === 'dark') {
        // The Worktrees overview: the demo repo's linked worktree has two uncommitted changes.
        await page.getByRole('button', { name: /^Worktrees \(\d+\)$/ }).click();
        await page.getByRole('dialog', { name: 'Worktrees' }).getByRole('button', { name: 'Review wt1' }).waitFor();
        await page.mouse.move(1, 799);
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(SHOTS_DIR, 'worktrees-dark.png') });
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Split', exact: true }).click();
        await page.locator('.diff-split').first().waitFor();
        await shot('split-dark');
        await page.getByRole('button', { name: 'Unified', exact: true }).click();
        // A private note on the first changed line, with the notes panel open.
        const row = page.locator('.diff-row.add').first();
        await row.hover();
        await row.locator('.diff-add-note').click();
        await page.getByRole('textbox', { name: 'Note' }).fill('Mention the conflict resolution in the PR description.');
        await page.getByRole('button', { name: 'Save note' }).click();
        await page.getByRole('button', { name: 'Notes (1)' }).click();
        await page.getByRole('dialog', { name: 'Notes' }).waitFor();
        await page.mouse.move(1, 799);
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(SHOTS_DIR, 'notes-dark.png') });
        await page.keyboard.press('Escape');
        await picker('Base').click();
        await shot('picker-dark');
        await page.keyboard.press('Escape');
        await page.getByRole('tab', { name: /^Commits/ }).click();
        await page.locator('.commit-row').first().waitFor();
        await page.mouse.move(640, 700);
        await shot('commits-dark');
        // Pre-flight on the showcase repo, which has leftovers to show.
        await page.goto(`${REVIEW}?tab=files`);
        await chooseFromPicker('Repo', 'showcase');
        await page.getByRole('button', { name: 'Pre-flight', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.preflight-summary')?.getAttribute('aria-busy') === 'false');
        await page.locator('mark.diff-flag').first().waitFor();
        await shot('preflight-dark');
        await page.getByRole('button', { name: 'Unified', exact: true }).click();
        await page.goto(REVIEW.replace('review.html', 'options.html'));
        await page.locator('.options-list li').first().waitFor();
        await page.locator('.options-row code').first().waitFor();
        await page.getByText(/^Helper /).waitFor();
        await shot('options-dark');
        await page.goto(REVIEW.replace('review.html', 'options.html#preflight'));
        await page.waitForTimeout(300);
        await page.mouse.move(1, 799);
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(SHOTS_DIR, 'settings-preflight-dark.png') });
      }
    }
    await page.emulateMedia({ colorScheme: null });
    console.log(`Screenshots: ${SHOTS_DIR}`);
  }

  expect(errors.length === 0, `uncaught page errors: ${errors.join(' | ')}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshot: ${SHOT}`);
  exitCode = failed.length === 0 ? 0 : 1;
} catch (e) {
  console.error(`e2e aborted: ${e instanceof Error ? e.stack : e}`);
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(signalExit ?? exitCode);
