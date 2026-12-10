// Shared by the release scripts: settings from extension/.env.release (gitignored), so keys and
// IDs don't have to be typed each time. Variables already set in the environment win.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadReleaseEnv(root) {
  const file = join(root, '.env.release');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
