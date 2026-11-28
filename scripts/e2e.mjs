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
import { execFileSync } from 'node:child_process';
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
  throw new Error('No cached Chromium found in ~/Library/Caches/ms-playwright (set BRANCHLENS_CHROMIUM to override).');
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
let exitCode = 1;
let cleanup_ = null;
let signalExit = null;
/** Idempotent; every caller awaits the same run, so an early process.exit can't skip the rm. */
function cleanup() {
  cleanup_ ??= (async () => {
    await context?.close().catch(() => {});
    if (process.env.KEEP === '1') console.log(`KEEP=1: temp dir kept at ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true });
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

  const exe = findChromium();
  console.log(`Chromium: ${exe}`);
  context = await chromium.launchPersistentContext(profile, {
    executablePath: exe,
    headless: false,
    viewport: { width: 1400, height: 900 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--headless=new', `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  if (context.serviceWorkers().length === 0) {
    await context.waitForEvent('serviceworker', { timeout: TIMEOUT });
  }
  const sw = context.serviceWorkers()[0];
  expect(sw.url().startsWith(`chrome-extension://${EXT_ID}/`), `unexpected extension id: ${sw.url()}`);

  const page = await context.newPage();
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
    expectEq(labels.sort(), ['demo', 'second'], 'repo picker entries');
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
    await page.waitForFunction(() => document.querySelector('.diff-toolbar-button.active')?.textContent === 'Split');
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
    const first = 'conflict.txt';
    const second = (await page.locator('.diff-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-path'))))[1];
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('j');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, first);
    await page.keyboard.press('j');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, second);
    await page.keyboard.press('k');
    await page.waitForFunction((p) => document.querySelector('.diff-card[aria-current="true"]')?.getAttribute('data-path') === p, first);
    expect(!(await viewedBox(first).isChecked()), 'precondition: not viewed');
    await page.keyboard.press('v');
    await page.waitForFunction((p) => document.querySelector(`.diff-card[data-path="${p}"] input[type=checkbox]`).checked, first);
    await page.keyboard.press('v');
    await page.waitForFunction((p) => !document.querySelector(`.diff-card[data-path="${p}"] input[type=checkbox]`).checked, first);
  });

  // Clicks Fetch and waits for the whole busy cycle: the label goes to "Fetching…" (button disabled) and back.
  const fetchAndSettle = async () => {
    const btn = page.getByRole('button', { name: /Fetch/ });
    await page.evaluate(() => {
      window.__fetching = false;
      new MutationObserver(() => {
        if ([...document.querySelectorAll('button')].some((b) => b.textContent.includes('Fetching…') && b.disabled)) window.__fetching = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await btn.click();
    await page.waitForFunction(() => window.__fetching === true);
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find((x) => /Fetch/.test(x.textContent));
      return b && !b.disabled && !b.textContent.includes('Fetching');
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
    await page.goto(REVIEW.replace('review.html', 'options.html'));
    await page.getByRole('radio', { name: 'Dark' }).waitFor();
    expectEq((await state()).bg, DARK, 'options page follows');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('radio', { name: 'Light' }).click();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: 'light', bg: LIGHT }), 'forced light under a dark system');
    await page.getByRole('radio', { name: 'System' }).click();
    expectEq(JSON.stringify(await state()), JSON.stringify({ attr: null, bg: DARK }), 'system follows the dark scheme again');
    await page.waitForFunction(async () => (await chrome.storage.local.get('prefs')).prefs?.theme === 'system');
    await page.emulateMedia({ colorScheme: null });
  });

  if (SHOTS_DIR) {
    // README screenshots, in the dark and the light theme. Waits let the 150ms transitions settle.
    mkdirSync(SHOTS_DIR, { recursive: true });
    const shot = async (name) => {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) });
    };
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const scheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: scheme });
      await open('?tab=files');
      await chooseFromPicker('Base', 'develop');
      await chooseFromPicker('Compare', 'feature');
      await waitLoaded();
      await page.locator('.diff-table').first().waitFor();
      await shot(`files-${scheme}`);
      if (scheme === 'dark') {
        await page.getByRole('button', { name: 'Split', exact: true }).click();
        await page.locator('.diff-split').first().waitFor();
        await shot('split-dark');
        await page.getByRole('button', { name: 'Unified', exact: true }).click();
        await picker('Base').click();
        await shot('picker-dark');
        await page.keyboard.press('Escape');
        await page.getByRole('tab', { name: /^Commits/ }).click();
        await page.locator('.commit-row').first().waitFor();
        await page.mouse.move(640, 700);
        await shot('commits-dark');
        await page.goto(REVIEW.replace('review.html', 'options.html'));
        await page.locator('.options-list li').first().waitFor();
        await page.locator('.options-row code').first().waitFor();
        await shot('options-dark');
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
