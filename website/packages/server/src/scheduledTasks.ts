import { createDb } from '@/db';
import {
  dailyUserStats,
  globalDailyStats,
  mangaData,
  mangaStats,
  trackingIssues,
  userData,
  userStats,
} from '@/db/schema';
import { Environment } from '@/env';
import { and, count, eq, gte, inArray, lt, or, sql, sum } from 'drizzle-orm';
import { chunkArray, condValue } from '@/utils';
import { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '@/db/schema';
import { RequestLog, getLog, logConfigFromEnv, withLog } from '@/lib/logger';

export async function scheduled(event: ScheduledEvent, env: Environment, ctx: ExecutionContext) {
  // Runs rarely, so its line is always printed (sampleRate 1)
  const log = new RequestLog(
    { ...logConfigFromEnv(env), sampleRate: 1 },
    {
      kind: 'cron',
      cron: event.cron,
      requestId: crypto.randomUUID(),
      env: (env as { ENVIRONMENT?: string }).ENVIRONMENT,
      scheduledFor: new Date(event.scheduledTime).toISOString(),
    }
  );

  await withLog(log, async () => {
    const db = createDb(env);
    const date = today();
    log.set({ date });

    // allSettled: one snapshot failing shouldn't hide whether the other worked
    const results = await Promise.allSettled([
      timed('userStats', () => generateUserStatsSnapshot(db, date)),
      timed('globalStats', () => generateGlobalStatsSnapshot(db, date)),
      timed('pruneTrackingIssues', () => pruneTrackingIssues(db)),
    ]);
    const failed = results.filter((r) => r.status === 'rejected');
    log.flush({ outcome: failed.length ? 'failed' : 'ok' });
    // Rethrow so the invocation still counts as failed in the Workers dashboard
    if (failed.length) throw (failed[0] as PromiseRejectedResult).reason;
  });
}

/** Extension tracking issue reports are kept this long (admin page "Tracking issues") */
export const TRACKING_ISSUE_RETENTION_DAYS = 30;

async function pruneTrackingIssues(db: DrizzleD1Database<typeof schema>) {
  const cutoff = Date.now() - TRACKING_ISSUE_RETENTION_DAYS * 86_400_000;
  const result = await db.delete(trackingIssues).where(lt(trackingIssues.receivedAt, cutoff)).run();
  getLog().set({ prunedTrackingIssues: result.meta?.changes ?? 0 });
}

/** Run a cron step, recording its duration (and error) on the cron's log line. */
async function timed(step: string, fn: () => Promise<void>) {
  const log = getLog();
  const start = Date.now();
  try {
    await fn();
    log.set({ [`${step}Ms`]: Date.now() - start });
  } catch (err) {
    log.error(`${step} failed`, err, { step, [`${step}Ms`]: Date.now() - start });
    throw err;
  }
}

async function generateGlobalStatsSnapshot(db: DrizzleD1Database<typeof schema>, date: string) {
  const basicGlobalStats = (await db
    .select({
      mangaTracked: count(mangaData.mangaId),
      chaptersTracked: sum(mangaData.latestChapterText),
    })
    .from(mangaData)
    .where(eq(mangaData.useAltStatCalc, false))
    .get()) ?? { mangaTracked: 0, chaptersTracked: 0 };

  const totalsUser = (await db
    .select({
      totalChapsRead: sum(condValue(eq(userStats.type, 'chapsRead'), sql`${userStats.value}`)),
    })
    .from(userStats)
    .get()) ?? { totalChapsRead: 0 };

  const totalsManga = (await db
    .select({
      totalChapCount: sum(condValue(eq(mangaStats.type, 'chapCount'), sql`${mangaStats.value}`)),
      totalMangaCount: sum(condValue(eq(mangaStats.type, 'mangaCount'), sql`${mangaStats.value}`)),
    })
    .from(mangaStats)
    .where(gte(mangaStats.timestamp, thirtyDaysAgo()))
    .get()) ?? { totalChapCount: 0, totalMangaCount: 0 };

  const readChapters = await db
    .select({
      count: sum(condValue(eq(userStats.type, 'chapsRead'), sql`${userStats.value}`)),
    })
    .from(userStats)
    .where(gte(userStats.timestamp, thirtyDaysAgo()))
    .get();

  await db
    .insert(globalDailyStats)
    .values({
      date,
      mangaTracked: Number(basicGlobalStats.mangaTracked) ?? 0,
      totalChaptersTracked: Number(basicGlobalStats.chaptersTracked) ?? 0,
      totalChaptersRead: Number(totalsUser.totalChapsRead) ?? 0,
      newChapters30: Number(totalsManga.totalChapCount) ?? 0,
      newManga30: Number(totalsManga.totalMangaCount) ?? 0,
      chaptersRead30: Number(readChapters?.count) ?? 0,
    })
    .onConflictDoUpdate({
      target: [globalDailyStats.date],
      set: {
        mangaTracked: sql`excluded.mangaTracked`,
        totalChaptersTracked: sql`excluded.totalChaptersTracked`,
        totalChaptersRead: sql`excluded.totalChaptersRead`,
        newChapters30: sql`excluded.newChapters30`,
        newManga30: sql`excluded.newManga30`,
      },
    });
}

async function generateUserStatsSnapshot(db: DrizzleD1Database<typeof schema>, date: string) {
  const rows = await db
    .select({
      userID: userData.userID,
      currentIndex: userData.currentIndex,
      currentChap: userData.currentChap,
      chapterTextList: mangaData.chapterTextList,
      latest: mangaData.latestChapterText,
      useAlt: mangaData.useAltStatCalc,
      mangaId: userData.mangaId,
    })
    .from(userData)
    .leftJoin(mangaData, eq(userData.mangaId, mangaData.mangaId));

  const statsByUser = new Map<
    string,
    {
      totalCurrent: number;
      totalLatest: number;
    }
  >();

  const log = getLog();
  let skippedRows = 0;
  const skippedSamples: { userID: string; mangaId: unknown; err: string }[] = [];

  for (const row of rows) {
    try {
      const curr = calcCurrent(row);
      const last = calcLatest(row);

      if (!statsByUser.has(row.userID)) {
        statsByUser.set(row.userID, { totalCurrent: 0, totalLatest: 0 });
      }

      const data = statsByUser.get(row.userID)!;
      data.totalCurrent += parseChapterNumber(curr);
      data.totalLatest += safeNumber(last);
    } catch (error) {
      // Counted, with a few samples, instead of one log line per bad row
      skippedRows++;
      if (skippedSamples.length < 5) {
        skippedSamples.push({ userID: row.userID, mangaId: row.mangaId, err: String(error) });
      }
      continue; // Skip this row and continue with the next one
    }
  }

  log.set({ trackedRows: rows.length, users: statsByUser.size });
  if (skippedRows) {
    log.warn('Some tracked rows could not be counted', { skippedRows, skippedSamples });
  }

  const monthlyReads = await db
    .select({
      userID: userStats.userID,
      total: sql<number>`SUM(${userStats.value})`.as('total'),
    })
    .from(userStats)
    .where(and(eq(userStats.type, 'chapsRead'), gte(userStats.timestamp, thirtyDaysAgo())))
    .groupBy(userStats.userID);

  const monthReadsMap = new Map();
  for (const row of monthlyReads) {
    monthReadsMap.set(row.userID, row.total);
  }

  const values = [];

  for (const [userID, data] of statsByUser.entries()) {
    const totalCurrent = safeNumber(data.totalCurrent);
    const totalLatest = safeNumber(data.totalLatest);
    const backlog = safeNumber(totalLatest - totalCurrent);
    const pastMonthReads = safeNumber(monthReadsMap.get(userID) ?? 0);

    values.push({
      userID,
      date,
      totalCurrentChapters: totalCurrent,
      totalLatestChapters: totalLatest,
      backlog,
      pastMonthReads,
    });
  }

  for (const chunk of chunkArray(values, 100)) {
    await db
      .insert(dailyUserStats)
      .values(chunk)
      .onConflictDoUpdate({
        target: [dailyUserStats.userID, dailyUserStats.date],
        set: {
          totalCurrentChapters: sql`excluded.totalCurrentChapters`,
          totalLatestChapters: sql`excluded.totalLatestChapters`,
          backlog: sql`excluded.backlog`,
          pastMonthReads: sql`excluded.pastMonthReads`,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        },
      });
  }
}

const safeNumber = (num: number) => (Number.isNaN(num) ? 0 : num);

function today() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function thirtyDaysAgo() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString();
}

function parseChapterNumber(ch: unknown): number {
  const sanitized = String(ch).replace(/\.(?=.*\.)/g, '');
  return parseFloat(sanitized) || 0;
}

function calcCurrent(row: any) {
  // Extras numbered past the real chapters count as the last real one (latest is the ceiling)
  if (!row.useAlt) {
    const current = parseChapterNumber(row.currentChap);
    return row.latest == null ? current : Math.min(current, safeNumber(Number(row.latest)));
  }
  const chapters = row.chapterTextList.split(',');
  return parseChapterNumber(chapters[row.currentIndex]);
}

function calcLatest(row: any) {
  if (!row.useAlt) return parseInt(row.latest);
  const chapters = row.chapterTextList.split(',');
  return parseChapterNumber(chapters[chapters.length - 1]);
}
