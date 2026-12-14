#!/usr/bin/env node
/**
 * Builds the Firefox extension and runs Mozilla's linter on it (the same checks as an upload to
 * addons.mozilla.org), as a self-hosted add-on like release:firefox signs it.
 *
 *   pnpm lint:firefox              build, then lint
 *   pnpm lint:firefox --no-build   lint the existing build/firefox-mv2-prod
 *
 * Exits 1 on errors (Mozilla would refuse the upload). Warnings are printed, not fatal; ones known
 * to be harmless are marked "expected".
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = join(root, 'build', 'firefox-mv2-prod');

/** Warnings that don't need fixing, and why */
const EXPECTED = [
  {
    code: 'UNSAFE_VAR_ASSIGNMENT',
    file: /^popup\./,
    why: "React's own code in the popup bundle",
  },
];

if (!process.argv.includes('--no-build')) {
  console.log('$ pnpm build:firefox');
  execFileSync('pnpm', ['build:firefox'], { cwd: root, stdio: 'inherit' });
}

console.log('\n$ web-ext lint --self-hosted');
let report;
try {
  const out = execFileSync(
    'pnpm',
    ['dlx', 'web-ext@10.8.0', 'lint', '--self-hosted', '--output', 'json', '--source-dir', buildDir],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 }
  );
  report = JSON.parse(out.slice(out.indexOf('{')));
} catch (err) {
  // web-ext exits non-zero when there are errors; its report is still on stdout
  const out = String(err.stdout ?? '');
  if (!out.includes('{')) {
    console.error(`\n✖ The linter didn't run: ${err.message}`);
    process.exit(1);
  }
  report = JSON.parse(out.slice(out.indexOf('{')));
}

const where = (m) => (m.file ? ` (${m.file}${m.line ? `:${m.line}` : ''})` : '');
const expected = (m) => EXPECTED.find((e) => e.code === m.code && e.file.test(m.file ?? ''));

for (const m of report.errors) console.log(`  ✖ error   ${m.code}: ${m.message}${where(m)}`);
for (const m of report.warnings) {
  const known = expected(m);
  console.log(
    `  ${known ? '·' : '⚠'} warning ${m.code}: ${m.message}${where(m)}${known ? ` [expected: ${known.why}]` : ''}`
  );
}
for (const m of report.notices) console.log(`  · notice  ${m.code}: ${m.message}${where(m)}`);

const unexpected = report.warnings.filter((m) => !expected(m)).length;
if (report.errors.length) {
  console.error(`\n✖ ${report.errors.length} error(s): Mozilla would refuse this upload.`);
  process.exit(1);
}
console.log(
  `\n✔ No errors. ${report.warnings.length} warning(s)` +
    (unexpected ? `, ${unexpected} not on the expected list: look at them before releasing.` : ', all expected.')
);
