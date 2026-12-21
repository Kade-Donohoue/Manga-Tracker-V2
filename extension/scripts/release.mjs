#!/usr/bin/env node
/**
 * Guided release of both browsers: walks through RELEASING.md's steps and asks before each one
 * that changes anything.
 *
 *   pnpm release            version bump, Firefox lint, commit, Chrome submit, Firefox release
 *   pnpm release --finish   once Chrome's review passed: turn on the site's "update available"
 *                           notice (EXTENSION_CHROME_VERSION) and deploy the server
 *
 * Every question takes y (do it), s (skip this step) or q (stop here). Nothing is pushed: push
 * the release commit yourself when you're happy with it.
 * Uses the same settings as release:firefox / release:chrome (extension/.env.release).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { loadReleaseEnv } from './release-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..');
const wranglerPath = join(repo, 'website', 'packages', 'server', 'wrangler.jsonc');
loadReleaseEnv(root);
const siteUrl = (process.env.SITE_URL ?? 'https://manga.kdonohoue.com').replace(/\/$/, '');

if (!process.stdin.isTTY) {
  console.error('This asks questions as it goes: run it in a terminal (or use pnpm release:all).');
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

function stop(msg = 'Stopped. Nothing after this point was done.') {
  console.log(`\n${msg}`);
  rl.close();
  process.exit(0);
}

/** y / s / q, or one of `choices` (single letters); returns the letter */
async function ask(question, choices = { y: 'yes', s: 'skip', q: 'quit' }) {
  const keys = Object.keys(choices);
  const hint = keys.map((k) => `${k}=${choices[k]}`).join(', ');
  for (;;) {
    let answer;
    try {
      answer = (await rl.question(`${bold('?')} ${question} [${hint}] `)).trim();
    } catch {
      stop(); // input closed (Ctrl-D)
    }
    if (keys.includes(answer)) {
      if (answer === 'q') stop();
      return answer;
    }
    console.log(`  Type one of: ${keys.join(', ')}`);
  }
}

function step(n, title) {
  console.log(`\n${bold(`── ${n}. ${title} `.padEnd(72, '─'))}`);
}

/** Runs a command with its output shown; true if it succeeded */
function run(cmd, args, cwd = root) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  return spawnSync(cmd, args, { cwd, stdio: 'inherit' }).status === 0;
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const readVersion = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

function writeVersion(version) {
  const file = join(root, 'package.json');
  const text = readFileSync(file, 'utf8');
  // Only the version line, so the rest of the file keeps its formatting
  writeFileSync(file, text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`));
}

const parse = (v) => (v ?? '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};
const bump = (v, part) => {
  const [major, minor, patch] = parse(v);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

/** What the site says is out now: { chrome, firefox } (nulls if it can't be reached) */
async function liveVersions() {
  try {
    const resp = await fetch(`${siteUrl}/api/extension/latest`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } catch (err) {
    console.log(`  (couldn't read ${siteUrl}/api/extension/latest: ${err.message})`);
    return { chrome: null, firefox: null };
  }
}

// ---- pnpm release --finish ---------------------------------------------------------------------

async function finish() {
  const version = readVersion();
  step(1, `Is Chrome v${version} live?`);
  const status = spawnSync('node', [join(root, 'scripts', 'release-chrome.mjs'), '--status'], {
    cwd: root,
    encoding: 'utf8',
  });
  process.stdout.write(status.stdout ?? '');
  process.stderr.write(status.stderr ?? '');
  if (status.status !== 0) stop("Couldn't read the Chrome Web Store status (see above).");
  if (!status.stdout.includes(`v${version} is live`)) {
    stop(`v${version} isn't live on Chrome yet. Run pnpm release --finish again once review passes.`);
  }

  step(2, 'Turn on the "update available" notice for Chrome users');
  const text = readFileSync(wranglerPath, 'utf8');
  const current = /"EXTENSION_CHROME_VERSION"\s*:\s*"([^"]*)"/.exec(text)?.[1];
  if (current === undefined) stop(`EXTENSION_CHROME_VERSION not found in ${wranglerPath}; set it by hand.`);
  if (current === version) {
    console.log(`wrangler.jsonc already says ${version}.`);
  } else if ((await ask(`Set EXTENSION_CHROME_VERSION ${current} → ${version} in wrangler.jsonc?`)) === 'y') {
    writeFileSync(
      wranglerPath,
      text.replace(/("EXTENSION_CHROME_VERSION"\s*:\s*")[^"]*(")/, `$1${version}$2`)
    );
    console.log('  Updated (not committed).');
  }

  step(3, 'Deploy the server');
  if ((await ask('Run pnpm deploy:server (production)?')) === 'y') {
    if (!run('pnpm', ['deploy:server'], repo)) stop('The deploy failed (see above).');
  }

  step(4, 'Check');
  const live = await liveVersions();
  console.log(`  Site says: Chrome ${live.chrome ?? '?'}, Firefox ${live.firefox ?? '?'}`);
  if (live.chrome !== version) console.log('  (The site caches this for 5 minutes.)');
  stop('Done.');
}

// ---- pnpm release ------------------------------------------------------------------------------

async function release() {
  let version = readVersion();
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  const live = await liveVersions();
  const latest = [live.chrome, live.firefox].filter(Boolean).sort(compare).at(-1) ?? null;

  console.log(bold('Tomari extension release'));
  console.log(`  package.json: v${version}   branch: ${branch}`);
  console.log(`  out now:      Chrome ${live.chrome ?? '?'}, Firefox ${live.firefox ?? '?'}`);

  // 1. Version
  step(1, 'Version');
  const needsBump = latest !== null && compare(version, latest) <= 0;
  if (needsBump) console.log(`v${version} isn't newer than v${latest}: both stores would refuse it.`);
  const base = latest && compare(latest, version) > 0 ? latest : version;
  const choice = await ask(`Version to release (now v${version})?`, {
    p: `patch ${bump(base, 'patch')}`,
    m: `minor ${bump(base, 'minor')}`,
    M: `major ${bump(base, 'major')}`,
    ...(needsBump ? {} : { k: `keep ${version}` }),
    q: 'quit',
  });
  if (choice !== 'k') {
    version = bump(base, { p: 'patch', m: 'minor', M: 'major' }[choice]);
    writeVersion(version);
    console.log(`  package.json is now v${version}.`);
  }

  // 2. Lint
  step(2, "Mozilla's checks (Firefox build + linter)");
  if ((await ask('Build Firefox and lint it?')) === 'y') {
    if (!run('node', [join(root, 'scripts', 'lint-firefox.mjs')])) {
      stop('Mozilla would refuse this build (see the errors above). Fix them and run again.');
    }
    if ((await ask('Carry on?', { y: 'yes', q: 'quit' })) !== 'y') stop();
  }

  // 3. Commit
  step(3, `Commit "extension: v${version}"`);
  const changes = git('status', '--short', '--', '.');
  if (!changes) {
    console.log('Nothing to commit in extension/.');
  } else {
    console.log(changes);
    console.log('Mozilla gets the source as it is in this folder now (committed or not);');
    console.log('committing keeps what shipped findable in git.');
    const how = await ask('Commit?', {
      a: 'all changes above',
      v: 'package.json only',
      s: 'skip',
      q: 'quit',
    });
    if (how !== 's') {
      const paths = how === 'a' ? ['.'] : ['package.json'];
      if (!run('git', ['add', '--', ...paths]) || !run('git', ['commit', '-m', `extension: v${version}`, '--', ...paths])) {
        stop('The commit failed (see above).');
      }
    }
  }

  // 4. Chrome pre-check: a version Chrome refuses shouldn't hold up (or follow) a Firefox release
  step(4, 'Can Chrome take this version?');
  const chromeOk = run('node', [join(root, 'scripts', 'release-chrome.mjs'), '--check']);
  if (!chromeOk) {
    console.log("Chrome can't take it right now (see above).");
    if ((await ask('Release Firefox anyway?', { y: 'yes', q: 'quit' })) !== 'y') stop();
  }

  // 5. Both questions now, so the rest runs without you (Firefox's signing wait takes minutes)
  step(5, 'Release');
  console.log('Chrome is submitted first (its review takes hours either way), then Firefox, which');
  console.log("waits for Mozilla's automated review (~5 min) and publishes the .xpi and updates.json to R2.");
  console.log('A signed Firefox version can never be signed again.');
  const doChrome = chromeOk && (await ask(`Submit Chrome v${version} for review?`)) === 'y';
  const doFirefox = (await ask(`Release Firefox v${version}?`)) === 'y';

  // 6. Chrome
  step(6, `Submit Chrome v${version} for review`);
  let chromeDone = false;
  if (!chromeOk) console.log('Skipped: Chrome refused this version in step 4.');
  else if (!doChrome) console.log('Skipped.');
  else {
    chromeDone = run('pnpm', ['release:chrome']);
    if (!chromeDone) console.log('The Chrome submit failed (see above); carrying on with Firefox.');
  }

  // 7. Firefox
  step(7, `Release Firefox v${version}`);
  let firefoxDone = false;
  if (!doFirefox) console.log('Skipped.');
  else {
    firefoxDone = run('pnpm', ['release:firefox']);
    if (!firefoxDone) console.log('The Firefox release failed (see above; RELEASING.md > Releasing by hand).');
  }

  // 8. What's left
  step(8, 'Next');
  console.log(`  Firefox: ${firefoxDone ? 'released; installed copies update within a day' : 'not released'}`);
  console.log(`  Chrome:  ${chromeDone ? 'in review (hours to days)' : 'not submitted'}`);
  if (chromeDone) {
    console.log(`\nOnce Chrome's review passes: ${bold('pnpm release --finish')}`);
    console.log('(turns on the site\'s "update available" notice for Chrome users and deploys).');
  }
  if (branch !== 'HEAD') console.log(`Push the release commit when you're ready: git push (branch ${branch}).`);
  rl.close();
}

await (process.argv.includes('--finish') ? finish() : release());
