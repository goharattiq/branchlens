#!/usr/bin/env node
// Renders extension/icon.svg to the PNG icons the manifest uses (extension/public/icons/icon-<size>.png).
//
//   node scripts/make-icons.mjs
//
// Uses the Chromium that Playwright has cached (same lookup as scripts/e2e.mjs; BRANCHLENS_CHROMIUM overrides).
// The 128px store icon keeps 16px of transparent padding around 96px of artwork, as the Chrome Web Store asks;
// the toolbar sizes (16/32/48) fill the whole square so they stay legible.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SVG = readFileSync(join(ROOT, 'extension', 'icon.svg'), 'utf8');
const OUT = join(ROOT, 'extension', 'public', 'icons');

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

const sizes = [
  { size: 16, pad: 0 },
  { size: 32, pad: 0 },
  { size: 48, pad: 0 },
  { size: 128, pad: 16 },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: findChromium() });
try {
  // A fixed viewport larger than any icon: tiny viewports are clamped by Chromium and distort the render.
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 400, height: 400 } });
  const src = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;
  for (const { size, pad } of sizes) {
    const art = size - 2 * pad;
    await page.setContent(
      `<html><body style="margin:0;background:transparent">` +
        `<img src="${src}" style="display:block;margin:${pad}px;width:${art}px;height:${art}px">` +
        `</body></html>`,
    );
    await page.waitForFunction(() => document.images[0]?.complete);
    const file = join(OUT, `icon-${size}.png`);
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log(`wrote ${file}`);
  }
} finally {
  await browser.close();
}
