import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { and, desc, eq, ne } from 'drizzle-orm';
import * as schema from '@/db/schema';
import { mangaData, userData, userStats } from '@/db/schema';
import { mapIndexAcrossSources } from '@/mangaMetadata';

type Db = DrizzleD1Database<typeof schema>;

export type SwitchResult =
  | { ok: true; mangaId: string; currentIndex: number; currentChap: string }
  | { ok: false; status: 404 | 400; message: string };

/**
 * Move a user's entry for a series from one site's manga to another's: the new one takes the old
 * one's place in their list (category, custom title, date added, picked cover), and the old one
 * is removed.
 *
 * The read position carries over by chapter number. It never goes back: the furthest of the
 * carried-over position, `atIndex` (the chapter the user was on when they asked to switch, if
 * any) and their position on the new manga (if they already track it) wins. Chapters gained by
 * the switch are recorded as read, like any other progress update.
 */
export async function switchSource(
  db: Db,
  userID: string,
  fromMangaId: string,
  toMangaId: string,
  atIndex?: number
): Promise<SwitchResult> {
  if (fromMangaId === toMangaId) {
    return { ok: false, status: 400, message: 'That is the manga you already track' };
  }

  const from = await db
    .select({
      currentIndex: userData.currentIndex,
      userTitle: userData.userTitle,
      userCat: userData.userCat,
      addedAt: userData.addedAt,
      userCoverIndex: userData.userCoverIndex,
      userCoverMangaId: userData.userCoverMangaId,
      chapterTextList: mangaData.chapterTextList,
      statCeiling: mangaData.latestChapterText,
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(and(eq(userData.userID, userID), eq(userData.mangaId, fromMangaId)))
    .get();
  if (!from) return { ok: false, status: 404, message: 'You are not tracking that manga' };

  const to = await db
    .select({
      chapterTextList: mangaData.chapterTextList,
      statCeiling: mangaData.latestChapterText,
    })
    .from(mangaData)
    .where(eq(mangaData.mangaId, toMangaId))
    .get();
  if (!to) return { ok: false, status: 404, message: 'Manga not found' };

  const existing = await db
    .select({ currentIndex: userData.currentIndex, userTitle: userData.userTitle })
    .from(userData)
    .where(and(eq(userData.userID, userID), eq(userData.mangaId, toMangaId)))
    .get();

  const fromTexts = from.chapterTextList.split(',');
  const toTexts = to.chapterTextList.split(',');
  const numberAt = (texts: string[], index: number, ceiling: number) => {
    const n = parseFloat(texts[index] ?? '');
    return Number.isFinite(n) ? Math.min(n, ceiling) : -Infinity;
  };

  const candidates = [
    mapIndexAcrossSources(from.currentIndex, fromTexts, toTexts),
    atIndex ?? -1,
    existing?.currentIndex ?? -1,
  ].filter((i) => i >= 0 && i < toTexts.length);
  // Furthest by chapter number; by position for chapters without one
  const currentIndex = candidates.reduce((best, i) => {
    if (best < 0) return i;
    const a = numberAt(toTexts, i, Infinity);
    const b = numberAt(toTexts, best, Infinity);
    return a > b || (a === b && i > best) ? i : best;
  }, -1);
  const currentChap = toTexts[currentIndex] ?? '0';

  const gained = Math.max(
    0,
    numberAt(toTexts, currentIndex, to.statCeiling) -
      Math.max(0, numberAt(fromTexts, from.currentIndex, from.statCeiling))
  );

  // A picked cover stays: it now counts in the old entry's covers (or is the new one's own)
  const pickedFrom = from.userCoverIndex >= 0 ? (from.userCoverMangaId ?? fromMangaId) : null;
  const cover = pickedFrom
    ? {
        userCoverIndex: from.userCoverIndex,
        userCoverMangaId: pickedFrom === toMangaId ? null : pickedFrom,
      }
    : null;

  const now = Date.now();
  const statements: any[] = [
    existing
      ? db
          .update(userData)
          // The entry being replaced decides category, title and age, as when there's no target
          .set({
            currentIndex,
            currentChap,
            interactTime: now,
            userCat: from.userCat,
            userTitle: from.userTitle ?? existing.userTitle,
            addedAt: from.addedAt,
            ...cover,
          })
          .where(and(eq(userData.userID, userID), eq(userData.mangaId, toMangaId)))
      : db.insert(userData).values({
          userID,
          mangaId: toMangaId,
          userTitle: from.userTitle,
          currentIndex,
          currentChap,
          userCat: from.userCat,
          interactTime: now,
          addedAt: from.addedAt,
          ...(cover ?? { userCoverIndex: -1, userCoverMangaId: null }),
        }),
    db.delete(userData).where(and(eq(userData.userID, userID), eq(userData.mangaId, fromMangaId))),
  ];
  if (Number.isFinite(gained) && gained > 0) {
    statements.push(
      db.insert(userStats).values({ userID, type: 'chapsRead', mangaId: toMangaId, value: gained })
    );
  }
  await db.batch(statements as [any, ...any[]]);

  return { ok: true, mangaId: toMangaId, currentIndex, currentChap };
}

export type TrackedDuplicate = {
  mangaId: string;
  mangaName: string;
  userTitle: string | null;
  source: string;
  urlBase: string;
  currentChap: string;
  /** The user's current chapter on that site (its first chapter if they haven't started) */
  readUrl: string | null;
};

/**
 * The user's entry for the same series from another site, if they have one: an add that's really
 * a second copy (see src/lib/mangaLinks.ts). The most recently read one if there are several.
 */
export async function findTrackedDuplicate(
  db: Db,
  userID: string,
  mangaId: string
): Promise<TrackedDuplicate | null> {
  const self = await db
    .select({ group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!self?.group) return null;

  const other = await db
    .select({
      mangaId: userData.mangaId,
      mangaName: mangaData.mangaName,
      userTitle: userData.userTitle,
      source: mangaData.source,
      urlBase: mangaData.urlBase,
      currentChap: userData.currentChap,
      currentIndex: userData.currentIndex,
      slugList: mangaData.slugList,
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(
      and(
        eq(userData.userID, userID),
        eq(mangaData.mangaGroupId, self.group),
        ne(userData.mangaId, mangaId)
      )
    )
    .orderBy(desc(userData.interactTime))
    .get();
  if (!other) return null;

  const { slugList, currentIndex, ...rest } = other;
  const slugs = slugList.split(',');
  const slug = slugs[Math.max(0, currentIndex)] ?? slugs[0];
  return { ...rest, readUrl: slug ? other.urlBase + slug : null };
}
