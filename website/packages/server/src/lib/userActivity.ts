import { countDistinct, desc, eq, inArray } from 'drizzle-orm';
import { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '@/db/schema';
import { mangaData, userCategories, userData, userStats } from '@/db/schema';

const DAY_MS = 24 * 60 * 60 * 1000;
const HEATMAP_DAYS = 365;
const STALE_AFTER_DAYS = 90;
/**
 * Adding a manga logs a `chapsRead` event for its starting chapter right after the `newManga`
 * event. That's existing progress, not reading, so events this close to a `newManga` for the same
 * manga are left out of activity.
 */
const ADD_EVENT_WINDOW_MS = 5 * 60 * 1000;

export interface UserActivityStats {
  /** Chapters read per local day, oldest first, ending today. */
  heatmap: { date: string; value: number }[];
  currentStreak: number;
  longestStreak: number;
  records: {
    biggestDay: { date: string; value: number } | null;
    biggestBinge: { mangaId: string; name: string; date: string; value: number } | null;
    longestTracked: { mangaId: string; name: string; since: string } | null;
    /** Series with unread chapters that haven't been touched in `STALE_AFTER_DAYS`. */
    staleSeries: number;
  };
  /** Library breakdowns, limited to categories with "Stats" enabled. */
  byCategory: { label: string; value: number; color: string }[];
  bySource: { label: string; value: number }[];
}

/** SQLite CURRENT_TIMESTAMP text ("YYYY-MM-DD HH:MM:SS", UTC) or epoch seconds/ms. */
function toMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000;
  const n = Number(value);
  if (Number.isFinite(n)) return toMs(n);
  const ms = Date.parse(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(ms) ? null : ms;
}

type StatEvent = { type: string; mangaId: string; value: number; timestamp: string };

const localDayFn = (tzOffset: number) => (ms: number) =>
  new Date(ms - tzOffset * 60_000).toISOString().slice(0, 10);

const fetchEvents = (db: DrizzleD1Database<typeof schema>, userID: string) =>
  db
    .select({
      type: userStats.type,
      mangaId: userStats.mangaId,
      value: userStats.value,
      timestamp: userStats.timestamp,
    })
    .from(userStats)
    .where(eq(userStats.userID, userID));

/** Chapters read per local day and per manga per day, skipping add-manga starting progress. */
function dailyReads(events: StatEvent[], localDay: (ms: number) => string) {
  const addTimes = new Map<string, number[]>();
  for (const e of events) {
    if (e.type !== 'newManga') continue;
    const ms = toMs(e.timestamp);
    if (ms !== null) addTimes.set(e.mangaId, [...(addTimes.get(e.mangaId) ?? []), ms]);
  }

  const perDay = new Map<string, number>();
  const perMangaDay = new Map<string, { mangaId: string; date: string; value: number }>();
  for (const e of events) {
    if (e.type !== 'chapsRead' || e.value <= 0) continue;
    const ms = toMs(e.timestamp);
    if (ms === null) continue;
    if (addTimes.get(e.mangaId)?.some((t) => Math.abs(t - ms) <= ADD_EVENT_WINDOW_MS)) continue;

    const date = localDay(ms);
    perDay.set(date, (perDay.get(date) ?? 0) + e.value);
    const key = `${e.mangaId}|${date}`;
    const binge = perMangaDay.get(key) ?? { mangaId: e.mangaId, date, value: 0 };
    binge.value += e.value;
    perMangaDay.set(key, binge);
  }
  return { perDay, perMangaDay };
}

/** Streaks over all history. Not having read yet today doesn't break the current streak. */
function streaks(readDays: Set<string>, today: string) {
  const prevDay = (date: string) =>
    new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

  let currentStreak = 0;
  let cursor = readDays.has(today) ? today : prevDay(today);
  while (readDays.has(cursor)) {
    currentStreak++;
    cursor = prevDay(cursor);
  }

  let longestStreak = 0;
  let run = 0;
  let last: string | null = null;
  for (const date of [...readDays].sort()) {
    run = last !== null && prevDay(date) === last ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    last = date;
  }
  return { currentStreak, longestStreak };
}

/** Just the streaks, e.g. for a friend's card. Days follow `tzOffset` (see below). */
export async function getReadingStreaks(
  db: DrizzleD1Database<typeof schema>,
  userID: string,
  tzOffset: number,
  now = Date.now()
): Promise<{ currentStreak: number; longestStreak: number }> {
  const localDay = localDayFn(tzOffset);
  const { perDay } = dailyReads(await fetchEvents(db, userID), localDay);
  return streaks(new Set(perDay.keys()), localDay(now));
}

/**
 * @param tzOffset the reader's `Date.getTimezoneOffset()` (minutes, positive west of UTC), so
 * days and streaks follow their local midnight.
 */
export async function getUserActivityStats(
  db: DrizzleD1Database<typeof schema>,
  userID: string,
  tzOffset: number,
  now = Date.now()
): Promise<UserActivityStats> {
  const localDay = localDayFn(tzOffset);

  const [events, library, categories] = await Promise.all([
    fetchEvents(db, userID),
    db
      .select({
        mangaId: userData.mangaId,
        userTitle: userData.userTitle,
        mangaName: mangaData.mangaName,
        source: mangaData.source,
        userCat: userData.userCat,
        currentChap: userData.currentChap,
        latestChapter: mangaData.latestChapterText,
        interactTime: userData.interactTime,
        addedAt: userData.addedAt,
      })
      .from(userData)
      .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
      .where(eq(userData.userID, userID)),
    db
      .select({
        value: userCategories.value,
        label: userCategories.label,
        color: userCategories.color,
        stats: userCategories.stats,
        position: userCategories.position,
      })
      .from(userCategories)
      .where(eq(userCategories.userID, userID)),
  ]);

  const { perDay, perMangaDay } = dailyReads(events, localDay);

  const today = localDay(now);
  const heatmap = Array.from({ length: HEATMAP_DAYS }, (_, i) => {
    const date = localDay(now - (HEATMAP_DAYS - 1 - i) * DAY_MS);
    return { date, value: Math.round(perDay.get(date) ?? 0) };
  });

  const { currentStreak, longestStreak } = streaks(new Set(perDay.keys()), today);

  // ---- Records
  let biggestDay: UserActivityStats['records']['biggestDay'] = null;
  for (const [date, value] of perDay) {
    if (!biggestDay || value > biggestDay.value) biggestDay = { date, value: Math.round(value) };
  }

  const topBinge = [...perMangaDay.values()].reduce<
    { mangaId: string; date: string; value: number } | null
  >((best, b) => (!best || b.value > best.value ? b : best), null);

  const nameOf = new Map(library.map((m) => [m.mangaId, m.userTitle || m.mangaName]));
  let biggestBinge: UserActivityStats['records']['biggestBinge'] = null;
  if (topBinge) {
    let name = nameOf.get(topBinge.mangaId);
    // The binge may be on a manga no longer in the library
    if (!name) {
      const [row] = await db
        .select({ name: mangaData.mangaName })
        .from(mangaData)
        .where(inArray(mangaData.mangaId, [topBinge.mangaId]));
      name = row?.name ?? 'Unknown manga';
    }
    biggestBinge = { ...topBinge, value: Math.round(topBinge.value), name };
  }

  let longestTracked: UserActivityStats['records']['longestTracked'] = null;
  let oldest = Infinity;
  for (const m of library) {
    const ms = toMs(m.addedAt as string | number);
    if (ms !== null && ms < oldest) {
      oldest = ms;
      longestTracked = {
        mangaId: m.mangaId,
        name: m.userTitle || m.mangaName,
        since: localDay(ms),
      };
    }
  }

  const staleCutoff = now - STALE_AFTER_DAYS * DAY_MS;
  const staleSeries = library.filter(
    (m) => m.interactTime < staleCutoff && (parseFloat(m.currentChap) || 0) < m.latestChapter
  ).length;

  // ---- Breakdowns (respecting each category's "Stats" toggle)
  const catByValue = new Map(categories.map((c) => [c.value, c]));
  const counted = library.filter((m) => catByValue.get(m.userCat)?.stats ?? true);

  const catCounts = new Map<string, number>();
  for (const m of counted) catCounts.set(m.userCat, (catCounts.get(m.userCat) ?? 0) + 1);
  const byCategory = [...catCounts.entries()]
    .map(([value, count]) => {
      const cat = catByValue.get(value);
      return {
        label: cat?.label ?? value,
        value: count,
        color: cat?.color ?? '',
        position: cat?.position ?? Infinity,
      };
    })
    .sort((a, b) => a.position - b.position)
    .map(({ position: _position, ...rest }) => rest);

  const sourceCounts = new Map<string, number>();
  for (const m of counted) sourceCounts.set(m.source, (sourceCounts.get(m.source) ?? 0) + 1);
  const bySource = [...sourceCounts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);

  return {
    heatmap,
    currentStreak,
    longestStreak,
    records: { biggestDay, biggestBinge, longestTracked, staleSeries },
    byCategory,
    bySource,
  };
}

/** Manga tracked by at least one user, grouped by source, largest first. */
export async function getGlobalSources(
  db: DrizzleD1Database<typeof schema>
): Promise<{ label: string; value: number }[]> {
  const count = countDistinct(mangaData.mangaId);
  const rows = await db
    .select({ label: mangaData.source, value: count })
    .from(mangaData)
    .innerJoin(userData, eq(userData.mangaId, mangaData.mangaId))
    .groupBy(mangaData.source)
    .orderBy(desc(count));
  return rows;
}
