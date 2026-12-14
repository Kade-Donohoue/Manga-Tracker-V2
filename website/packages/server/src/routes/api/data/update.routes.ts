import { createDb } from '@/db';
import { eq, and, or, inArray, max } from 'drizzle-orm';
import {
  coverImages,
  friends,
  mangaData,
  user,
  userCategories,
  userData,
  userStats,
  readingTimes,
  userRequests,
} from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { bumpSync } from '@/lib/sync';
import { requireAuth } from '@/middlewares/require-auth';
import { User } from 'better-auth';
import { zValidator } from '@hono/zod-validator';
import {
  updateMangaTimeSchema,
  updateCurrentIndexSchema,
  updateMangaTitleSchema,
  updateUserCategoriesSchema,
  updateMangaCategorySchema,
  switchSourceSchema,
  resolveDuplicateSchema,
  userCoverSchema,
  refreshChaptersSchema,
} from '@/schemas/zodSchemas';
import { startRefetch } from '@/routes/api/adminTools';
import { switchSource } from '@/lib/sourceSwitch';

const updateRouter = createRouter();

/**
 * The user added a series they already read on another site (saveManga's duplicateOf) and picked:
 *  - stay: keep the old entry; the new one is removed from their list
 *  - move: read it on the new site from now on (switchSource from the old one)
 *  - report: they aren't the same series. Both stay; an admin gets a request to unlink them.
 */
updateRouter.post('/resolveDuplicate', zValidator('json', resolveDuplicateSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { newMangaId, oldMangaId, choice, note } = c.req.valid('json');
  c.var.log.keep('duplicateResolved').set({ newMangaId, oldMangaId, choice });
  if (newMangaId === oldMangaId) return c.json({ message: 'Pick two different manga' }, 400);

  const tracked = await db
    .select({ mangaId: userData.mangaId, mangaName: mangaData.mangaName, source: mangaData.source })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(
      and(eq(userData.userID, currentUser.id), inArray(userData.mangaId, [newMangaId, oldMangaId]))
    )
    .all();
  const oldEntry = tracked.find((t) => t.mangaId === oldMangaId);
  const newEntry = tracked.find((t) => t.mangaId === newMangaId);

  if (choice === 'report') {
    if (!newEntry) return c.json({ message: 'You are not tracking that manga' }, 404);
    // The other entry goes in as a chapter link, as in a user's own link request
    const other = await db
      .select({
        mangaName: mangaData.mangaName,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        slugList: mangaData.slugList,
      })
      .from(mangaData)
      .where(eq(mangaData.mangaId, oldMangaId))
      .get();
    const firstSlug = other?.slugList.split(',')[0];
    await db.insert(userRequests).values({
      requestID: crypto.randomUUID(),
      userID: currentUser.id,
      mangaId: newMangaId,
      type: 'unlinkSites',
      chapterUrl: other && firstSlug ? other.urlBase + firstSlug : null,
      submittedTime: Date.now(),
      status: 'pending',
      notes: [
        `Not the same series as ${other ? `"${other.mangaName}" on ${other.source}` : `manga ${oldMangaId}`}`,
        note,
      ]
        .filter(Boolean)
        .join(': ')
        .slice(0, 500),
    });
    return c.json({ message: 'Reported. Both stay in your list for now.' });
  }

  if (!oldEntry || !newEntry) {
    return c.json({ message: 'One of these is no longer in your list' }, 404);
  }

  if (choice === 'stay') {
    await db
      .delete(userData)
      .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, newMangaId)));
  } else {
    const result = await switchSource(db, currentUser.id, oldMangaId, newMangaId);
    if (!result.ok) return c.json({ message: result.message }, result.status);
  }

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success' });
});

/** Read the same series from another (linked) site: see switchSource */
updateRouter.post('/switchSource', zValidator('json', switchSourceSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { fromMangaId, toMangaId } = c.req.valid('json');
  c.var.log.set({ fromMangaId, toMangaId });

  // Only between entries linked as the same series; anything else is an add (with switchFrom)
  const groups = await db
    .select({ mangaId: mangaData.mangaId, group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(inArray(mangaData.mangaId, [fromMangaId, toMangaId]))
    .all();
  const groupOf = new Map(groups.map((g) => [g.mangaId, g.group]));
  if (!groupOf.get(fromMangaId) || groupOf.get(fromMangaId) !== groupOf.get(toMangaId)) {
    return c.json({ message: 'Those manga are not linked' }, 400);
  }

  const result = await switchSource(db, currentUser.id, fromMangaId, toMangaId);
  if (!result.ok) return c.json({ message: result.message }, result.status);

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success', ...result });
});

updateRouter.post(
  '/updateUserCategories',
  zValidator('json', updateUserCategoriesSchema),
  async (c) => {
    const db = createDb(c.env);
    const currentUser: User = c.get('user');
    const { newCatList } = c.req.valid('json');

    try {
      await db.delete(userCategories).where(eq(userCategories.userID, currentUser.id));

      if (newCatList.length > 0) {
        await db.insert(userCategories).values(
          newCatList.map((cat) => ({
            userID: currentUser.id,
            label: cat.label,
            value: cat.value,
            color: cat.color ?? '#fff',
            stats: cat.stats ?? true,
            public: cat.public ?? false,
            position: cat.position,
          }))
        );
      }

      await bumpSync(db, [currentUser.id], ['categories', 'manga'], c.var.log);
      return c.json({ message: 'Success' });
    } catch (err) {
      c.var.log.error('Updating user categories failed', err);
      return c.json({ message: 'Failed to update categories', error: String(err) }, 500);
    }
  }
);

const MAX_RECORDED_READ_MS = 24 * 60 * 60 * 1000;

updateRouter.post('updateCurrentIndex', zValidator('json', updateCurrentIndexSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, newIndex, timeSpent } = c.req.valid('json');

  const [row] = await db
    .select({
      oldIndex: userData.currentIndex,
      chapterTextList: mangaData.chapterTextList,
      statCeiling: mangaData.latestChapterText,
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)))
    .limit(1);

  if (!row) {
    return c.json({ error: 'User manga entry not found' }, 404);
  }

  const chapterTextList = row.chapterTextList.split(',') as string[];

  // An index outside the list (e.g. after the chapter list shrank, or -1 for "not started")
  // has no chapter number; count from/to 0 rather than storing NaN. Extras numbered far past the
  // real chapters (e.g. 9000) count as the last real chapter.
  const chapterNumber = (index: number) => {
    const n = parseFloat(chapterTextList[index] ?? '');
    return Number.isFinite(n) ? Math.min(n, row.statCeiling) : 0;
  };
  const chaptersRead = Math.max(0, chapterNumber(newIndex) - chapterNumber(row.oldIndex));

  const newCurrentChap = chapterTextList[newIndex] ?? 'chapter unknown';

  await db
    .update(userData)
    .set({
      currentIndex: newIndex,
      currentChap: newCurrentChap,
      interactTime: Date.now(),
    })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)));

  await db
    .insert(userStats)
    .values({ userID: currentUser.id, type: 'chapsRead', mangaId: mangaId, value: chaptersRead });

  // Over a day is a tab left open, not a read; outliers below that are filtered at stats time
  const recordTime = !!timeSpent && timeSpent <= MAX_RECORDED_READ_MS;
  c.var.log.set({ timeSpent: timeSpent ?? null, readingTimeRecorded: recordTime });
  if (recordTime) {
    await db.insert(readingTimes).values({
      userID: currentUser.id,
      mangaId,
      chapterIndex: newIndex,
      timeSpent: Math.round(timeSpent),
    });
  }

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success' });
});

/**
 * Pick a cover: one of the manga's own, or one from another site's entry of the same series
 * (see /data/pull/seriesCovers). -1 goes back to the default.
 */
updateRouter.post('userCover', zValidator('json', userCoverSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, newIndex } = c.req.valid('json');
  const coverMangaId =
    newIndex >= 0 && c.req.valid('json').coverMangaId !== mangaId
      ? (c.req.valid('json').coverMangaId ?? null)
      : null;

  if (coverMangaId) {
    const rows = await db
      .select({ mangaId: mangaData.mangaId, group: mangaData.mangaGroupId })
      .from(mangaData)
      .where(inArray(mangaData.mangaId, [mangaId, coverMangaId]))
      .all();
    const own = rows.find((r) => r.mangaId === mangaId);
    const other = rows.find((r) => r.mangaId === coverMangaId);
    if (!own || !other || !own.group || own.group !== other.group) {
      return c.json({ message: 'That cover is from a different series' }, 400);
    }
  }
  if (newIndex >= 0) {
    const cover = await db
      .select({ id: coverImages.id })
      .from(coverImages)
      .where(
        and(eq(coverImages.mangaId, coverMangaId ?? mangaId), eq(coverImages.coverIndex, newIndex))
      )
      .get();
    if (!cover) return c.json({ message: 'Cover not found' }, 404);
  }

  const updated = await db
    .update(userData)
    .set({ userCoverIndex: newIndex, userCoverMangaId: coverMangaId })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)))
    .returning({ mangaId: userData.mangaId });
  if (!updated.length) return c.json({ message: 'You are not tracking that manga' }, 404);

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success' });
});

updateRouter.post('userTitle', zValidator('json', updateMangaTitleSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, newTitle } = c.req.valid('json');

  await db
    .update(userData)
    .set({ userTitle: newTitle })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)));

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success' });
});

updateRouter.post('changeMangaCat', zValidator('json', updateMangaCategorySchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  let { mangaId, newCat } = c.req.valid('json');

  if (newCat == '%') newCat = 'unsorted';

  await db
    .update(userData)
    .set({ userCat: newCat })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)));

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  return c.json({ message: 'Success' });
});

updateRouter.post('updateInteractTime', zValidator('json', updateMangaTimeSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, newTime } = c.req.valid('json');

  await db
    .update(userData)
    .set({ interactTime: newTime })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)));

  // No bumpSync: this runs on every detail-view close, and only changes "recent" sort order
  return c.json({ message: 'Success' });
});

/** A manga is refreshed for readers at most this often (the auto update covers the rest) */
const REFRESH_COOLDOWN_S = 15 * 60;
/** Refreshes one user can ask for per day */
const REFRESH_DAILY_LIMIT = 20;

/**
 * The extension finished a chapter that isn't in the stored list yet (newer than the last
 * auto update): re-scrape the manga now so the progress save can go through. Only for manga the
 * user tracks, from the stored latest chapter (never a URL from the client: the manga row is
 * shared by every reader), once per manga per cooldown, and a few times a day per user.
 */
updateRouter.post('refreshChapters', zValidator('json', refreshChaptersSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId } = c.req.valid('json');

  const tracked = await db
    .select({ mangaId: userData.mangaId })
    .from(userData)
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)))
    .get();
  if (!tracked) return c.json({ message: 'You are not tracking that manga' }, 404);

  // Someone already refreshed it recently: the chapter list is as new as it gets for now
  const cooldownKey = `chapterRefresh:${mangaId}`;
  const startedAt = await c.env.KV.get(cooldownKey);
  if (startedAt) {
    return c.json({ message: 'Refreshed recently', startedAt: Number(startedAt), started: false });
  }

  const day = new Date().toISOString().slice(0, 10);
  const countKey = `chapterRefreshCount:${currentUser.id}:${day}`;
  const count = Number((await c.env.KV.get(countKey)) ?? 0);
  if (count >= REFRESH_DAILY_LIMIT) {
    return c.json({ message: 'Too many refreshes today' }, 429);
  }

  const started = await startRefetch(c.env, db, mangaId);
  if (!started.ok) return c.json({ message: started.message }, started.status);

  const now = Date.now();
  await Promise.all([
    c.env.KV.put(cooldownKey, String(now), { expirationTtl: REFRESH_COOLDOWN_S }),
    c.env.KV.put(countKey, String(count + 1), { expirationTtl: 2 * 24 * 60 * 60 }),
  ]);
  c.var.log.set({ mangaId, refreshJobId: started.jobId, site: started.site });
  return c.json({ message: 'Started', startedAt: now, started: true });
});

export default updateRouter;
