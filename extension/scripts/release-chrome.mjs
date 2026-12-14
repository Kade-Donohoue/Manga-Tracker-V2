#!/usr/bin/env node
/**
 * Builds the Chrome extension, uploads it to the Chrome Web Store and submits it for review
 * (Chrome Web Store API v2). Google publishes it once review passes.
 *
 *   pnpm release:chrome            build, upload, submit
 *   pnpm release:chrome --status   what's published / in review now (changes nothing)
 *   pnpm release:chrome --check    whether this version could be submitted now (changes nothing)
 *
 * Settings, from the environment or extension/.env.release (gitignored):
 *   CWS_SERVICE_ACCOUNT_KEY  path to the service account's JSON key (Google Cloud > IAM >
 *                            Service Accounts > Keys); the account's email must be added in the
 *                            Developer Dashboard > Account
 *   CWS_PUBLISHER_ID         from the Developer Dashboard URL (.../devconsole/<publisher id>)
 *   CWS_EXTENSION_ID         the item's 32-letter id
 *
 * Bump "version" in package.json first: the store refuses a version it already has.
 * Once the new version is live, set EXTENSION_CHROME_VERSION in the server's wrangler.jsonc
 * (env.production.vars) and redeploy, for the site's "update available" notice.
 */
import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReleaseEnv } from './release-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
loadReleaseEnv(root);

const statusOnly = process.argv.includes('--status');
const checkOnly = process.argv.includes('--check');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const zipPath = join(root, 'manga-tracker-extension-chrome.zip');
const keyPath = (process.env.CWS_SERVICE_ACCOUNT_KEY ?? '').replace(/^~(?=\/)/, homedir());
const publisherId = process.env.CWS_PUBLISHER_ID ?? '';
const extensionId = process.env.CWS_EXTENSION_ID ?? '';

const API = 'https://chromewebstore.googleapis.com';
const ITEM = `publishers/${publisherId}/items/${extensionId}`;
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
process.on('uncaughtException', (err) => fail(err.message));

if (!keyPath || !publisherId || !extensionId)
  fail('Set CWS_SERVICE_ACCOUNT_KEY, CWS_PUBLISHER_ID and CWS_EXTENSION_ID (e.g. in extension/.env.release)');
if (!existsSync(keyPath)) fail(`Service account key not found: ${keyPath}`);
if (!/^[a-p]{32}$/.test(extensionId)) fail('CWS_EXTENSION_ID should be 32 letters a-p (the item id, not the publisher id)');

// ---- Auth: service account JWT -> access token ----------------------------------------------

async function accessToken() {
  const key = JSON.parse(readFileSync(keyPath, 'utf8'));
  if (key.type !== 'service_account' || !key.private_key || !key.client_email)
    fail(`${keyPath} is not a service account key (JSON with private_key and client_email)`);
  const tokenUri = key.token_uri || 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');

  const resp = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || !body.access_token)
    fail(`Google refused the service account key (${resp.status}): ${body.error_description || body.error || 'no token'}`);
  return { token: body.access_token, email: key.client_email };
}

/** A Chrome Web Store API call; Google's error message on failure */
async function cws(token, method, url, { body, headers = {} } = {}) {
  const resp = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body });
  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!resp.ok) {
    const msg = json.error?.message || json.raw?.slice(0, 300) || `HTTP ${resp.status}`;
    const hint =
      resp.status === 403 || resp.status === 401
        ? '\n  Check the service account email is added in the Developer Dashboard > Account, and the Chrome Web Store API is enabled in its Google Cloud project.'
        : resp.status === 404
          ? '\n  Check CWS_PUBLISHER_ID and CWS_EXTENSION_ID.'
          : '';
    throw new Error(`${method} ${url.replace(API, '')} failed (${resp.status}): ${msg}${hint}`);
  }
  return json;
}

const fetchStatus = (token) => cws(token, 'GET', `${API}/v2/${ITEM}:fetchStatus`);
const versionsOf = (rev) => (rev?.distributionChannels ?? []).map((c) => c.crxVersion).filter(Boolean);
const describe = (rev) =>
  rev ? `${rev.state}${versionsOf(rev).length ? ` (v${versionsOf(rev).join(', v')})` : ''}` : 'none';

// ---- Run ------------------------------------------------------------------------------------

const { token, email } = await accessToken();
const status = await fetchStatus(token);
console.log(`Chrome Web Store item ${extensionId} (as ${email})`);
console.log(`  published: ${describe(status.publishedItemRevisionStatus)}`);
console.log(`  submitted: ${describe(status.submittedItemRevisionStatus)}`);
if (status.takenDown) console.log('  ⚠ the item is taken down');
if (status.warned) console.log('  ⚠ the item has a policy warning (see the Developer Dashboard)');

if (statusOnly) {
  const live = versionsOf(status.publishedItemRevisionStatus);
  if (live.includes(version))
    console.log(`\nv${version} is live. Set EXTENSION_CHROME_VERSION to "${version}" in wrangler.jsonc and run pnpm deploy:server.`);
  process.exit(0);
}

// Refuse what the store would refuse anyway, before building
const submitted = status.submittedItemRevisionStatus;
if (versionsOf(status.publishedItemRevisionStatus).includes(version) || versionsOf(submitted).includes(version))
  fail(`v${version} is already in the store. Bump "version" in package.json.`);
if (submitted?.state === 'PENDING_REVIEW')
  fail(`Another version (${describe(submitted)}) is still in review; wait for it, or cancel it in the Developer Dashboard.`);
if (checkOnly) {
  console.log(`\n✔ v${version} can be submitted.`);
  process.exit(0);
}

console.log(`\n$ pnpm build && pnpm package:chrome`);
execFileSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' });
execFileSync('pnpm', ['package:chrome'], { cwd: root, stdio: 'inherit' });
const zipManifest = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' }));
if (zipManifest.version !== version) fail(`The zip says v${zipManifest.version}, package.json says v${version}`);

console.log(`\nUploading v${version}...`);
const upload = await cws(token, 'POST', `${API}/upload/v2/${ITEM}:upload?uploadType=media`, {
  body: readFileSync(zipPath),
  headers: { 'content-type': 'application/zip' },
});
let state = upload.uploadState;
for (let i = 0; /IN_PROGRESS/.test(state ?? '') && i < 60; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  state = (await fetchStatus(token)).lastAsyncUploadState;
}
if (state !== 'SUCCEEDED') fail(`Upload ${state === 'FAILED' ? 'failed' : `did not finish (${state})`}; see the Developer Dashboard for why`);
console.log(`  uploaded (v${upload.crxVersion ?? version})`);

console.log('Submitting for review...');
const published = await cws(token, 'POST', `${API}/v2/${ITEM}:publish`, {
  body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
  headers: { 'content-type': 'application/json' },
});
for (const w of published.warningInfo?.warnings ?? []) console.log(`  ⚠ ${w.reason}: ${w.description}`);

console.log(`\n✔ v${version}: ${published.state ?? 'submitted'}`);
console.log('Google publishes it when review passes (hours to days). Check with: pnpm release:chrome --status');
console.log(`Once it's live: set EXTENSION_CHROME_VERSION to "${version}" in wrangler.jsonc and run pnpm deploy:server.`);
