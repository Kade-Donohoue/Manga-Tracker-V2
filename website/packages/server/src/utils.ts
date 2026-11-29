import { eq, and, or, SQL, sql, desc, gte, inArray, ne, getTableColumns } from 'drizzle-orm';
import { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '@/db/schema';
import {
  dailyUserStats,
  globalDailyStats,
  mangaData,
  mangaStats,
  userData,
  userStats,
} from '@/db/schema';
import { UpdateData } from './schemas/zodSchemas';

export function friendPairCondition(
  a: string,
  b: string,
  table: {
    senderId: any;
    receiverId: any;
  }
) {
  return or(
    and(eq(table.senderId, a), eq(table.receiverId, b)),
    and(eq(table.senderId, b), eq(table.receiverId, a))
  );
}

export const cond = (condition: SQL | undefined) =>
  sql`CASE WHEN ${condition ?? sql`0`} THEN 1 ELSE 0 END`;

export const condValue = (condition: SQL | undefined, value: SQL) =>
  sql`CASE WHEN ${condition ?? sql`0`} THEN ${value} ELSE 0 END`;

export function chunkArray<T>(arr: T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunk size must be > 0');
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

//STATS
interface LiveUserStats {
  readChapters: number;
  trackedChapters: number;
  chaptersUnread: number;
  readThisMonth: number;
  unreadManga: number;
  readManga: number;
  averagePerDay: number;
  priorAveragePerDay: number;
}
interface GlobalStats {
  mangaCount: number;
  newManga: number;
  trackedChapters: number;
  readChapters: number;
  newChapters: number;
  readThisMonth: number;
}

export async function getLiveUserStats(
  db: DrizzleD1Database<typeof schema>,
  userID: string,
  date: string // YYYY-MM-DD of last snapshot
): Promise<{ userStats: LiveUserStats; globalStats: GlobalStats }> {
  const snapshot = await db
    .select()
    .from(dailyUserStats)
    .where(eq(dailyUserStats.userID, userID))
    .orderBy(desc(dailyUserStats.date))
    .limit(2);

  const baseStats = snapshot[0] ?? {
    totalCurrentChapters: 0,
    totalLatestChapters: 0,
    backlog: 0,
    pastMonthReads: 0,
    updatedAt: date,
  };

  const trackedManga = await db
    .select({ mangaId: userData.mangaId })
    .from(userData)
    .where(eq(userData.userID, userID))
    .all();

  const unreadCount = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(userData)
    .leftJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(
      and(
        eq(userData.userID, userID),
        sql`CAST(${userData.currentChap} AS REAL) < ${mangaData.latestChapterText}`
      )
    )
    .get();

  const newUserStats = await db
    .select({
      chapsRead: sql<number>`SUM(CASE WHEN ${userStats.type} = 'chapsRead' THEN ${userStats.value} ELSE 0 END)`,
      newManga: sql<number>`SUM(CASE WHEN ${userStats.type} = 'newManga' THEN ${userStats.value} ELSE 0 END)`,
    })
    .from(userStats)
    .where(and(eq(userStats.userID, userID), gte(userStats.timestamp, baseStats.updatedAt)))
    .get();

  // const newMangaStats = await db
  //   .select({
  //     chapCount: sql<number>`SUM(CASE WHEN ${mangaStats.type} = 'chapCount' THEN ${mangaStats.value} ELSE 0 END)`,
  //     mangaCount: sql<number>`SUM(CASE WHEN ${mangaStats.type} = 'mangaCount' THEN ${mangaStats.value} ELSE 0 END)`,
  //   })
  //   .from(mangaStats)
  //   .innerJoin(userData, eq(mangaStats.mangaId, userData.mangaId))
  //   .where(and(gte(mangaStats.timestamp, baseStats.updatedAt), eq(userData.userID, userID)))
  //   .get();

  const currentTotals = await db
    .select({
      readChapters: sql<number>`
      SUM(
        CASE
          WHEN ${mangaData.useAltStatCalc}
            THEN COALESCE(${userData.currentIndex}, -1) + 1
          -- Extras numbered past the real chapters count as the last real one
          ELSE MIN(CAST(COALESCE(${userData.currentChap}, 0) AS REAL), COALESCE(${mangaData.latestChapterText}, 0))
        END
      )
    `,
      trackedChapters: sql<number>`
      SUM(
        CASE
          WHEN ${mangaData.useAltStatCalc}
            THEN CASE
              WHEN ${mangaData.slugList} IS NULL OR ${mangaData.slugList} = ''
                THEN 0
              ELSE LENGTH(${mangaData.slugList})
                   - LENGTH(REPLACE(${mangaData.slugList}, ',', ''))
                   + 1
            END
          ELSE COALESCE(${mangaData.latestChapterText}, 0)
        END
      )
    `,
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(eq(userData.userID, userID))
    .get();

  const readChapters = currentTotals?.readChapters ?? 0;
  const trackedChapters = currentTotals?.trackedChapters ?? 0;
  const chaptersUnread = trackedChapters - readChapters;

  const globalStatsRow = await db
    .select({
      mangaCount: globalDailyStats.mangaTracked,
      newManga: globalDailyStats.newManga30,
      trackedChapters: globalDailyStats.totalChaptersTracked,
      readChapters: globalDailyStats.totalChaptersRead,
      newChapters: globalDailyStats.newChapters30,
      readThisMonth: globalDailyStats.chaptersRead30,
    })
    .from(globalDailyStats)
    .orderBy(desc(globalDailyStats.updatedAt))
    .get();

  const globalStats: GlobalStats = {
    mangaCount: globalStatsRow?.mangaCount ?? 0,
    newManga: globalStatsRow?.newManga ?? 0,
    trackedChapters: globalStatsRow?.trackedChapters ?? 0,
    readChapters: globalStatsRow?.readChapters ?? 0,
    newChapters: globalStatsRow?.newChapters ?? 0,
    readThisMonth: globalStatsRow?.readThisMonth ?? 0,
  };

  const userReadMonth = baseStats.pastMonthReads + (newUserStats?.chapsRead ?? 0);

  const liveStats: LiveUserStats = {
    readChapters,
    trackedChapters,
    chaptersUnread,
    readThisMonth: userReadMonth,
    unreadManga: unreadCount?.count ?? 0,
    readManga: trackedManga.length,
    averagePerDay: userReadMonth / 30,
    priorAveragePerDay: (snapshot[1]?.pastMonthReads ?? 0) / 30,
  };

  return { userStats: liveStats, globalStats: globalStats };
}

export function base64UrlEncode(str: string) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const MAX_SQL_SIZE = 90 * 1024; // Leave ~10KB safety margin
const MAX_VARIABLES = 95;
/**
 * Bound values one mangaData row can add to an insert. Drizzle binds a value for every column it
 * writes, including schema defaults for columns we don't set (e.g. useAltStatCalc), so count every
 * column: an upper bound that stays right when columns are added.
 */
const MANGA_DATA_PARAMS = Object.keys(getTableColumns(schema.mangaData)).length;

/** Size of the metadata upsert row in updateManga; chapter lists are written separately. */
export function estimateRowSize(m: UpdateData): number {
  // Rough estimate of the SQL generated for this row.
  // Better to overestimate than underestimate.
  return (
    400 + // SQL syntax / placeholders / overhead
    (m.mangaName?.length ?? 0) +
    (m.urlBase?.length ?? 0) +
    (m.specialFetchData?.length ?? 0) +
    (m.description?.length ?? 0) +
    JSON.stringify(m.authors ?? m.author ?? '').length +
    JSON.stringify(m.titles ?? []).length
  );
}

export function chunkByEstimatedSize<T>(items: T[], estimate: (item: T) => number) {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentSize = 0;
  let currentVariables = 0;

  const flush = () => {
    if (current.length) {
      chunks.push(current);
      current = [];
      currentSize = 0;
      currentVariables = 0;
    }
  };

  for (const item of items) {
    const size = estimate(item);

    if (
      current.length &&
      (currentSize + size > MAX_SQL_SIZE || currentVariables + MANGA_DATA_PARAMS > MAX_VARIABLES)
    ) {
      flush();
    }

    current.push(item);
    currentSize += size;
    currentVariables += MANGA_DATA_PARAMS;
  }

  if (current.length) {
    chunks.push(current);
  }

  return chunks;
}

/** Parse a JSON request body, gunzipping it first if the sender compressed it. */
export async function readJsonBody(body: ArrayBuffer): Promise<unknown> {
  const bytes = new Uint8Array(body);
  // Checked by magic bytes, not Content-Encoding, so a body Cloudflare already inflated still works
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
