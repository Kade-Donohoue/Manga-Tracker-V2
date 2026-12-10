import { and, asc, eq, inArray } from 'drizzle-orm';
import { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '@/db/schema';
import { mangaData, readingTimes, userData } from '@/db/schema';
import { filterReadingTimes, type TimedRead } from './readingTimeFilter';

export { READ_TIME_RULES } from './readingTimeFilter';

export interface ReadingTimeStats {
  /** Reads that counted / were filtered out as outliers. */
  timedChapters: number;
  excludedChapters: number;
  avgPerChapterMs: number | null;
  /** Average over the last 30 days, and the 30 days before that (for the trend arrow). */
  avgPerChapter30Ms: number | null;
  priorAvgPerChapter30Ms: number | null;
  time30Ms: number;
  totalMs: number;
  /** Timestamp of the first timed read: stats only cover reads since then. */
  trackingSince: string | null;
  /** Series you've spent the most time on. */
  topSeries: { mangaId: string; name: string; totalMs: number; chapters: number; avgMs: number }[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
// SQLite CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" in UTC
const parseTimestamp = (ts: string) => Date.parse(`${ts.replace(' ', 'T')}Z`);
const avg = (reads: TimedRead[]) =>
  reads.length ? reads.reduce((s, r) => s + r.timeSpent, 0) / reads.length : null;

export async function getReadingTimeStats(
  db: DrizzleD1Database<typeof schema>,
  userID: string,
  now = Date.now()
): Promise<ReadingTimeStats> {
  const reads = await db
    .select({
      mangaId: readingTimes.mangaId,
      timeSpent: readingTimes.timeSpent,
      timestamp: readingTimes.timestamp,
    })
    .from(readingTimes)
    .where(eq(readingTimes.userID, userID))
    .orderBy(asc(readingTimes.timestamp), asc(readingTimes.id));

  const { kept, excluded } = filterReadingTimes(reads);

  const last30 = kept.filter((r) => now - parseTimestamp(r.timestamp) <= 30 * DAY_MS);
  const prior30 = kept.filter((r) => {
    const age = now - parseTimestamp(r.timestamp);
    return age > 30 * DAY_MS && age <= 60 * DAY_MS;
  });

  const perSeries = new Map<string, { totalMs: number; chapters: number }>();
  for (const r of kept) {
    const s = perSeries.get(r.mangaId) ?? { totalMs: 0, chapters: 0 };
    s.totalMs += r.timeSpent;
    s.chapters += 1;
    perSeries.set(r.mangaId, s);
  }
  const top = [...perSeries.entries()].sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 5);

  const names = new Map<string, string>();
  if (top.length) {
    const ids = top.map(([id]) => id);
    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        userTitle: userData.userTitle,
      })
      .from(mangaData)
      .leftJoin(userData, and(eq(userData.mangaId, mangaData.mangaId), eq(userData.userID, userID)))
      .where(inArray(mangaData.mangaId, ids));
    for (const r of rows) names.set(r.mangaId, r.userTitle || r.mangaName);
  }

  return {
    timedChapters: kept.length,
    excludedChapters: excluded,
    avgPerChapterMs: avg(kept),
    avgPerChapter30Ms: avg(last30),
    priorAvgPerChapter30Ms: avg(prior30),
    time30Ms: last30.reduce((s, r) => s + r.timeSpent, 0),
    totalMs: kept.reduce((s, r) => s + r.timeSpent, 0),
    trackingSince: reads[0]?.timestamp ?? null,
    topSeries: top.map(([mangaId, s]) => ({
      mangaId,
      name: names.get(mangaId) ?? 'Unknown manga',
      totalMs: s.totalMs,
      chapters: s.chapters,
      avgMs: s.totalMs / s.chapters,
    })),
  };
}
