#!/usr/bin/env node
/**
 * Copy one user's reading data onto another user in the DEV database (dev-manga-v2).
 *
 *   pnpm db:copy-user <sourceUserId> <destUserId>
 *
 * Copies categories, the manga list (progress, titles, covers), stats history, reading times
 * and daily stats. The destination's existing copies of those are replaced, not merged.
 * Not copied: account/login, sessions, API keys, friends, push subscriptions, requests,
 * recommendations.
 *
 * Always runs without `-e`, so it can only touch the dev database.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [source, dest] = process.argv.slice(2);
if (!source || !dest) {
  console.error('Usage: pnpm db:copy-user <sourceUserId> <destUserId>');
  process.exit(1);
}
if (source === dest) {
  console.error('Source and destination are the same user.');
  process.exit(1);
}
// IDs are inlined into the SQL (wrangler d1 execute has no parameters), so allow only ID characters
for (const id of [source, dest]) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    console.error(`Not a valid user ID: ${id}`);
    process.exit(1);
  }
}

const d1 = (args) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--remote', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

const query = (sql) => JSON.parse(d1(['--json', '--command', sql]))[0].results;

const users = query(`SELECT id, name FROM user WHERE id IN ('${source}', '${dest}')`);
const name = (id) => users.find((u) => u.id === id)?.name;
for (const id of [source, dest]) {
  if (!name(id)) {
    console.error(`No user with ID ${id} in the dev database.`);
    process.exit(1);
  }
}

const now = Date.now();
const sql = `
DELETE FROM readingTimes WHERE userID = '${dest}';
DELETE FROM userStats WHERE userID = '${dest}';
DELETE FROM dailyUserStats WHERE userID = '${dest}';
DELETE FROM userData WHERE userID = '${dest}';
DELETE FROM userCategories WHERE userID = '${dest}';

INSERT INTO userCategories (userID, label, value, color, stats, public, position)
  SELECT '${dest}', label, value, color, stats, public, position
  FROM userCategories WHERE userID = '${source}';

INSERT INTO userData (userID, mangaId, userTitle, currentIndex, currentChap, userCat, interactTime, addedAt, userCoverIndex, userCoverMangaId)
  SELECT '${dest}', mangaId, userTitle, currentIndex, currentChap, userCat, interactTime, addedAt, userCoverIndex, userCoverMangaId
  FROM userData WHERE userID = '${source}';

INSERT INTO userStats (type, timestamp, mangaId, userID, value)
  SELECT type, timestamp, mangaId, '${dest}', value
  FROM userStats WHERE userID = '${source}';

INSERT INTO readingTimes (userID, mangaId, chapterIndex, timeSpent, timestamp)
  SELECT '${dest}', mangaId, chapterIndex, timeSpent, timestamp
  FROM readingTimes WHERE userID = '${source}';

INSERT INTO dailyUserStats (userID, date, totalCurrentChapters, totalLatestChapters, backlog, pastMonthReads, updatedAt)
  SELECT '${dest}', date, totalCurrentChapters, totalLatestChapters, backlog, pastMonthReads, updatedAt
  FROM dailyUserStats WHERE userID = '${source}';

-- Tell the destination's open tabs to refetch
INSERT INTO userSync (userID, scope, updatedAt) VALUES ('${dest}', 'manga', ${now}), ('${dest}', 'categories', ${now})
  ON CONFLICT (userID, scope) DO UPDATE SET updatedAt = excluded.updatedAt;
`;

console.log(`Copying ${name(source)} (${source}) -> ${name(dest)} (${dest}) in dev...`);
const dir = mkdtempSync(join(tmpdir(), 'copy-user-'));
try {
  const file = join(dir, 'copy.sql');
  writeFileSync(file, sql);
  d1(['--file', file, '--yes']);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const counts = query(`SELECT
  (SELECT count(*) FROM userCategories WHERE userID = '${dest}') AS categories,
  (SELECT count(*) FROM userData WHERE userID = '${dest}') AS manga,
  (SELECT count(*) FROM userStats WHERE userID = '${dest}') AS stats,
  (SELECT count(*) FROM readingTimes WHERE userID = '${dest}') AS readingTimes,
  (SELECT count(*) FROM dailyUserStats WHERE userID = '${dest}') AS dailyStats`)[0];
console.log('Done. Destination now has:', counts);
