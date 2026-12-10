#!/usr/bin/env node
/**
 * Zips the extension's source code for Mozilla's review (they need it because Plasmo bundles and
 * minifies the build). Contains exactly the files git tracks or would track in this folder, so
 * nothing .gitignore'd (node_modules, build, .plasmo, .env files) and no .zip files.
 *
 * Reviewers also need the PLASMO_PUBLIC_* values the build was made with. Those are compiled into
 * the extension anyway (PLASMO_PUBLIC_ means "public"), so they're copied into the zip's
 * .env.production; any other variables in the local file are left out.
 *
 *   pnpm package:source            -> manga-tracker-extension-source.zip
 *   node scripts/package-source.mjs <out.zip>
 *
 * release:firefox runs this and uploads the zip with the signing request.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'manga-tracker-extension-source.zip'));

// Tracked files plus untracked ones that aren't ignored; minus files deleted locally and zips
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !f.endsWith('.zip') && existsSync(join(root, f)))
  // Store screenshots and their sources: not part of the build
  .filter((f) => !f.startsWith('store-listing/'));
if (!files.includes('package.json') || !files.includes('pnpm-lock.yaml')) {
  console.error('package.json or pnpm-lock.yaml missing from the file list; is this the extension folder of a git checkout?');
  process.exit(1);
}

rmSync(out, { force: true });
execFileSync('zip', ['-q', '-X', out, '-@'], { cwd: root, input: files.join('\n') });

// Public build values, so the reviewer's build matches the submitted one
const envPath = join(root, '.env.production');
const publicEnv = existsSync(envPath)
  ? readFileSync(envPath, 'utf8')
      .split('\n')
      .filter((line) => /^PLASMO_PUBLIC_[A-Z0-9_]*=/.test(line.trim()))
  : [];
if (publicEnv.length) {
  const tmp = mkdtempSync(join(tmpdir(), 'ext-src-'));
  writeFileSync(join(tmp, '.env.production'), `# Public build values (compiled into the extension)\n${publicEnv.join('\n')}\n`);
  execFileSync('zip', ['-q', '-X', out, '.env.production'], { cwd: tmp });
  rmSync(tmp, { recursive: true, force: true });
} else {
  console.warn('No PLASMO_PUBLIC_* values in .env.production; reviewers will have to set them from .env.example');
}

console.log(`${out}: ${files.length} files${publicEnv.length ? ' + .env.production (public values only)' : ''}`);
