#!/usr/bin/env node
// Uploads a packaged zip to the Chrome Web Store (API v2) and, unless told not to, submits it for review.
//
//   node scripts/publish-cws.mjs release/branchlens-<version>.zip
//
// Environment:
//   CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN  OAuth client + refresh token with the chromewebstore scope
//   CWS_PUBLISHER_ID                                    Developer Dashboard → Publisher → Settings
//   CWS_ITEM_ID        optional, defaults to extension/store-extension-id.txt
//   CWS_PUBLISH        "false" uploads only (the new version waits as a draft in the dashboard); default "true"
//   CWS_PUBLISH_TYPE   DEFAULT_PUBLISH (go live after review, the default) or STAGED_PUBLISH (wait for a manual publish)
//
// The store rejects an upload whose manifest version it has already seen, so bump the version for every release.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://chromewebstore.googleapis.com';
const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 5 * 60_000;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function call(method, url, { token, body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(`${method} ${url} failed with HTTP ${res.status}: ${text}`);
  return json;
}

async function accessToken() {
  const form = new URLSearchParams({
    client_id: required('CWS_CLIENT_ID'),
    client_secret: required('CWS_CLIENT_SECRET'),
    refresh_token: required('CWS_REFRESH_TOKEN'),
    grant_type: 'refresh_token',
  });
  const res = await call('POST', 'https://oauth2.googleapis.com/token', {
    body: form,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (!res.access_token) throw new Error('token response has no access_token');
  // Keep the token out of the Actions log even if something echoes it later.
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${res.access_token}`);
  return res.access_token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const zipPath = process.argv[2];
  if (!zipPath) throw new Error('usage: node scripts/publish-cws.mjs <zip>');

  const publisher = required('CWS_PUBLISHER_ID');
  const item =
    process.env.CWS_ITEM_ID?.trim() || readFileSync(join(ROOT, 'extension', 'store-extension-id.txt'), 'utf8').trim();
  const name = `publishers/${publisher}/items/${item}`;
  const publish = (process.env.CWS_PUBLISH ?? 'true').trim().toLowerCase() !== 'false';
  const publishType = process.env.CWS_PUBLISH_TYPE?.trim() || 'DEFAULT_PUBLISH';

  const token = await accessToken();

  console.log(`Uploading ${zipPath} to item ${item}…`);
  const upload = await call('POST', `${API}/upload/v2/${name}:upload`, {
    token,
    body: readFileSync(zipPath),
    headers: { 'Content-Type': 'application/zip' },
  });
  let state = upload.uploadState;
  console.log(`Upload state: ${state}`);

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS') {
    if (Date.now() > deadline) throw new Error('timed out waiting for the upload to finish processing');
    await sleep(POLL_INTERVAL_MS);
    const status = await call('GET', `${API}/v2/${name}:fetchStatus`, { token });
    state = status.lastAsyncUploadState;
    console.log(`Upload state: ${state}`);
  }
  if (state !== 'SUCCEEDED') throw new Error(`upload did not succeed (state ${state}): ${JSON.stringify(upload)}`);
  console.log(`Uploaded version ${upload.crxVersion ?? '(pending)'}.`);

  if (!publish) {
    console.log('CWS_PUBLISH=false: left as a draft. Submit it from the Developer Dashboard.');
    return;
  }

  const result = await call('POST', `${API}/v2/${name}:publish`, {
    token,
    body: JSON.stringify({ publishType }),
    headers: { 'Content-Type': 'application/json' },
  });
  console.log(`Submitted (${publishType}). Item state: ${result.state}`);
  for (const w of result.warningInfo?.warnings ?? []) console.log(`::warning::${w.reason}: ${w.description}`);
  if (result.state === 'REJECTED' || result.state === 'CANCELLED') throw new Error(`publish returned ${result.state}`);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
