import { createDb } from '@/db';
import { eq, and, or, inArray, max, sql } from 'drizzle-orm';
import { coverImages, friends, mangaData, user, userCategories, userData } from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { User } from 'better-auth';
import { zValidator } from '@hono/zod-validator';
import {
  isTrackingMangaSchema,
  updateUserCategoriesSchema,
  userStatsRequestSchema,
} from '@/schemas/zodSchemas';
import { getLiveUserStats } from '@/utils';
import { getReadingTimeStats } from '@/lib/readingTime';
import { getGlobalSources, getUserActivityStats } from '@/lib/userActivity';
import { altTitles, parseList } from '@/mangaMetadata';
import { kumoFetch } from '@/lib/kumo';

const pullRouter = createRouter();

/**
 * When the next automatic refresh (Kumo's auto update) starts, or how far the running one is.
 * Only timing, nothing about options or results. Kumo's answer is cached for a minute (Workers
 * Cache API), so however many people have the page open, Kumo sees about one request a minute.
 */
pullRouter.get('/nextRefresh', async (c) => {
  const cacheKey = new Request(new URL('/__cache/nextRefresh', c.req.url).toString());
  // caches.default is a no-op on workers.dev hosts; it just means no caching there
  const cache = (globalThis as any).caches?.default as Cache | undefined;
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  if (cached) return new Response(cached.body, cached);

  let status: any;
  try {
    const resp = await kumoFetch(c.env, '/autoUpdate/status');
    if (!resp.ok) throw new Error(`Kumo responded ${resp.status}`);
    status = await resp.json();
  } catch (err) {
    c.var.log.warn('Could not read the refresh schedule', { error: (err as Error).message });
    return c.json({ available: false }, 200);
  }

  const body = {
    available: true,
    next: status.schedule?.next ?? null,
    intervalMs: status.schedule?.intervalMs ?? null,
    repeat: !!status.schedule?.repeat,
    running: status.running
      ? { done: status.running.done, total: status.running.total, saving: !!status.running.saving }
      : null,
    starting: !!status.starting,
  };
  const response = c.json(body, 200, { 'Cache-Control': 'private, max-age=60' });
  if (cache) {
    const toCache = new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
    });
    c.executionCtx.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
  }
  return response;
});

pullRouter.post('/getUserManga', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const acceptedFriends = await db
    .select({
      senderId: friends.senderId,
      receiverId: friends.receiverId,
    })
    .from(friends)
    .where(
      and(
        eq(friends.status, 'accepted'),
        or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id))
      )
    );

  let friendsIds: string[] = acceptedFriends.map(({ senderId, receiverId }) =>
    senderId === currentUser.id ? receiverId : senderId
  );

  const manga = await db
    .select({
      mangaId: userData.mangaId,
      userTitle: userData.userTitle,
      mangaName: mangaData.mangaName,
      currentChap: userData.currentChap,
      currentIndex: userData.currentIndex,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
      interactTime: userData.interactTime,
      addedAt: userData.addedAt,
      userCat: userData.userCat,
      userCoverIndex: userData.userCoverIndex,
      updateTime: mangaData.updateTime,
      urlBase: mangaData.urlBase,
      source: mangaData.source,
      authors: mangaData.authors,
      titles: mangaData.titles,
      description: mangaData.description,
      imageIndexes: max(coverImages.coverIndex),
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .leftJoin(coverImages, eq(userData.mangaId, coverImages.mangaId))
    .where(eq(userData.userID, currentUser.id))
    .groupBy(userData.mangaId);

  if (!manga || manga.length <= 0) return c.json({ message: 'No Manga!', mangaDetails: [] }, 200);

  const myMangaIds = manga.map((m) => m.mangaId);

  const allFriendsReading = await db
    .select({
      mangaId: userData.mangaId,
      userID: userData.userID,
      userName: user.name,
      avatarUrl: user.image,
      userCat: userData.userCat,
      public: userCategories.public,
    })
    .from(userData)
    .innerJoin(
      userCategories,
      and(eq(userData.userID, userCategories.userID), eq(userData.userCat, userCategories.value))
    )
    .innerJoin(user, eq(user.id, userData.userID))
    .where(inArray(userData.userID, friendsIds));

  const friendsReading = allFriendsReading.filter(
    (row) => myMangaIds.includes(row.mangaId) && row.public
  );

  const mangaIdFriendList: Record<
    string,
    { userID: string; avatarUrl: string | null; userName: string }[]
  > = {};

  friendsReading.forEach(({ mangaId, userID, userName, avatarUrl }) => {
    if (!mangaIdFriendList[mangaId]) mangaIdFriendList[mangaId] = [];
    mangaIdFriendList[mangaId].push({ userID, avatarUrl: avatarUrl, userName });
  });

  const compiledMangaList = manga.map(({ titles, ...manga }) => ({
    ...manga,
    authors: parseList(manga.authors),
    altTitles: altTitles(manga.mangaName, titles),
    // Column default means "not scraped yet"; send null so clients can hide it.
    description: manga.description?.trim() ? manga.description : null,
    slugList: manga.slugList.split(','),
    chapterTextList: manga.chapterTextList.split(','),
    friends: mangaIdFriendList[manga.mangaId] || [],
  }));

  return c.json({ mangaDetails: compiledMangaList });
});

pullRouter.post('/getManga/:mangaId', async (c) => {
  const mangaId = c.req.param('mangaId');
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const manga = await db
    .select({
      mangaId: userData.mangaId,
      userTitle: userData.userTitle,
      mangaName: mangaData.mangaName,
      currentChap: userData.currentChap,
      currentIndex: userData.currentIndex,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
      interactTime: userData.interactTime,
      addedAt: userData.addedAt,
      userCat: userData.userCat,
      coverIndex: userData.userCoverIndex,
      updateTime: mangaData.updateTime,
      urlBase: mangaData.urlBase,
      source: mangaData.source,
      authors: mangaData.authors,
      titles: mangaData.titles,
      description: mangaData.description,
      imageIndexes: max(coverImages.coverIndex),
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .innerJoin(coverImages, eq(userData.mangaId, coverImages.mangaId))
    .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, mangaId)))
    .get();

  if (!manga) return c.json({ mangaDetails: manga });
  const { titles, authors, ...rest } = manga;
  return c.json({
    mangaDetails: {
      ...rest,
      authors: parseList(authors),
      altTitles: altTitles(manga.mangaName, titles),
    },
  });
});

pullRouter.post('/pullUserCategories', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const categories = await db
    .select()
    .from(userCategories)
    .where(eq(userCategories.userID, currentUser.id));

  return c.json({ cats: categories });
});

pullRouter.post('userStats', zValidator('json', userStatsRequestSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const date = new Date().toISOString();
  const { tzOffset } = c.req.valid('json');

  const [stats, readingTime, activity, globalSources] = await Promise.all([
    getLiveUserStats(db, currentUser.id, date),
    getReadingTimeStats(db, currentUser.id),
    getUserActivityStats(db, currentUser.id, tzOffset),
    getGlobalSources(db),
  ]);

  return c.json({ ...stats, readingTime, activity, globalSources }, 200);
});

pullRouter.post('/sharedFriends/:mangaId', async (c) => {
  const mangaId = c.req.param('mangaId');
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  try {
    // Fetch public friend manga data
    const friendData = await db
      .select({
        userID: userData.userID,
        currentIndex: userData.currentIndex,
        userName: user.name,
        avatarUrl: user.image,
      })
      .from(userData)
      .innerJoin(
        userCategories,
        and(
          eq(userData.userID, userCategories.userID),
          eq(userData.userCat, userCategories.value),
          eq(userCategories.public, true)
        )
      )
      .innerJoin(user, eq(userData.userID, user.id))
      .where(
        and(
          eq(userData.mangaId, mangaId),
          inArray(
            userData.userID,
            db
              .select({
                friendId: sql<string>`
                  CASE 
                    WHEN ${friends.senderId} = ${currentUser.id} THEN ${friends.receiverId}
                    ELSE ${friends.senderId}
                  END
                `,
              })
              .from(friends)
              // Only this user's accepted friendships (not every row: pending/declined requests
              // and other people's pairs would show their reading too)
              .where(
                and(
                  or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id)),
                  eq(friends.status, 'accepted')
                )
              )
          )
        )
      )
      .all();

    if (!friendData || friendData.length === 0) {
      return c.json({ message: `No friends appear to be sharing ${mangaId}` }, 404);
    }

    return c.json({ friendData });
  } catch (err) {
    c.var.log.error('Loading shared friends failed', err);
    return c.json({ message: 'An unknown error occurred' }, 500);
  }
});

pullRouter.post('/isTracking', zValidator('json', isTrackingMangaSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const { sourceId } = c.req.valid('json');

  const trackedRaw = await db
    .select({
      mangaId: userData.mangaId,
      currentIndex: userData.currentIndex,
      currentChap: userData.currentChap,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .where(and(eq(userData.userID, currentUser.id), eq(mangaData.sourceId, sourceId)))
    .get();

  const tracked = trackedRaw
    ? {
        ...trackedRaw,
        slugList: trackedRaw.slugList.split(',').map((slug) => slug.trim()),
        // Chapter numbers, parallel to slugList: lets the extension match a chapter by number
        // when the user reads a different group's upload than the one stored
        chapterTextList: (trackedRaw.chapterTextList ?? '').split(',').map((text) => text.trim()),
      }
    : null;

  return c.json({
    tracking: !!tracked,
    tracked: tracked,
  });
});

export default pullRouter;
