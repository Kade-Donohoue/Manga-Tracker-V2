import { createDb } from '@/db';
import {
  coverImages,
  mangaData,
  mangaStats,
  user,
  userData,
  userRequests,
  userStats,
} from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { requireAuth } from '@/middlewares/require-auth';
import { requireAdmin } from '@/middlewares/require-admin';
import { and, desc, eq, inArray, max, or, sql } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { zValidator } from '@hono/zod-validator';
import {
  newMangaSchama,
  refetchMangaSchema,
  saveImageSchema,
  updateDataSchema,
} from '@/schemas/zodSchemas';
import { chunkArray, chunkByEstimatedSize, estimateRowSize } from '@/utils';
import {
  keepUnlessEmptyList,
  parseList,
  remapReadIndex,
  statChapterCeiling,
  splitLegacyAuthor,
  titleList,
} from '@/mangaMetadata';

const adminRouter = createRouter();

adminRouter.use('*', requireAuth);
adminRouter.use('*', requireAdmin);

adminRouter.get('/getAllManga', async (c) => {
  const db = createDb(c.env);

  const rows = await db
    .select({
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      mangaId: mangaData.mangaId,
      mangaName: mangaData.mangaName,
      maxSavedAt: max(coverImages.savedAt),
      maxCoverIndex: max(coverImages.coverIndex),
      specialFetchData: mangaData.specialFetchData,
      authors: mangaData.authors,
      titles: mangaData.titles,
      description: mangaData.description,
    })
    .from(mangaData)
    .leftJoin(coverImages, eq(coverImages.mangaId, mangaData.mangaId))
    .groupBy(mangaData.mangaId)
    .all();

  return c.json({
    data: rows.map((row) => ({
      ...row,
      authors: parseList(row.authors),
      titles: parseList(row.titles),
    })),
  });
});

adminRouter.get('/getMangas/:mangaIds', async (c) => {
  const db = createDb(c.env);
  const mangaIds = c.req.param('mangaIds').split(',').filter(Boolean);

  if (mangaIds.length === 0) {
    return c.json({ error: 'No manga IDs provided' }, 400);
  }

  const mangas = await db
    .select({
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      mangaId: mangaData.mangaId,
      mangaName: mangaData.mangaName,
      maxSavedAt: max(coverImages.savedAt),
      maxCoverIndex: max(coverImages.coverIndex),
      specialFetchData: mangaData.specialFetchData,
    })
    .from(mangaData)
    .leftJoin(coverImages, eq(coverImages.mangaId, mangaData.mangaId))
    .where(inArray(mangaData.mangaId, mangaIds))
    .groupBy(mangaData.mangaId)
    .all();

  if (mangas.length === 0) {
    return c.json({ error: 'Manga not found' }, 404);
  }

  return c.json({ data: mangas }, 200);
});

adminRouter.post('/saveManga', zValidator('json', newMangaSchama), async (c) => {
  const db = createDb(c.env);
  const { fetchId, newMangaData } = c.req.valid('json');

  console.log(fetchId, newMangaData);

  const userDataKV = await c.env.KV.get(`fetchStatus:${fetchId}`);
  if (!userDataKV) {
    console.error(`Missing fetchStatus for ${fetchId}`);
    return c.json({ error: 'Missing fetch status' }, 400);
  }

  const fetchData: {
    status: string;
    url: string;
    timestamp: number;
    userCat: string;
    userId: string;
  } = JSON.parse(userDataKV);

  console.log(fetchData);
  console.log(newMangaData);

  const authors = JSON.stringify(
    newMangaData.authors ?? splitLegacyAuthor(newMangaData.author)
  );
  const titles = JSON.stringify(titleList(newMangaData.mangaName, newMangaData.titles));

  let newMangaId = crypto.randomUUID();
  const mangaId = await db
    .insert(mangaData)
    .values({
      mangaId: newMangaId,
      mangaName: newMangaData.mangaName,
      urlBase: newMangaData.urlBase,
      slugList: newMangaData.slugList,
      chapterTextList: newMangaData.chapterTextList,
      // Stats ceiling, not the raw last chapter (see statChapterCeiling)
      latestChapterText: statChapterCeiling(newMangaData.chapterTextList),
      // useAltStatCalc: false,
      specialFetchData: newMangaData.specialFetchData,
      updateTime: sql`CURRENT_TIMESTAMP`,
      sourceId: newMangaData.sourceId,
      authors,
      titles,
      description: newMangaData.description,
      source: newMangaData.source,
    })
    .onConflictDoUpdate({
      target: [mangaData.sourceId],
      set: {
        mangaName: newMangaData.mangaName,
        slugList: newMangaData.slugList,
        chapterTextList: newMangaData.chapterTextList,
        latestChapterText: statChapterCeiling(newMangaData.chapterTextList),
        specialFetchData: newMangaData.specialFetchData,
        updateTime: sql`CURRENT_TIMESTAMP`,
        // useAltStatCalc: false,
        authors: keepUnlessEmptyList(mangaData.authors, 'authors'),
        titles: keepUnlessEmptyList(mangaData.titles, 'titles'),
        description: newMangaData.description,
      },
    })
    .returning({ mangaId: mangaData.mangaId });

  await db
    .insert(userData)
    .values({
      userID: fetchData.userId,
      mangaId: mangaId[0].mangaId,
      currentIndex: newMangaData.currentIndex,
      currentChap: newMangaData.chapterTextList.split(',')[newMangaData.currentIndex],
      userCat: fetchData.userCat,
      interactTime: sql`CURRENT_TIMESTAMP`,
      addedAt: sql`CURRENT_TIMESTAMP`,
      userCoverIndex: -1,
    })
    .onConflictDoUpdate({
      target: [userData.userID, userData.mangaId],
      set: {
        currentIndex: newMangaData.currentIndex,
        currentChap: newMangaData.chapterTextList.split(',')[newMangaData.currentIndex],
        userCat: fetchData.userCat,
        interactTime: sql`CURRENT_TIMESTAMP`,
      },
    })
    .returning({ addedAt: userData.addedAt });

  if (mangaId[0].mangaId === newMangaId) {
    await db.insert(mangaStats).values({
      type: 'mangaCount',
      value: 1,
      mangaId: mangaId[0].mangaId,
    });
  }

  await db.insert(mangaStats).values({
    type: 'chapCount',
    value: statChapterCeiling(newMangaData.chapterTextList),
    mangaId: mangaId[0].mangaId,
  });
  await db
    .insert(userStats)
    .values({ userID: fetchData.userId, type: 'newManga', value: 1, mangaId: mangaId[0].mangaId });
  await db.insert(userStats).values({
    userID: fetchData.userId,
    type: 'chapsRead',
    value: Math.min(
      parseFloat(newMangaData.chapterTextList.split(',')[newMangaData.currentIndex] ?? '') || 0,
      statChapterCeiling(newMangaData.chapterTextList)
    ),
    mangaId: mangaId[0].mangaId,
  });

  await c.env.KV.put(
    `fetchStatus:${fetchId}`,
    JSON.stringify({ ...fetchData, mangaId: mangaId[0].mangaId, status: 'Success' })
  );

  return c.json({ message: 'Success', mangaId: mangaId[0].mangaId }, 200);
});

adminRouter.post('/saveCoverImage', zValidator('json', saveImageSchema), async (c) => {
  const db = createDb(c.env);
  const { img, mangaId, index } = c.req.valid('json');

  console.log(`Saving New Cover Image for mangaId: ${mangaId} at index ${index}`);
  await c.env.IMG.put(`${mangaId}/${index}`, new Uint8Array(img.data).buffer);

  await db
    .insert(coverImages)
    .values({
      mangaId: mangaId,
      coverIndex: index,
    })
    .onConflictDoUpdate({
      target: [coverImages.mangaId, coverImages.coverIndex],
      set: {
        savedAt: sql`CURRENT_TIMESTAMP`,
      },
    });

  return c.json('Success', 200);
});

adminRouter.post('/userMangaFailed/:fetchId', async (c) => {
  const fetchId = c.req.param('fetchId');

  const userDataKV = await c.env.KV.get(`fetchStatus:${fetchId}`);
  if (!userDataKV) {
    console.error(`Missing fetchStatus for ${fetchId}`);
    return c.json({ error: 'Missing fetch status' }, 400);
  }

  const fetchData: {
    status: string;
    url: string;
    timestamp: number;
    userCat: string;
    userId: string;
  } = JSON.parse(userDataKV);

  const body = await c.req.json().catch(() => ({}));
  const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 300) : undefined;

  await c.env.KV.put(
    `fetchStatus:${fetchId}`,
    JSON.stringify({ ...fetchData, status: 'failed', error: reason }),
    { expirationTtl: 3600 }
  );

  return c.json({ message: 'Success' }, 200);
});

/**
 * Upsert SET expression: take the incoming value unless it's blank or one of the placeholder
 * defaults, in which case keep the stored one.
 */
function keepUnlessPlaceholder(column: AnySQLiteColumn, name: 'description') {
  const incoming = sql.raw(`excluded.${name}`);
  return sql`CASE WHEN TRIM(COALESCE(${incoming}, '')) = ''
    OR LOWER(TRIM(${incoming})) IN ('unknown', 'unknown author', 'no description available')
    THEN ${column} ELSE ${incoming} END`;
}

/**
 * After chapter lists change, keep every reader on the chapter they were on (see remapReadIndex).
 * Only manga whose slug list actually changed are looked at.
 */
async function realignReadPositions(
  db: ReturnType<typeof createDb>,
  before: { mangaId: string; slugList: string; chapterTextList: string }[],
  after: { mangaId: string; slugList: string; chapterTextList: string }[]
) {
  const split = (list: string) => list.split(',').map((s) => s.trim());
  const oldById = new Map(before.map((m) => [m.mangaId, m]));
  const changed = after.filter((m) => {
    const old = oldById.get(m.mangaId);
    return old && old.slugList !== m.slugList;
  });
  if (changed.length === 0) return;

  const readers = await db
    .select({
      userID: userData.userID,
      mangaId: userData.mangaId,
      currentIndex: userData.currentIndex,
    })
    .from(userData)
    .where(
      inArray(
        userData.mangaId,
        changed.map((m) => m.mangaId)
      )
    )
    .all();

  const lists = new Map(
    changed.map((m) => {
      const old = oldById.get(m.mangaId)!;
      return [
        m.mangaId,
        {
          old: { slugs: split(old.slugList), texts: split(old.chapterTextList) },
          next: { slugs: split(m.slugList), texts: split(m.chapterTextList) },
        },
      ];
    })
  );

  const updates = readers.flatMap((r) => {
    const l = lists.get(r.mangaId);
    if (!l) return [];
    const newIndex = remapReadIndex(r.currentIndex, l.old, l.next);
    if (newIndex === r.currentIndex) return [];
    return [
      db
        .update(userData)
        .set({ currentIndex: newIndex, currentChap: l.next.texts[newIndex] ?? '0' })
        .where(and(eq(userData.userID, r.userID), eq(userData.mangaId, r.mangaId))),
    ];
  });

  for (const chunk of chunkArray(updates, 50)) {
    await db.batch(chunk as [(typeof chunk)[number], ...typeof chunk]);
  }
}

adminRouter.post('/updateManga', zValidator('json', updateDataSchema), async (c) => {
  const db = createDb(c.env);
  const { newData, updateStaticValues } = c.req.valid('json');

  // Safe batch size based on your table size
  const batches = chunkByEstimatedSize(newData, estimateRowSize);

  // Rows whose new sourceId already belongs to another manga (a duplicate entry). They keep their
  // old sourceId instead of failing the whole batch on the unique index; reported back so the
  // duplicate can be merged.
  const sourceIdConflicts: { mangaId: string; mangaName: string; wanted: string; kept: string }[] =
    [];

  for (const batch of batches) {
    // Chapter lists as they were, to move users' read positions along with any changes
    const before = await db
      .select({
        mangaId: mangaData.mangaId,
        slugList: mangaData.slugList,
        chapterTextList: mangaData.chapterTextList,
      })
      .from(mangaData)
      .where(
        inArray(
          mangaData.mangaId,
          batch.map((m) => m.mangaId)
        )
      )
      .all();

    const written = await db
      .insert(mangaData)
      .values(
        batch.map((m) => ({
          mangaId: m.mangaId,
          mangaName: m.mangaName,
          source: m.source,
          urlBase: m.urlBase,
          slugList: m.slugList,
          chapterTextList: m.chapterTextList,
          latestChapterText: statChapterCeiling(m.chapterTextList ?? ''),
          specialFetchData: m.specialFetchData,
          updateTime: new Date().toISOString(),
          sourceId: m.sourceId,
          // '[]' = not read this time; the upsert keeps the stored list
          authors: JSON.stringify(m.authors ?? splitLegacyAuthor(m.author)),
          titles: JSON.stringify(m.titles?.length ? titleList(m.mangaName, m.titles) : []),
          description: m.description,
        }))
      )
      .onConflictDoUpdate({
        target: mangaData.mangaId,
        set: {
          mangaName: sql`excluded.mangaName`,
          urlBase: sql`excluded.urlBase`,
          slugList: sql`excluded.slugList`,
          chapterTextList: sql`excluded.chapterTextList`,
          latestChapterText: sql`excluded.latestChapterText`,
          specialFetchData: sql`excluded.specialFetchData`,
          updateTime: sql`CURRENT_TIMESTAMP`,
          // Scrapers only send fresh values when they fetched the cover; never overwrite stored
          // text with a blank or placeholder.
          authors: keepUnlessEmptyList(mangaData.authors, 'authors'),
          titles: keepUnlessEmptyList(mangaData.titles, 'titles'),
          description: keepUnlessPlaceholder(mangaData.description, 'description'),
          ...(updateStaticValues && {
            source: sql`excluded.source`,
            sourceId: sql`CASE WHEN EXISTS (
                SELECT 1 FROM ${mangaData} AS other
                WHERE other.sourceId = excluded.sourceId AND other.mangaId <> ${mangaData.mangaId}
              ) THEN ${mangaData.sourceId} ELSE excluded.sourceId END`,
          }),
        },
      })
      .returning({ mangaId: mangaData.mangaId, sourceId: mangaData.sourceId });

    await realignReadPositions(db, before, batch);

    if (updateStaticValues) {
      const stored = new Map(written.map((row) => [row.mangaId, row.sourceId]));
      for (const m of batch) {
        const kept = stored.get(m.mangaId);
        if (kept != null && kept !== m.sourceId) {
          sourceIdConflicts.push({
            mangaId: m.mangaId,
            mangaName: m.mangaName,
            wanted: m.sourceId,
            kept,
          });
        }
      }
    }

    // Cover-only refreshes have no new chapters; skip their 0-value stat rows
    const statRows = batch.filter((m) => m.newChapterCount > 0);
    if (statRows.length > 0) {
      await db
        .insert(mangaStats)
        .values(
          statRows.map((m) => ({
            type: 'chapCount' as const,
            value: m.newChapterCount,
            mangaId: m.mangaId,
          }))
        )
        .onConflictDoUpdate({
          target: [mangaStats.id], // requires unique index
          set: {
            value: sql`excluded.value`,
          },
        });
    }
  }

  if (sourceIdConflicts.length > 0) {
    console.warn('updateManga: sourceId already used by another manga', sourceIdConflicts);
  }

  return c.json({ success: true, updated: newData.length, sourceIdConflicts });
});

adminRouter.get('/getUserRequests', async (c) => {
  const db = createDb(c.env);

  const requests = await db.select().from(userRequests).all();

  return c.json({ requests }, 200);
});

adminRouter.post('/changeRequestStatus/:requestId', async (c) => {
  const db = createDb(c.env);
  const requestId = c.req.param('requestId');
  const { newStatus } = await c.req.json();

  if (!['pending', 'inProgress', 'completed', 'denied'].includes(newStatus)) {
    return c.json({ error: 'Invalid status' }, 400);
  }

  const updateResult = await db
    .update(userRequests)
    .set({ status: newStatus })
    .where(eq(userRequests.requestID, requestId))
    .returning()
    .all();

  if (updateResult.length === 0) {
    return c.json({ error: 'Request not found' }, 404);
  }

  return c.json({ message: 'Status updated', updatedRequest: updateResult[0] }, 200);
});

adminRouter.post('/enableAltStatCalc/:mangaId', async (c) => {
  const db = createDb(c.env);
  const mangaId = c.req.param('mangaId');

  const updateResult = await db
    .update(mangaData)
    .set({ useAltStatCalc: true })
    .where(eq(mangaData.mangaId, mangaId))
    .returning()
    .all();

  if (updateResult.length === 0) {
    return c.json({ error: 'Manga not found' }, 404);
  }

  return c.json({ message: 'Alt stat calculation enabled', updatedManga: updateResult[0] }, 200);
});

// ---- Correcting manga data (admin page) ------------------------------------------------------
// Sites sometimes re-id a manga, which breaks its stored URLs. The admin finds the manga, gives a
// working chapter URL, and the puppeteer server re-scrapes everything (URL base, chapters,
// sourceId, cover) from it. Nothing is written until that refetch succeeds.

const adminMangaFields = {
  mangaId: mangaData.mangaId,
  mangaName: mangaData.mangaName,
  urlBase: mangaData.urlBase,
  slugList: mangaData.slugList,
  source: mangaData.source,
  sourceId: mangaData.sourceId,
  updateTime: mangaData.updateTime,
  authors: mangaData.authors,
  titles: mangaData.titles,
  description: mangaData.description,
};

function toAdminManga(
  row: { slugList: string; authors: string; titles: string } & Record<string, unknown>
) {
  const { slugList, authors, titles, ...rest } = row;
  const slugs = slugList.split(',').map((slug) => slug.trim());
  const firstSlug = slugs[0] ?? '';
  return {
    ...rest,
    authors: parseList(authors),
    titles: parseList(titles),
    firstSlug,
    firstChapterUrl: `${rest.urlBase ?? ''}${firstSlug}`,
    chapterCount: slugs.filter(Boolean).length,
  };
}

/** Find manga by id, name, URL or sourceId. */
adminRouter.get('/searchManga', async (c) => {
  const db = createDb(c.env);
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json({ data: [] });

  const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const likeEscaped = (column: AnySQLiteColumn) => sql`${column} LIKE ${pattern} ESCAPE '\\'`;

  const rows = await db
    .select(adminMangaFields)
    .from(mangaData)
    .where(
      or(
        eq(mangaData.mangaId, q),
        eq(mangaData.sourceId, q),
        likeEscaped(mangaData.mangaName),
        likeEscaped(mangaData.titles),
        likeEscaped(mangaData.urlBase)
      )
    )
    .limit(25)
    .all();

  return c.json({ data: rows.map(toAdminManga) });
});

adminRouter.get('/adminManga/:mangaId', async (c) => {
  const db = createDb(c.env);
  const row = await db
    .select(adminMangaFields)
    .from(mangaData)
    .where(eq(mangaData.mangaId, c.req.param('mangaId')))
    .get();

  if (!row) return c.json({ error: 'Manga not found' }, 404);
  return c.json({ data: toAdminManga(row) });
});

/** Queue a full refetch from a chapter URL; returns a job id for refetchStatus. */
adminRouter.post('/refetchManga', zValidator('json', refetchMangaSchema), async (c) => {
  const db = createDb(c.env);
  const { mangaId, url } = c.req.valid('json');

  const manga = await db
    .select({
      mangaName: mangaData.mangaName,
      slugList: mangaData.slugList,
      specialFetchData: mangaData.specialFetchData,
    })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!manga) return c.json({ message: 'Manga not found' }, 404);

  let resp: Response;
  try {
    resp = await fetch(`${c.env.PUPPETEER_SERVER}/refetchManga`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pass: c.env.SERVER_PASSWORD,
        mangaId,
        url,
        mangaName: manga.mangaName,
        oldSlugList: manga.slugList,
        specialFetchData: manga.specialFetchData,
      }),
    });
  } catch (err) {
    console.error('refetchManga: puppeteer server unreachable', err);
    return c.json({ message: 'The scraping server is unreachable' }, 502);
  }

  const body: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    return c.json({ message: body?.message || `Scraping server error ${resp.status}` }, 502);
  }

  return c.json({ jobId: body.jobId, site: body.site, url });
});

/**
 * Re-scrape a manga from its current URL with the cover fetch forced on. Scrapers only read
 * author/description when they fetch the cover, so this refreshes both along with the cover.
 */
adminRouter.post('/refreshMangaCover/:mangaId', async (c) => {
  const db = createDb(c.env);
  const mangaId = c.req.param('mangaId');

  const manga = await db
    .select({
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      specialFetchData: mangaData.specialFetchData,
    })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!manga) return c.json({ message: 'Manga not found' }, 404);

  // Latest chapter: sites sometimes drop old chapters, rarely the newest
  const latestSlug = manga.slugList
    .split(',')
    .map((slug) => slug.trim())
    .filter(Boolean)
    .at(-1);
  if (!latestSlug) return c.json({ message: 'This manga has no chapters to fetch from' }, 400);
  const url = `${manga.urlBase}${latestSlug}`;

  let resp: Response;
  try {
    resp = await fetch(`${c.env.PUPPETEER_SERVER}/refetchManga`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pass: c.env.SERVER_PASSWORD,
        mangaId,
        url,
        mangaName: manga.mangaName,
        oldSlugList: manga.slugList,
        specialFetchData: manga.specialFetchData,
      }),
    });
  } catch (err) {
    console.error('refreshMangaCover: puppeteer server unreachable', err);
    return c.json({ message: 'The scraping server is unreachable' }, 502);
  }

  const body: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    return c.json({ message: body?.message || `Scraping server error ${resp.status}` }, 502);
  }

  return c.json({ jobId: body.jobId, site: body.site, url });
});

adminRouter.get('/refetchStatus/:jobId', async (c) => {
  const jobId = encodeURIComponent(c.req.param('jobId'));
  try {
    const resp = await fetch(
      `${c.env.PUPPETEER_SERVER}/refetchStatus?jobId=${jobId}&pass=${encodeURIComponent(c.env.SERVER_PASSWORD)}`
    );
    const body: any = await resp.json().catch(() => ({}));
    if (!resp.ok) return c.json({ message: body?.message || `Scraping server error ${resp.status}` }, 502);
    return c.json(body);
  } catch (err) {
    console.error('refetchStatus: puppeteer server unreachable', err);
    return c.json({ message: 'The scraping server is unreachable' }, 502);
  }
});

export default adminRouter;
