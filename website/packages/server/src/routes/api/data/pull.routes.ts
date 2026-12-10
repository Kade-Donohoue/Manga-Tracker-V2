import { createDb } from '@/db';
import { eq, and, or, inArray, max, sql } from 'drizzle-orm';
import {
  coverImages,
  friends,
  mangaData,
  mangaExternalIds,
  user,
  userCategories,
  userData,
} from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { User } from 'better-auth';
import { zValidator } from '@hono/zod-validator';
import {
  isTrackingMangaSchema,
  linkedSourcesSchema,
  updateUserCategoriesSchema,
  userStatsRequestSchema,
} from '@/schemas/zodSchemas';
import { chunkArray, getLiveUserStats } from '@/utils';
import { getReadingTimeStats } from '@/lib/readingTime';
import { getGlobalSources, getUserActivityStats } from '@/lib/userActivity';
import { altTitles, mapIndexAcrossSources, parseList } from '@/mangaMetadata';
import { linkedEntries } from '@/lib/mangaLinks';
import { externalIdLinks } from '@/lib/externalIds';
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
      coverMangaId: userData.userCoverMangaId,
      updateTime: mangaData.updateTime,
      urlBase: mangaData.urlBase,
      source: mangaData.source,
      authors: mangaData.authors,
      titles: mangaData.titles,
      description: mangaData.description,
      mangaGroupId: mangaData.mangaGroupId,
      latestChapter: mangaData.latestChapterText,
      imageIndexes: max(coverImages.coverIndex),
    })
    .from(userData)
    .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
    .leftJoin(coverImages, eq(userData.mangaId, coverImages.mangaId))
    .where(eq(userData.userID, currentUser.id))
    .groupBy(userData.mangaId);

  if (!manga || manga.length <= 0) return c.json({ message: 'No Manga!', mangaDetails: [] }, 200);

  const allFriendsReading = await db
    .select({
      mangaId: userData.mangaId,
      userID: userData.userID,
      userName: user.name,
      avatarUrl: user.image,
      userCat: userData.userCat,
      public: userCategories.public,
      mangaGroupId: mangaData.mangaGroupId,
    })
    .from(userData)
    .innerJoin(
      userCategories,
      and(eq(userData.userID, userCategories.userID), eq(userData.userCat, userCategories.value))
    )
    .innerJoin(user, eq(user.id, userData.userID))
    .innerJoin(mangaData, eq(mangaData.mangaId, userData.mangaId))
    .where(inArray(userData.userID, friendsIds));

  // A friend reading the series on another site (see src/lib/mangaLinks.ts) counts too
  const myIdsByKey = new Map<string, string[]>();
  const addKey = (key: string, id: string) => {
    const list = myIdsByKey.get(key);
    if (list) list.push(id);
    else myIdsByKey.set(key, [id]);
  };
  for (const m of manga) {
    addKey(`m:${m.mangaId}`, m.mangaId);
    if (m.mangaGroupId) addKey(`g:${m.mangaGroupId}`, m.mangaId);
  }

  const mangaIdFriendList: Record<
    string,
    { userID: string; avatarUrl: string | null; userName: string }[]
  > = {};

  for (const row of allFriendsReading) {
    if (!row.public) continue;
    const mine = new Set([
      ...(myIdsByKey.get(`m:${row.mangaId}`) ?? []),
      ...(row.mangaGroupId ? (myIdsByKey.get(`g:${row.mangaGroupId}`) ?? []) : []),
    ]);
    for (const mangaId of mine) {
      const list = (mangaIdFriendList[mangaId] ??= []);
      // Once per friend, even if they track the series on two sites
      if (!list.some((f) => f.userID === row.userID)) {
        list.push({ userID: row.userID, avatarUrl: row.avatarUrl, userName: row.userName });
      }
    }
  }

  // The same series on other sites, for the card's site badge
  const groupIds = [...new Set(manga.map((m) => m.mangaGroupId).filter((g): g is string => !!g))];
  const groupMembers = new Map<
    string,
    { mangaId: string; source: string; urlBase: string; latestChapter: number | null }[]
  >();
  for (const ids of chunkArray(groupIds, 90)) {
    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        group: mangaData.mangaGroupId,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        latestChapter: mangaData.latestChapterText,
      })
      .from(mangaData)
      .where(inArray(mangaData.mangaGroupId, ids))
      .all();
    for (const { group, ...row } of rows) {
      if (!group) continue;
      groupMembers.set(group, [...(groupMembers.get(group) ?? []), row]);
    }
  }

  const compiledMangaList = manga.map(({ titles, mangaGroupId, ...manga }) => ({
    ...manga,
    authors: parseList(manga.authors),
    altTitles: altTitles(manga.mangaName, titles),
    // Column default means "not scraped yet"; send null so clients can hide it.
    description: manga.description?.trim() ? manga.description : null,
    slugList: manga.slugList.split(','),
    chapterTextList: manga.chapterTextList.split(','),
    friends: mangaIdFriendList[manga.mangaId] || [],
    otherSources: mangaGroupId
      ? (groupMembers.get(mangaGroupId) ?? [])
          .filter((o) => o.mangaId !== manga.mangaId)
          .map(({ mangaId: _id, ...o }) => o)
      : [],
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
      coverMangaId: userData.userCoverMangaId,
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
    const self = await db
      .select({ chapterTextList: mangaData.chapterTextList, group: mangaData.mangaGroupId })
      .from(mangaData)
      .where(eq(mangaData.mangaId, mangaId))
      .get();
    if (!self) return c.json({ message: 'Manga not found' }, 404);

    // Friends reading this series on any site (see src/lib/mangaLinks.ts)
    const seriesIds = self.group
      ? db
          .select({ mangaId: mangaData.mangaId })
          .from(mangaData)
          .where(eq(mangaData.mangaGroupId, self.group))
      : null;

    // Public friend manga data
    const rows = await db
      .select({
        userID: userData.userID,
        mangaId: userData.mangaId,
        currentIndex: userData.currentIndex,
        currentChap: userData.currentChap,
        userName: user.name,
        avatarUrl: user.image,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        chapterTextList: mangaData.chapterTextList,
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
      .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
      .where(
        and(
          seriesIds ? inArray(userData.mangaId, seriesIds) : eq(userData.mangaId, mangaId),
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

    // Positions on another site's list are moved onto this one by chapter number. A friend
    // tracking the series on two sites shows once, at the further position.
    const selfTexts = self.chapterTextList.split(',');
    const byFriend = new Map<string, (typeof rows)[number] & { chapterNumber: number }>();
    for (const row of rows) {
      const here = row.mangaId === mangaId;
      const friendTexts = here ? selfTexts : row.chapterTextList.split(',');
      const chapterNumber = parseFloat(friendTexts[row.currentIndex] ?? '');
      const mapped = here
        ? row
        : {
            ...row,
            currentIndex: mapIndexAcrossSources(row.currentIndex, friendTexts, selfTexts),
          };
      const prev = byFriend.get(row.userID);
      const n = Number.isFinite(chapterNumber) ? chapterNumber : -Infinity;
      // Ties go to an entry on this site
      if (!prev || n > prev.chapterNumber || (n === prev.chapterNumber && here)) {
        byFriend.set(row.userID, { ...mapped, chapterNumber: n });
      }
    }

    const friendData = [...byFriend.values()].map(
      ({ chapterTextList: _texts, chapterNumber: _n, mangaId: friendMangaId, ...row }) => ({
        ...row,
        /** They read it on another site: currentIndex is the matching chapter here, if any */
        otherSite: friendMangaId !== mangaId,
      })
    );

    if (friendData.length === 0) {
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

  // Not tracked from this site, but maybe from another one: the extension offers to switch
  let linked: {
    mangaId: string;
    mangaName: string;
    userTitle: string | null;
    source: string;
    currentChap: string;
  } | null = null;
  if (!tracked) {
    const here = await db
      .select({ group: mangaData.mangaGroupId })
      .from(mangaData)
      .where(eq(mangaData.sourceId, sourceId))
      .get();
    if (here?.group) {
      linked =
        (await db
          .select({
            mangaId: userData.mangaId,
            mangaName: mangaData.mangaName,
            userTitle: userData.userTitle,
            source: mangaData.source,
            currentChap: userData.currentChap,
          })
          .from(userData)
          .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
          .where(and(eq(userData.userID, currentUser.id), eq(mangaData.mangaGroupId, here.group)))
          .get()) ?? null;
    }
  }

  return c.json({
    tracking: !!tracked,
    tracked: tracked,
    linked,
  });
});

/**
 * The same series on other sites (see src/lib/mangaLinks.ts), with where the user's read position
 * would land on each, and the series' tracker pages (MyAnimeList, AniList, ...).
 */
pullRouter.post('/linkedSources', zValidator('json', linkedSourcesSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId } = c.req.valid('json');

  const self = await db
    .select({ chapterTextList: mangaData.chapterTextList, group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!self) return c.json({ message: 'Manga not found' }, 404);

  const others = await linkedEntries(db, mangaId);
  const groupIds = [mangaId, ...others.map((o) => o.mangaId)];

  const reading = await db
    .select({ mangaId: userData.mangaId, currentIndex: userData.currentIndex })
    .from(userData)
    .where(and(eq(userData.userID, currentUser.id), inArray(userData.mangaId, groupIds)))
    .all();
  const readingIndex = new Map(reading.map((r) => [r.mangaId, r.currentIndex]));
  const myIndex = readingIndex.get(mangaId);
  const selfTexts = self.chapterTextList.split(',');

  const sources = others.map((o) => {
    const texts = o.chapterTextList.split(',');
    const slugs = o.slugList.split(',');
    const mapped = myIndex === undefined ? null : mapIndexAcrossSources(myIndex, selfTexts, texts);
    return {
      mangaId: o.mangaId,
      mangaName: o.mangaName,
      source: o.source,
      urlBase: o.urlBase,
      latestChapter: texts.at(-1) ?? null,
      chapterCount: texts.filter(Boolean).length,
      updateTime: o.updateTime,
      tracked: readingIndex.has(o.mangaId),
      /** Where the user's position lands here (-1: before the first chapter); null if not reading */
      mappedIndex: mapped,
      mappedChap: mapped !== null && mapped >= 0 ? texts[mapped] : null,
      /** Link to the mapped chapter, else the first one */
      readUrl: slugs.length && slugs[0] ? o.urlBase + slugs[Math.max(0, mapped ?? 0)] : null,
    };
  });

  // One link per tracker site; this manga's own IDs come first
  const idRows = await db
    .select()
    .from(mangaExternalIds)
    .where(inArray(mangaExternalIds.mangaId, groupIds))
    .all();
  idRows.sort((a, b) => groupIds.indexOf(a.mangaId) - groupIds.indexOf(b.mangaId));
  const seen = new Set<string>();
  const trackers = externalIdLinks(idRows.filter((r) => !seen.has(r.site) && seen.add(r.site)));

  return c.json({ sources, trackers });
});

/**
 * Every stored cover of a manga and of its entries on other sites (the same series, see
 * src/lib/mangaLinks.ts), for picking one. The manga's own come first.
 */
pullRouter.post('/seriesCovers', zValidator('json', linkedSourcesSchema), async (c) => {
  const db = createDb(c.env);
  const { mangaId } = c.req.valid('json');

  const self = await db
    .select({ mangaId: mangaData.mangaId, source: mangaData.source, urlBase: mangaData.urlBase })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!self) return c.json({ message: 'Manga not found' }, 404);

  const others = await linkedEntries(db, mangaId);
  const entries = [
    self,
    ...others.map(({ mangaId, source, urlBase }) => ({ mangaId, source, urlBase })),
  ];
  const covers = await db
    .select({ mangaId: coverImages.mangaId, coverIndex: coverImages.coverIndex })
    .from(coverImages)
    .where(
      inArray(
        coverImages.mangaId,
        entries.map((e) => e.mangaId)
      )
    )
    .orderBy(coverImages.coverIndex)
    .all();

  return c.json({
    sources: entries
      .map((e) => ({
        ...e,
        current: e.mangaId === mangaId,
        covers: covers.filter((cv) => cv.mangaId === e.mangaId).map((cv) => cv.coverIndex),
      }))
      .filter((e) => e.current || e.covers.length > 0),
  });
});

export default pullRouter;
