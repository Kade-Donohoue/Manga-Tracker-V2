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
import { z } from 'zod';
import {
  type ChapterUpdate,
  newMangaSchama,
  refetchMangaSchema,
  saveImageSchema,
  startAutoUpdateSchema,
  updateDataSchema,
} from '@/schemas/zodSchemas';
import { chunkArray, chunkByEstimatedSize, estimateRowSize, readJsonBody } from '@/utils';
import { getRefetchStatus, registerAdminTools, startRefetch } from './adminTools';
import { registerTrackingIssueRoutes } from './trackingIssues.admin';
import { kumoFetch } from '@/lib/kumo';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppBindings } from '@/lib/types';
import { preview } from '@/lib/logger';
import { bumpSyncForReaders } from '@/lib/sync';
import { linkManga, storeExternalIds } from '@/lib/mangaLinks';
import { findTrackedDuplicate, switchSource } from '@/lib/sourceSwitch';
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

/** Characters of slugList sent as a Comix manga's tail (~40 chapters). */
const COMIX_TAIL_CHARS = 800;

adminRouter.get('/getAllManga', async (c) => {
  const db = createDb(c.env);

  // ?compact=1 (the scraping server's auto update): no chapter lists, only what it needs to check
  // a fresh scrape against them (first slug, count and hash), plus the stored covers' hashes.
  if (c.req.query('compact') === '1') {
    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        urlBase: mangaData.urlBase,
        firstSlug: sql<string>`TRIM(SUBSTR(${mangaData.slugList}, 1, INSTR(${mangaData.slugList} || ',', ',') - 1))`,
        chapterCount: sql<number>`CASE WHEN ${mangaData.slugList} = '' THEN 0
          ELSE LENGTH(${mangaData.slugList}) - LENGTH(REPLACE(${mangaData.slugList}, ',', '')) + 1 END`,
        chapterHash: mangaData.chapterHash,
        maxSavedAt: max(coverImages.savedAt),
        maxCoverIndex: max(coverImages.coverIndex),
        coverCheckedAt: mangaData.coverCheckedAt,
        chaptersCheckedAt: mangaData.chaptersCheckedAt,
        // Comix only: the end of the stored lists, whose chapter ids let it stop paging at the
        // first known chapter. Cut by characters (cheap); the scraper drops the partial entry.
        slugTail: sql<string | null>`CASE WHEN ${mangaData.urlBase} LIKE '%comix%'
          THEN SUBSTR(${mangaData.slugList}, -${sql.raw(String(COMIX_TAIL_CHARS))}) END`,
        textTail: sql<string | null>`CASE WHEN ${mangaData.urlBase} LIKE '%comix%'
          THEN SUBSTR(${mangaData.chapterTextList}, -${sql.raw(String(COMIX_TAIL_CHARS / 2))}) END`,
        // "index:hash" pairs, hash blank for covers saved before hashing
        coverHashes: sql<
          string | null
        >`GROUP_CONCAT(${coverImages.coverIndex} || ':' || COALESCE(${coverImages.hash}, ''))`,
        specialFetchData: mangaData.specialFetchData,
      })
      .from(mangaData)
      .leftJoin(coverImages, eq(coverImages.mangaId, mangaData.mangaId))
      .groupBy(mangaData.mangaId)
      .all();

    return c.json({ data: rows });
  }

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
  // Once per manga added: always worth a line (which site, how many chapters, who added it)
  c.var.log.keep('mangaSaved').set({ fetchId, mangaName: newMangaData.mangaName });

  // Chapter numbers are stored with '.', never '-'. The scraper hashed what it sent, so a list
  // that had to be changed here no longer matches its hash; store none and let the next update
  // send the full list and fill it in.
  const sentTexts = newMangaData.chapterTextList;
  newMangaData.chapterTextList = sentTexts.replace(/-/g, '.');
  const chapterHash =
    sentTexts === newMangaData.chapterTextList ? (newMangaData.chapterHash ?? null) : null;

  const userDataKV = await c.env.KV.get(`fetchStatus:${fetchId}`);
  if (!userDataKV) {
    // The 1h KV entry expired (slow scrape) or the fetchId is wrong; the user never gets the manga
    c.var.log.warn('Missing fetchStatus for saved manga', { fetchId });
    return c.json({ error: 'Missing fetch status' }, 400);
  }

  const fetchData: {
    status: string;
    url: string;
    timestamp: number;
    userCat: string;
    userId: string;
    /** Switching sources: the manga this one replaces in the user's list (see addMangaSchema) */
    switchFrom?: string;
  } = JSON.parse(userDataKV);

  c.var.log.set({
    forUserId: fetchData.userId,
    sourceUrl: fetchData.url,
    chapterCount: newMangaData.chapterTextList.split(',').length,
    scrapeMs: Date.now() - fetchData.timestamp,
  });

  const authors = JSON.stringify(newMangaData.authors ?? splitLegacyAuthor(newMangaData.author));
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
      chapterHash,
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
        chapterHash,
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

  const savedId = mangaId[0].mangaId;

  // Tracker IDs, then link it to the series' entries on other sites
  try {
    await storeExternalIds(db, [{ mangaId: savedId, externalIds: newMangaData.externalIds }]);
    const { changed } = await linkManga(db, [savedId]);
    if (changed.length) c.var.log.set({ linkedManga: changed.length });
  } catch (err) {
    // Linking is extra; the add itself must still go through
    c.var.log.warn('Linking the saved manga failed', { mangaId: savedId, err: String(err) });
  }

  if (mangaId[0].mangaId === newMangaId) {
    await db.insert(mangaStats).values({
      type: 'mangaCount',
      value: 1,
      mangaId: savedId,
    });
  }

  await db.insert(mangaStats).values({
    type: 'chapCount',
    value: statChapterCeiling(newMangaData.chapterTextList),
    mangaId: savedId,
  });

  // Switching sources: this manga takes the old one's place in the user's list. If that's gone
  // (removed while this was scraping), it's an ordinary add.
  const switched =
    fetchData.switchFrom && fetchData.switchFrom !== savedId
      ? await switchSource(
          db,
          fetchData.userId,
          fetchData.switchFrom,
          savedId,
          newMangaData.currentIndex
        )
      : null;
  if (switched && !switched.ok) {
    c.var.log.warn('Source switch fell back to an add', {
      switchFrom: fetchData.switchFrom,
      reason: switched.message,
    });
  }
  c.var.log.set({ switchedFrom: switched?.ok ? fetchData.switchFrom : null });

  // An add of a series the user already reads on another site: the add goes through, and the
  // user picks which one to keep (POST /data/update/resolveDuplicate)
  const duplicateOf = switched?.ok
    ? null
    : await findTrackedDuplicate(db, fetchData.userId, savedId).catch((err) => {
        c.var.log.warn('Duplicate check failed', { err: String(err) });
        return null;
      });
  c.var.log.set({ duplicateOf: duplicateOf?.mangaId ?? null });

  if (!switched?.ok) {
    await db
      .insert(userData)
      .values({
        userID: fetchData.userId,
        mangaId: savedId,
        currentIndex: newMangaData.currentIndex,
        currentChap: newMangaData.chapterTextList.split(',')[newMangaData.currentIndex],
        userCat: fetchData.userCat,
        // ms, like every other writer (it was CURRENT_TIMESTAMP text, which the "Last
        // interacted" sort can't compare with numbers). addedAt stays text: its readers take both.
        interactTime: Date.now(),
        addedAt: sql`CURRENT_TIMESTAMP`,
        userCoverIndex: -1,
      })
      .onConflictDoUpdate({
        target: [userData.userID, userData.mangaId],
        set: {
          currentIndex: newMangaData.currentIndex,
          currentChap: newMangaData.chapterTextList.split(',')[newMangaData.currentIndex],
          userCat: fetchData.userCat,
          interactTime: Date.now(),
        },
      });

    // A second copy of a series isn't a new manga, and its chapters were already counted
    if (!duplicateOf) {
      await db
        .insert(userStats)
        .values({ userID: fetchData.userId, type: 'newManga', value: 1, mangaId: savedId });
      await db.insert(userStats).values({
        userID: fetchData.userId,
        type: 'chapsRead',
        value: Math.min(
          parseFloat(newMangaData.chapterTextList.split(',')[newMangaData.currentIndex] ?? '') || 0,
          statChapterCeiling(newMangaData.chapterTextList)
        ),
        mangaId: savedId,
      });
    }
  }

  await c.env.KV.put(
    `fetchStatus:${fetchId}`,
    JSON.stringify({
      ...fetchData,
      mangaId: mangaId[0].mangaId,
      status: 'Success',
      ...(duplicateOf && { duplicateOf }),
    })
  );
  c.var.log.set({ mangaId: mangaId[0].mangaId, newManga: mangaId[0].mangaId === newMangaId });

  // The adder's other open tabs; a re-add that replaced the chapter lists affects every reader
  await bumpSyncForReaders(db, [mangaId[0].mangaId], 'manga', c.var.log);

  return c.json({ message: 'Success', mangaId: mangaId[0].mangaId }, 200);
});

adminRouter.post('/saveCoverImage', zValidator('json', saveImageSchema), async (c) => {
  const db = createDb(c.env);
  const { img, mangaId, index, hash } = c.req.valid('json');

  c.var.log.set({ mangaId, coverIndex: index });
  // base64 from current scraping servers; older ones send a JSON-encoded Buffer ({ data: [...] })
  const bytes =
    typeof img === 'string'
      ? Uint8Array.from(atob(img), (ch) => ch.charCodeAt(0))
      : new Uint8Array(img.data);
  await c.env.IMG.put(`${mangaId}/${index}`, bytes.buffer);

  await db
    .insert(coverImages)
    .values({
      mangaId: mangaId,
      coverIndex: index,
      hash: hash ?? null,
    })
    .onConflictDoUpdate({
      target: [coverImages.mangaId, coverImages.coverIndex],
      set: {
        savedAt: sql`CURRENT_TIMESTAMP`,
        // A replaced image without a hash must not keep the old image's hash
        hash: hash ?? null,
      },
    });

  return c.json('Success', 200);
});

adminRouter.post('/userMangaFailed/:fetchId', async (c) => {
  const fetchId = c.req.param('fetchId');

  const userDataKV = await c.env.KV.get(`fetchStatus:${fetchId}`);
  if (!userDataKV) {
    c.var.log.warn('Missing fetchStatus for failed manga', { fetchId });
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
  // A user's add failed on the scraper: always visible, it's what breaks when a site changes
  c.var.log.warn('Scrape failed for a user add', {
    fetchId,
    forUserId: fetchData.userId,
    sourceUrl: fetchData.url,
    reason,
  });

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

/** A chapter list to write in updateManga, already resolved to the full lists. */
type ChapterWrite = {
  mangaId: string;
  slugList: string;
  chapterTextList: string;
  chapterHash: string | null;
  /** Append only: write only while the stored hash is still this */
  baseHash?: string;
  newChapterCount: number;
};

/**
 * Saves an auto update or refetch from the scraping server. Chapter lists come as unchanged /
 * append / full (see chapterUpdate), so most manga send no list at all. Metadata is written with
 * one upsert per chunk; changed chapter lists are written one statement per manga.
 * The body may be gzipped.
 */
adminRouter.post('/updateManga', async (c) => {
  const db = createDb(c.env);

  let body: unknown;
  try {
    body = await readJsonBody(await c.req.arrayBuffer());
  } catch (err) {
    return c.json({ message: 'Body is not valid JSON', cause: String(err) }, 400);
  }
  const parsed = updateDataSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { message: 'Invalid update data', cause: z.prettifyError(parsed.error).slice(0, 1000) },
      400
    );
  }
  const { newData, updateStaticValues, chaptersChecked } = parsed.data;

  // Stored hashes, which also says which manga still exist: one deleted since the scrape started
  // is skipped rather than re-created by the upsert.
  const storedHash = new Map<string, string | null>();
  for (const ids of chunkArray(
    newData.map((m) => m.mangaId),
    90
  )) {
    const rows = await db
      .select({ mangaId: mangaData.mangaId, chapterHash: mangaData.chapterHash })
      .from(mangaData)
      .where(inArray(mangaData.mangaId, ids))
      .all();
    for (const row of rows) storedHash.set(row.mangaId, row.chapterHash);
  }
  const present = newData.filter((m) => storedHash.has(m.mangaId));
  const missing = newData.filter((m) => !storedHash.has(m.mangaId)).map((m) => m.mangaId);

  // Older scraping servers send the full lists at the top level
  const chaptersOf = (m: (typeof newData)[number]): ChapterUpdate =>
    m.chapters ??
    (m.slugList != null && m.chapterTextList != null
      ? { mode: 'full', hash: null, slugList: m.slugList, chapterTextList: m.chapterTextList }
      : { mode: 'unchanged' });

  // Appends to a list that changed since the scrape started (another update, a refetch, an add)
  // can't be applied; the next update sends against the new hash.
  const chapterConflicts: string[] = [];
  const changed = present.flatMap((m) => {
    const chapters = chaptersOf(m);
    if (chapters.mode === 'unchanged') return [];
    if (chapters.mode === 'append' && storedHash.get(m.mangaId) !== chapters.baseHash) {
      chapterConflicts.push(m.mangaId);
      return [];
    }
    return [{ m, chapters }];
  });

  // The stored lists of manga whose list changes: appended to, compared for new chapters, and used
  // to keep readers on their chapter
  const before = new Map<string, { mangaId: string; slugList: string; chapterTextList: string }>();
  for (const ids of chunkArray(
    changed.map(({ m }) => m.mangaId),
    50
  )) {
    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        slugList: mangaData.slugList,
        chapterTextList: mangaData.chapterTextList,
      })
      .from(mangaData)
      .where(inArray(mangaData.mangaId, ids))
      .all();
    for (const row of rows) before.set(row.mangaId, row);
  }

  const writes: ChapterWrite[] = changed.flatMap(({ m, chapters }) => {
    const old = before.get(m.mangaId);
    if (!old) return [];
    if (chapters.mode === 'append') {
      return [
        {
          mangaId: m.mangaId,
          slugList: old.slugList ? `${old.slugList},${chapters.slugs}` : chapters.slugs,
          chapterTextList: old.slugList
            ? `${old.chapterTextList},${chapters.texts}`
            : chapters.texts,
          chapterHash: chapters.hash,
          baseHash: chapters.baseHash,
          newChapterCount: m.newChapterCount ?? chapters.slugs.split(',').length,
        },
      ];
    }
    const oldSlugs = new Set(old.slugList.split(',').map((s) => s.trim()));
    return [
      {
        mangaId: m.mangaId,
        slugList: chapters.slugList,
        chapterTextList: chapters.chapterTextList,
        chapterHash: chapters.hash,
        newChapterCount:
          m.newChapterCount ??
          chapters.slugList
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s && !oldSlugs.has(s)).length,
      },
    ];
  });

  // Rows whose new sourceId already belongs to another manga (a duplicate entry). They keep their
  // old sourceId instead of failing the whole batch on the unique index; reported back so the
  // duplicate can be merged.
  const sourceIdConflicts: { mangaId: string; mangaName: string; wanted: string; kept: string }[] =
    [];

  const now = new Date().toISOString();
  for (const batch of chunkByEstimatedSize(present, estimateRowSize)) {
    const written = await db
      .insert(mangaData)
      .values(
        batch.map((m) => ({
          mangaId: m.mangaId,
          mangaName: m.mangaName,
          source: m.source,
          urlBase: m.urlBase,
          // Only used if the row vanished mid-request; chapter lists are written below
          slugList: '',
          chapterTextList: '',
          latestChapterText: 0,
          specialFetchData: m.specialFetchData,
          updateTime: now,
          sourceId: m.sourceId,
          // '[]' = not read this time; the upsert keeps the stored list
          authors: JSON.stringify(m.authors ?? splitLegacyAuthor(m.author)),
          titles: JSON.stringify(m.titles?.length ? titleList(m.mangaName, m.titles) : []),
          description: m.description,
          coverCheckedAt: m.coverChecked ? now : null,
        }))
      )
      .onConflictDoUpdate({
        target: mangaData.mangaId,
        set: {
          mangaName: sql`excluded.mangaName`,
          urlBase: sql`excluded.urlBase`,
          specialFetchData: sql`excluded.specialFetchData`,
          updateTime: sql`CURRENT_TIMESTAMP`,
          coverCheckedAt: sql`COALESCE(excluded.coverCheckedAt, ${mangaData.coverCheckedAt})`,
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
  }

  // Tracker IDs and titles come with the metadata (alongside the cover check, about weekly per
  // manga); link the manga that sent either. Extra, so a failure doesn't fail the update.
  let linked = 0;
  try {
    await storeExternalIds(db, present);
    const relink = present
      .filter((m) => Object.keys(m.externalIds ?? {}).length > 0 || (m.titles?.length ?? 0) > 0)
      .map((m) => m.mangaId);
    if (relink.length) linked = (await linkManga(db, relink)).changed.length;
  } catch (err) {
    c.var.log.warn('updateManga: linking failed', { err: String(err) });
  }

  // Chapter lists. Each statement carries whole lists, so keep batches small.
  let newChapters = 0;
  let chaptersWritten = 0;
  /** Manga whose chapter list was written: their readers' open clients should refetch */
  const changedMangaIds: string[] = [];
  for (const chunk of chunkArray(writes, 20)) {
    const statements = chunk.map((w) =>
      db
        .update(mangaData)
        .set({
          slugList: w.slugList,
          chapterTextList: w.chapterTextList,
          chapterHash: w.chapterHash,
          latestChapterText: statChapterCeiling(w.chapterTextList),
        })
        .where(
          w.baseHash
            ? and(eq(mangaData.mangaId, w.mangaId), eq(mangaData.chapterHash, w.baseHash))
            : eq(mangaData.mangaId, w.mangaId)
        )
        .returning({ mangaId: mangaData.mangaId })
    );
    const results = await db.batch(
      statements as [(typeof statements)[number], ...typeof statements]
    );

    const applied = chunk.filter((w, i) => {
      if ((results[i] as unknown[]).length > 0) return true;
      chapterConflicts.push(w.mangaId);
      return false;
    });
    chaptersWritten += applied.length;
    changedMangaIds.push(...applied.map((w) => w.mangaId));

    // Appends keep every existing chapter at its index, so only full lists can move readers
    const replaced = applied.filter((w) => !w.baseHash);
    await realignReadPositions(
      db,
      replaced.map((w) => before.get(w.mangaId)!),
      replaced
    );

    // Cover-only refreshes have no new chapters; skip their 0-value stat rows
    const statRows = applied.filter((w) => w.newChapterCount > 0);
    for (const rows of chunkArray(statRows, 15)) {
      await db.insert(mangaStats).values(
        rows.map((w) => ({
          type: 'chapCount' as const,
          value: w.newChapterCount,
          mangaId: w.mangaId,
        }))
      );
    }
    newChapters += statRows.reduce((sum, w) => sum + w.newChapterCount, 0);
  }

  // A list whose update couldn't be applied isn't confirmed current
  const confirmed = chaptersChecked.filter((id) => !chapterConflicts.includes(id));
  for (const ids of chunkArray(confirmed, 90)) {
    await db
      .update(mangaData)
      .set({ chaptersCheckedAt: now })
      .where(inArray(mangaData.mangaId, ids));
  }

  // Metadata-only updates (every manga, every run) don't bump: that would refetch every client
  await bumpSyncForReaders(db, changedMangaIds, 'manga', c.var.log);

  // One batch per scraper run: keep its summary as the update history
  c.var.log.keep('mangaUpdateBatch').set({
    updated: present.length,
    chaptersWritten,
    chaptersConfirmed: confirmed.length,
    newChapters,
    linked,
    missing: missing.length,
    ...(missing.length ? { missingIds: preview(missing) } : {}),
  });
  if (sourceIdConflicts.length > 0) {
    c.var.log.warn('updateManga: sourceId already used by another manga', {
      sourceIdConflicts: preview(sourceIdConflicts),
    });
  }
  if (chapterConflicts.length > 0) {
    c.var.log.warn('updateManga: chapter list changed since the scrape, not applied', {
      chapterConflicts: preview(chapterConflicts),
    });
  }

  return c.json({
    success: true,
    updated: present.length,
    chaptersWritten,
    chaptersConfirmed: confirmed.length,
    newChapters,
    missing,
    chapterConflicts,
    sourceIdConflicts,
  });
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
// working chapter URL, and Kumo re-scrapes everything (URL base, chapters,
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
  const { mangaId, url, preview: previewOnly } = c.req.valid('json');
  const started = await startRefetch(c.env, createDb(c.env), mangaId, url, previewOnly);
  if (!started.ok) return c.json({ message: started.message }, started.status);
  return c.json({ jobId: started.jobId, site: started.site, url: started.url });
});

/**
 * Re-scrape a manga from its current URL with the cover fetch forced on. Scrapers only read
 * author/description when they fetch the cover, so this refreshes both along with the cover.
 */
adminRouter.post('/refreshMangaCover/:mangaId', async (c) => {
  const started = await startRefetch(c.env, createDb(c.env), c.req.param('mangaId'));
  if (!started.ok) return c.json({ message: started.message }, started.status);
  return c.json({ jobId: started.jobId, site: started.site, url: started.url });
});

adminRouter.get('/refetchStatus/:jobId', async (c) => {
  try {
    return c.json(await getRefetchStatus(c.env, c.req.param('jobId')));
  } catch (err) {
    c.var.log.error('refetchStatus failed', err, { refetchJobId: c.req.param('jobId') });
    return c.json({ message: (err as Error).message || 'The scraping server is unreachable' }, 502);
  }
});

// ---- Auto updates (run by Kumo) --------------------------------------------------------------

/** Forward Kumo's response (status and body) as-is; 502 when Kumo can't be reached. */
async function forwardKumo(c: Context<AppBindings>, path: string, init?: RequestInit) {
  let resp: Response;
  try {
    resp = await kumoFetch(c.env, path, init);
  } catch (err) {
    c.var.log.error('Scraping server unreachable', err, { kumoPath: path });
    return c.json({ message: 'The scraping server is unreachable' }, 502);
  }
  const body: any = await resp.json().catch(() => ({}));
  return c.json(body, resp.status as ContentfulStatusCode);
}

/** Start an auto update now; options as in startAutoUpdateSchema. 409 while one is running. */
adminRouter.post('/autoUpdate', zValidator('json', startAutoUpdateSchema), async (c) => {
  const options = c.req.valid('json');
  c.var.log.keep('autoUpdateRequested').set({ autoUpdateOptions: options });
  return forwardKumo(c, '/autoUpdate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
});

/** The running auto update (with progress), the last one, and when the next is scheduled. */
adminRouter.get('/autoUpdate/status', (c) => forwardKumo(c, '/autoUpdate/status'));

// Request approval, data-health checks and manga merging
registerAdminTools(adminRouter);
registerTrackingIssueRoutes(adminRouter);

export default adminRouter;
