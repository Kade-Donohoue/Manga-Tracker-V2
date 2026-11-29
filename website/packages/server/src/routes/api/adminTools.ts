import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { createDb } from '@/db';
import {
  coverImages,
  mangaData,
  mangaStats,
  recommendations,
  user,
  userData,
  userRequests,
  userStats,
} from '@/db/schema';
import type { Environment } from '@/env';
import type { AppBindings } from '@/lib/types';
import { getLog } from '@/lib/logger';
import { kumoFetch } from '@/lib/kumo';
import { parseList, remapReadIndex, statChapterCeiling } from '@/mangaMetadata';
import { chunkArray } from '@/utils';

type Db = ReturnType<typeof createDb>;

// ---- Refetching through the scraping server ------------------------------------------------------

export type RefetchStart =
  | { ok: true; jobId: string; site: string; url: string }
  | { ok: false; status: 400 | 404 | 502; message: string };

/**
 * Queue a full refetch of one manga on the scraping server (cover, author/description, titles,
 * chapters; sourceId/URL too, since it's written with updateStaticValues). `url` defaults to the
 * manga's latest chapter, i.e. "refresh from the current link".
 */
export async function startRefetch(
  env: Environment,
  db: Db,
  mangaId: string,
  url?: string | null
): Promise<RefetchStart> {
  const manga = await db
    .select({
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      chapterHash: mangaData.chapterHash,
      specialFetchData: mangaData.specialFetchData,
      // "index:hash" pairs: a refetched cover that's new is kept as a new index (see getAllManga)
      coverHashes: sql<string | null>`(SELECT GROUP_CONCAT(${coverImages.coverIndex} || ':' || COALESCE(${coverImages.hash}, ''))
        FROM ${coverImages} WHERE ${coverImages.mangaId} = ${mangaData.mangaId})`,
    })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!manga) return { ok: false, status: 404, message: 'Manga not found' };

  let target = url?.trim();
  if (!target) {
    // Latest chapter: sites sometimes drop old chapters, rarely the newest
    const latestSlug = manga.slugList
      .split(',')
      .map((slug) => slug.trim())
      .filter(Boolean)
      .at(-1);
    if (!latestSlug) {
      return { ok: false, status: 400, message: 'This manga has no chapters to fetch from' };
    }
    target = `${manga.urlBase}${latestSlug}`;
  }

  let resp: Response;
  try {
    resp = await kumoFetch(env, '/refetchManga', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mangaId,
        url: target,
        mangaName: manga.mangaName,
        // A refetch always sends the full list; the count is only for the new-chapter stat
        oldChapterCount: manga.slugList ? manga.slugList.split(',').length : 0,
        oldChapterHash: manga.chapterHash,
        coverHashes: manga.coverHashes,
        specialFetchData: manga.specialFetchData,
      }),
    });
  } catch (err) {
    getLog().error('Scraping server unreachable (refetch)', err, { mangaId });
    return { ok: false, status: 502, message: 'The scraping server is unreachable' };
  }

  const body: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    getLog().warn('Scraping server rejected the refetch', {
      mangaId,
      scraperStatus: resp.status,
      scraperMessage: body?.message,
    });
    return {
      ok: false,
      // Kumo refusing the request (e.g. 400: no supported site matches the URL) is the caller's
      // problem, so pass it on; anything else is the scraping server failing
      status: resp.status === 400 ? 400 : 502,
      message: body?.message || `Scraping server error ${resp.status}`,
    };
  }
  getLog().keep('refetchStarted').set({ mangaId, refetchJobId: body.jobId, site: body.site });
  return { ok: true, jobId: body.jobId, site: body.site, url: target };
}

export type RefetchStatus = {
  state: 'completed' | 'failed' | 'processing' | 'unknown';
  result?: { savedImageCount?: number; failedImageCount?: number };
  error?: string;
  detail?: string;
};

export async function getRefetchStatus(env: Environment, jobId: string): Promise<RefetchStatus> {
  const resp = await kumoFetch(env, `/refetchStatus?jobId=${encodeURIComponent(jobId)}`);
  const body: any = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(body?.message || `Scraping server error ${resp.status}`);
  return body;
}

function describeRefetchResult(result: RefetchStatus['result']) {
  const saved = result?.savedImageCount ?? 0;
  const failed = result?.failedImageCount ?? 0;
  return (
    'Refetched from the site' +
    (failed ? `; cover upload failed (${failed})` : saved ? '; cover updated' : '; no new cover')
  );
}

// ---- Read-position helpers -----------------------------------------------------------------------

const splitList = (list: string) => list.split(',').map((s) => s.trim());

export function registerAdminTools(router: Hono<AppBindings>) {
  // ---- User requests -----------------------------------------------------------------------------

  /**
   * Requests with manga and user names. In-progress refetches are checked with the scraping server
   * first, so finished ones show as completed and failed ones go back to pending with the reason.
   */
  router.get('/userRequests', async (c) => {
    const db = createDb(c.env);
    const onlyOpen = c.req.query('status') !== 'all';

    const inProgress = await db
      .select({ requestID: userRequests.requestID, jobId: userRequests.jobId })
      .from(userRequests)
      .where(eq(userRequests.status, 'inProgress'))
      .all();

    for (const r of inProgress) {
      if (!r.jobId || !r.requestID) continue;
      let status: RefetchStatus;
      try {
        status = await getRefetchStatus(c.env, r.jobId);
      } catch {
        continue; // scraping server unreachable; check again next time
      }
      if (status.state === 'processing') continue;

      const update: Partial<typeof userRequests.$inferInsert> =
        status.state === 'completed'
          ? {
              status: 'completed' as const,
              completedTime: Date.now(),
              resultMessage: describeRefetchResult(status.result),
              jobId: null,
            }
          : {
              status: 'pending' as const,
              resultMessage:
                status.state === 'failed'
                  ? `Refetch failed: ${status.error ?? 'unknown error'}`
                  : 'The refetch job was lost (scraping server restarted?). Approve again.',
              jobId: null,
            };
      await db.update(userRequests).set(update).where(eq(userRequests.requestID, r.requestID));
    }

    const rows = await db
      .select({
        requestID: userRequests.requestID,
        userID: userRequests.userID,
        userName: user.name,
        mangaId: userRequests.mangaId,
        mangaName: mangaData.mangaName,
        mangaUrlBase: mangaData.urlBase,
        type: userRequests.type,
        chapterUrl: userRequests.chapterUrl,
        notes: userRequests.notes,
        status: userRequests.status,
        submittedTime: userRequests.submittedTime,
        completedTime: userRequests.completedTime,
        resultMessage: userRequests.resultMessage,
        useAltStatCalc: mangaData.useAltStatCalc,
      })
      .from(userRequests)
      .leftJoin(user, eq(user.id, userRequests.userID))
      .leftJoin(mangaData, eq(mangaData.mangaId, userRequests.mangaId))
      .where(onlyOpen ? inArray(userRequests.status, ['pending', 'inProgress']) : undefined)
      .orderBy(desc(userRequests.submittedTime))
      .limit(onlyOpen ? 500 : 200)
      .all();

    return c.json({ requests: rows });
  });

  /** Do what the request asks for, then record the outcome on it. */
  router.post('/userRequests/:requestId/approve', async (c) => {
    c.var.log.keep('requestApproved').set({ userRequestId: c.req.param('requestId') });
    const db = createDb(c.env);
    const requestId = c.req.param('requestId');
    const request = await db
      .select()
      .from(userRequests)
      .where(eq(userRequests.requestID, requestId))
      .get();
    if (!request) return c.json({ message: 'Request not found' }, 404);
    if (request.status !== 'pending') {
      return c.json({ message: `This request is already ${request.status}` }, 409);
    }

    const finish = async (resultMessage: string) => {
      await db
        .update(userRequests)
        .set({ status: 'completed', completedTime: Date.now(), resultMessage, jobId: null })
        .where(eq(userRequests.requestID, requestId));
      return c.json({ status: 'completed', resultMessage });
    };

    switch (request.type) {
      case 'altStats': {
        const updated = await db
          .update(mangaData)
          .set({ useAltStatCalc: true })
          .where(eq(mangaData.mangaId, request.mangaId))
          .returning({ mangaId: mangaData.mangaId });
        if (updated.length === 0) return c.json({ message: 'Manga not found' }, 404);
        return finish('Alternative stats enabled');
      }

      case 'updateCoverImage':
      case 'fullUpdate': {
        // A cover refresh uses the current link; a full update follows the link the user gave
        // (e.g. the site moved the manga), falling back to the current one.
        const url = request.type === 'fullUpdate' ? request.chapterUrl : null;
        const started = await startRefetch(c.env, db, request.mangaId, url);
        if (!started.ok) {
          await db
            .update(userRequests)
            .set({ resultMessage: `Could not start: ${started.message}` })
            .where(eq(userRequests.requestID, requestId));
          return c.json({ message: started.message }, started.status);
        }
        const resultMessage = `Refetching from ${started.url}`;
        await db
          .update(userRequests)
          .set({ status: 'inProgress', jobId: started.jobId, resultMessage })
          .where(eq(userRequests.requestID, requestId));
        return c.json({ status: 'inProgress', jobId: started.jobId, resultMessage });
      }

      case 'linkSites':
        // Nothing links one series across sites yet; the admin handles it by hand
        return finish('Marked done (linking sites is handled manually)');
    }
  });

  router.post('/userRequests/:requestId/reject', async (c) => {
    c.var.log.keep('requestRejected').set({ userRequestId: c.req.param('requestId') });
    const db = createDb(c.env);
    const requestId = c.req.param('requestId');
    const body: { message?: string } = await c.req.json().catch(() => ({}));
    const updated = await db
      .update(userRequests)
      .set({
        status: 'denied',
        completedTime: Date.now(),
        resultMessage: body.message?.trim().slice(0, 500) || 'Rejected',
        jobId: null,
      })
      .where(eq(userRequests.requestID, requestId))
      .returning({ requestID: userRequests.requestID });
    if (updated.length === 0) return c.json({ message: 'Request not found' }, 404);
    return c.json({ status: 'denied' });
  });

  // ---- Data health -------------------------------------------------------------------------------

  /** Manga with their chapter lists, read in pages so a big library doesn't hit response limits. */
  async function* allMangaChapters(db: Db) {
    const PAGE = 200;
    for (let offset = 0; ; offset += PAGE) {
      const page = await db
        .select({
          mangaId: mangaData.mangaId,
          mangaName: mangaData.mangaName,
          chapterTextList: mangaData.chapterTextList,
          latestChapterText: mangaData.latestChapterText,
        })
        .from(mangaData)
        .orderBy(mangaData.mangaId)
        .limit(PAGE)
        .offset(offset)
        .all();
      yield* page;
      if (page.length < PAGE) return;
    }
  }

  async function findStatCeilingMismatches(db: Db) {
    const out: { mangaId: string; mangaName: string; stored: number; ceiling: number }[] = [];
    for await (const m of allMangaChapters(db)) {
      const ceiling = statChapterCeiling(m.chapterTextList);
      if (Math.abs(ceiling - (m.latestChapterText ?? 0)) > 1e-9) {
        out.push({ mangaId: m.mangaId, mangaName: m.mangaName, stored: m.latestChapterText, ceiling });
      }
    }
    return out;
  }

  /** Readers whose position is past the end of the chapter list (it shrank under them). */
  async function findPositionsPastEnd(db: Db) {
    const chapterCount = sql<number>`(LENGTH(${mangaData.slugList}) - LENGTH(REPLACE(${mangaData.slugList}, ',', '')) + 1)`;
    return db
      .select({
        userID: userData.userID,
        userName: user.name,
        mangaId: userData.mangaId,
        mangaName: mangaData.mangaName,
        currentIndex: userData.currentIndex,
        chapterCount,
        chapterTextList: mangaData.chapterTextList,
      })
      .from(userData)
      .innerJoin(mangaData, eq(mangaData.mangaId, userData.mangaId))
      .leftJoin(user, eq(user.id, userData.userID))
      .where(sql`${userData.currentIndex} >= ${chapterCount}`)
      .all();
  }

  /**
   * Likely duplicates: manga sharing a title (main or alternative, ignoring case and spacing).
   * The same series on two different sites shows up too; the admin decides what to merge.
   */
  async function findDuplicateGroups(db: Db) {
    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        titles: mangaData.titles,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        updateTime: mangaData.updateTime,
        chapterCount: sql<number>`(LENGTH(${mangaData.slugList}) - LENGTH(REPLACE(${mangaData.slugList}, ',', '')) + 1)`,
        readers: sql<number>`(SELECT COUNT(*) FROM ${userData} WHERE ${userData.mangaId} = ${mangaData.mangaId})`,
      })
      .from(mangaData)
      .all();

    const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
    // Union-find over manga that share any title
    const parent = new Map(rows.map((r) => [r.mangaId, r.mangaId]));
    const find = (id: string): string => {
      const p = parent.get(id)!;
      if (p === id) return id;
      const root = find(p);
      parent.set(id, root);
      return root;
    };
    const byTitle = new Map<string, string>();
    for (const r of rows) {
      for (const t of new Set([r.mangaName, ...parseList(r.titles)].map(norm).filter(Boolean))) {
        const other = byTitle.get(t);
        if (other) parent.set(find(r.mangaId), find(other));
        else byTitle.set(t, r.mangaId);
      }
    }

    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const root = find(r.mangaId);
      groups.set(root, [...(groups.get(root) ?? []), r]);
    }
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((g) => g.map(({ titles, ...rest }) => rest));
  }

  router.get('/dataHealth', async (c) => {
    const db = createDb(c.env);
    const [statCeilings, positionsPastEnd, duplicateGroups] = await Promise.all([
      findStatCeilingMismatches(db),
      findPositionsPastEnd(db),
      findDuplicateGroups(db),
    ]);
    return c.json({
      statCeilings,
      positionsPastEnd: positionsPastEnd.map(({ chapterTextList, ...rest }) => rest),
      duplicateGroups,
    });
  });

  /** Store statChapterCeiling as latestChapterText wherever it differs. */
  router.post('/dataHealth/fixStatCeilings', async (c) => {
    const db = createDb(c.env);
    const mismatches = await findStatCeilingMismatches(db);
    const updates = mismatches.map((m) =>
      db
        .update(mangaData)
        .set({ latestChapterText: m.ceiling })
        .where(eq(mangaData.mangaId, m.mangaId))
    );
    for (const chunk of chunkArray(updates, 50)) {
      await db.batch(chunk as [(typeof chunk)[number], ...typeof chunk]);
    }
    c.var.log.keep('fixStatCeilings').set({ fixed: mismatches.length });
    return c.json({ fixed: mismatches.length });
  });

  /** Move readers whose position is past the end onto the latest chapter. */
  router.post('/dataHealth/fixReadPositions', async (c) => {
    const db = createDb(c.env);
    const rows = await findPositionsPastEnd(db);
    const updates = rows.map((r) => {
      const texts = splitList(r.chapterTextList);
      return db
        .update(userData)
        .set({ currentIndex: texts.length - 1, currentChap: texts.at(-1) ?? '0' })
        .where(and(eq(userData.userID, r.userID), eq(userData.mangaId, r.mangaId)));
    });
    for (const chunk of chunkArray(updates, 50)) {
      await db.batch(chunk as [(typeof chunk)[number], ...typeof chunk]);
    }
    c.var.log.keep('fixReadPositions').set({ fixed: rows.length });
    return c.json({ fixed: rows.length });
  });

  /**
   * Merge a duplicate manga into another. Readers move to the kept one at the same chapter
   * (matched by chapter number); a reader tracking both keeps whichever position is further.
   * User stats, recommendations and requests move over; the duplicate's chapter-count stats and
   * covers are deleted with it. Everything runs as one batch, so it applies fully or not at all.
   */
  router.post('/mergeManga', async (c) => {
    const db = createDb(c.env);
    const body: { keepId?: string; removeId?: string } = await c.req.json().catch(() => ({}));
    const { keepId, removeId } = body;
    if (!keepId || !removeId) return c.json({ message: 'keepId and removeId are required' }, 400);
    if (keepId === removeId) return c.json({ message: 'Pick two different manga' }, 400);
    c.var.log.keep('mergeManga').set({ keepId, removeId });

    const both = await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        slugList: mangaData.slugList,
        chapterTextList: mangaData.chapterTextList,
      })
      .from(mangaData)
      .where(inArray(mangaData.mangaId, [keepId, removeId]))
      .all();
    const keep = both.find((m) => m.mangaId === keepId);
    const remove = both.find((m) => m.mangaId === removeId);
    if (!keep || !remove) return c.json({ message: 'Manga not found' }, 404);

    const keepLists = { slugs: splitList(keep.slugList), texts: splitList(keep.chapterTextList) };
    const removeLists = {
      slugs: splitList(remove.slugList),
      texts: splitList(remove.chapterTextList),
    };

    const readers = await db
      .select()
      .from(userData)
      .where(inArray(userData.mangaId, [keepId, removeId]))
      .all();
    const keepRows = new Map(
      readers.filter((r) => r.mangaId === keepId).map((r) => [r.userID, r])
    );

    const statements: any[] = [];
    let moved = 0;
    let combined = 0;
    for (const r of readers.filter((row) => row.mangaId === removeId)) {
      const mapped = remapReadIndex(r.currentIndex, removeLists, keepLists);
      const existing = keepRows.get(r.userID);
      if (existing) {
        combined++;
        const currentIndex = Math.max(existing.currentIndex, mapped);
        statements.push(
          db
            .update(userData)
            .set({
              currentIndex,
              currentChap: keepLists.texts[currentIndex] ?? existing.currentChap,
              interactTime: Math.max(existing.interactTime, r.interactTime),
              userTitle: existing.userTitle ?? r.userTitle,
            })
            .where(and(eq(userData.userID, r.userID), eq(userData.mangaId, keepId)))
        );
      } else {
        moved++;
        statements.push(
          db.insert(userData).values({
            userID: r.userID,
            mangaId: keepId,
            userTitle: r.userTitle,
            currentIndex: mapped,
            currentChap: keepLists.texts[mapped] ?? '0',
            userCat: r.userCat,
            interactTime: r.interactTime,
            addedAt: r.addedAt,
            // Cover indexes belong to the removed manga's covers
            userCoverIndex: -1,
          })
        );
      }
    }

    statements.push(
      db.delete(userData).where(eq(userData.mangaId, removeId)),
      db.update(userStats).set({ mangaId: keepId }).where(eq(userStats.mangaId, removeId)),
      // A recommendation already made for the kept manga wins over the duplicate's
      db.run(
        sql`UPDATE OR IGNORE ${recommendations} SET mangaId = ${keepId} WHERE mangaId = ${removeId}`
      ),
      db.delete(recommendations).where(eq(recommendations.mangaId, removeId)),
      db.update(userRequests).set({ mangaId: keepId }).where(eq(userRequests.mangaId, removeId)),
      // Its chapter-count stats duplicate the kept manga's
      db.delete(mangaStats).where(eq(mangaStats.mangaId, removeId)),
      db.delete(coverImages).where(eq(coverImages.mangaId, removeId)),
      db.delete(mangaData).where(eq(mangaData.mangaId, removeId))
    );

    await db.batch(statements as [any, ...any[]]);

    // Cover files; best effort, the database is already consistent
    let coversDeleted = 0;
    try {
      const listed = await c.env.IMG.list({ prefix: `${removeId}/` });
      const keys = listed.objects.map((o) => o.key);
      if (keys.length) await c.env.IMG.delete(keys);
      coversDeleted = keys.length;
    } catch (err) {
      getLog().warn('mergeManga: could not delete covers', { removeId, err: String(err) });
    }

    return c.json({
      message: `Merged "${remove.mangaName}" into "${keep.mangaName}"`,
      readersMoved: moved,
      readersCombined: combined,
      coversDeleted,
    });
  });
}
