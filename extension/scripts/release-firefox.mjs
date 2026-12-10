#!/usr/bin/env node
/**
 * Builds the Firefox extension, has Mozilla sign it as an unlisted add-on, and publishes the
 * signed .xpi plus updates.json to R2, where the site serves them from
 * /api/extension/firefox/ (see website/packages/server/src/routes/api/extension.routes.ts).
 * Installed copies find the new version through the manifest's gecko.update_url.
 *
 * Needs AMO API credentials (addons.mozilla.org > Developer Hub > Manage API Keys):
 *   AMO_JWT_ISSUER=user:12345:67 AMO_JWT_SECRET=... pnpm release:firefox
 * or put them (and R2_BUCKET) in extension/.env.release (gitignored) and run pnpm release:firefox.
 * Optional: R2_BUCKET (default dev-manga-image), SITE_URL (default https://manga.kdonohoue.com).
 *
 * Bump "version" in package.json first: a signed version can't be re-signed or replaced.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReleaseEnv } from './release-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Settings from extension/.env.release: AMO_JWT_ISSUER, AMO_JWT_SECRET, R2_BUCKET, SITE_URL
loadReleaseEnv(root);
const serverDir = join(root, '..', 'website', 'packages', 'server');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const version = pkg.version;
const addonId = pkg.manifest?.browser_specific_settings?.gecko?.id;
const bucket = process.env.R2_BUCKET ?? 'dev-manga-image';
const siteUrl = (process.env.SITE_URL ?? 'https://manga.kdonohoue.com').replace(/\/$/, '');
const { AMO_JWT_ISSUER, AMO_JWT_SECRET } = process.env;

const fileName = `tomari-${version}.xpi`;
const r2Prefix = 'extension/firefox';
const workDir = join(root, 'release-firefox');

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

const SECRETS = [AMO_JWT_SECRET].filter(Boolean);
/** A command line as printed: secrets replaced, in case one is ever passed as an argument */
const shown = (text) => SECRETS.reduce((t, secret) => t.split(secret).join('***'), text);

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${shown(`${cmd} ${args.join(' ')}`)}`);
  try {
    return execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
  } catch (err) {
    // execFileSync's error repeats the full command line (secrets included); throw a clean one.
    // Callers may catch it (a missing updates.json on the first release is expected).
    throw new Error(`${shown(cmd)} ${shown(args[0] ?? '')} failed (exit ${err.status ?? err.signal ?? '?'}); see the output above`);
  }
}

// Anything not caught: a short message, no stack (and no secrets)
process.on('uncaughtException', (err) => fail(shown(err.message)));

function wrangler(args) {
  return run('pnpm', ['exec', 'wrangler', ...args], { cwd: serverDir });
}

if (!addonId) fail('package.json manifest.browser_specific_settings.gecko.id is not set');
if (!AMO_JWT_ISSUER || !AMO_JWT_SECRET) fail('Set AMO_JWT_ISSUER and AMO_JWT_SECRET');

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

// 1. The current updates.json, to append to (and to refuse a version that's already out)
const updatesPath = join(workDir, 'updates.json');
let updates = { addons: { [addonId]: { updates: [] } } };
try {
  wrangler([
    'r2',
    'object',
    'get',
    `${bucket}/${r2Prefix}/updates.json`,
    '--remote',
    '--file',
    updatesPath,
  ]);
  updates = JSON.parse(readFileSync(updatesPath, 'utf8'));
  updates.addons[addonId] ??= { updates: [] };
} catch {
  console.log('No updates.json yet; starting a new one.');
}
if (updates.addons[addonId].updates.some((u) => u.version === version)) {
  fail(`Version ${version} is already released. Bump "version" in package.json.`);
}

// 2. Production build (uses .env.production, so it talks to the live server)
run('pnpm', ['clean:build']);
run('pnpm', ['build:firefox']);

// Mozilla reviews the source of bundled/minified code: send exactly what's in git with it
const sourceZip = join(workDir, 'source.zip');
run('node', [join(root, 'scripts', 'package-source.mjs'), sourceZip]);

// 3. Signing. Unlisted add-ons get automated review only and are never listed on AMO.
const signedDir = join(workDir, 'signed');
run('pnpm', [
  'dlx',
  // 8.x sends the upload without its file name on Node 22+ ("Unsupported file type"); 10.x is fine
  'web-ext@10.8.0',
  'sign',
  '--channel=unlisted',
  '--source-dir',
  join(root, 'build', 'firefox-mv2-prod'),
  '--artifacts-dir',
  signedDir,
  '--upload-source-code',
  sourceZip,
], {
  // Keys go in the environment, not the arguments, so they never show up in logs or `ps`
  env: { ...process.env, WEB_EXT_API_KEY: AMO_JWT_ISSUER, WEB_EXT_API_SECRET: AMO_JWT_SECRET },
});
const signed = existsSync(signedDir)
  ? readdirSync(signedDir).filter((f) => f.endsWith('.xpi'))
  : [];
if (signed.length !== 1) fail(`Expected one signed .xpi in ${signedDir}, found ${signed.length}`);
const xpiPath = join(workDir, fileName);
copyFileSync(join(signedDir, signed[0]), xpiPath);

// 4. Upload the .xpi first, so updates.json never points at a missing file
wrangler([
  'r2',
  'object',
  'put',
  `${bucket}/${r2Prefix}/${fileName}`,
  '--remote',
  '--file',
  xpiPath,
  '--content-type',
  'application/x-xpinstall',
]);

updates.addons[addonId].updates.push({
  version,
  update_link: `${siteUrl}/api/extension/firefox/${fileName}`,
});
writeFileSync(updatesPath, JSON.stringify(updates, null, 2));
wrangler([
  'r2',
  'object',
  'put',
  `${bucket}/${r2Prefix}/updates.json`,
  '--remote',
  '--file',
  updatesPath,
  '--content-type',
  'application/json',
]);

console.log(`\n✔ Released ${version}: ${siteUrl}/api/extension/firefox/${fileName}`);
