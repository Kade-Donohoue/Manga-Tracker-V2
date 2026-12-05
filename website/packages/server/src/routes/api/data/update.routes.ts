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
} from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { bumpSync } from '@/lib/sync';
import { requireAuth } from '@/middlewares/require-auth';
import { User } from 'better-auth';
import { zValidator } from '@hono/zod-validator';
import {
  updateMangaTimeSchema,
  updateMangaIndexSchema,
  updateCurrentIndexSchema,
  updateMangaTitleSchema,
  updateUserCategoriesSchema,
  updateMangaCategorySchema,
} from '@/schemas/zodSchemas';

const updateRouter = createRouter();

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

updateRouter.post('userCover', zValidator('json', updateMangaIndexSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, newIndex } = c.req.valid('json');

  await db
    .update(userData)
    .set({ userCoverIndex: newIndex })
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)));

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

export default updateRouter;
