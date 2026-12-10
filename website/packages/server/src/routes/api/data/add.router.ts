import { createDb } from '@/db';
import { createRouter } from '@/lib/create-app';
import { bumpSync } from '@/lib/sync';
import { requireAuth } from '@/middlewares/require-auth';
import { User } from 'better-auth';
import { zValidator } from '@hono/zod-validator';
import {
  addMangaSchema,
  addRecomendedSchema,
  addStatusSchema,
  addUserRequestSchema,
} from '@/schemas/zodSchemas';
import { recommendations, userData, userRequests } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { preview } from '@/lib/logger';
import { kumoFetch } from '@/lib/kumo';
import { trackedInSeries } from '@/lib/mangaLinks';

const addRouter = createRouter();

addRouter.post('/addManga', zValidator('json', addMangaSchema), async (c) => {
  const currentUser: User = c.get('user');
  const { urls, userCat, switchFrom } = c.req.valid('json');

  if (urls && urls.length <= 0) return c.json({ Message: 'No Urls Provided!' }, 500);

  if (switchFrom) {
    if (urls.length !== 1) {
      return c.json({ message: 'Switching sources takes exactly one URL' }, 400);
    }
    const tracked = await createDb(c.env)
      .select({ mangaId: userData.mangaId })
      .from(userData)
      .where(and(eq(userData.userID, currentUser.id), eq(userData.mangaId, switchFrom)))
      .get();
    if (!tracked) return c.json({ message: 'You are not tracking that manga' }, 404);
  }

  c.var.log.set({ urlCount: urls.length, userCat, switchFrom: switchFrom ?? null });

  const query = new URLSearchParams(urls.map((url) => ['urls', url]));
  const mangaReq: any = await kumoFetch(c.env, `/getManga?${query}`);

  if (!mangaReq.ok) {
    const errorResp = await mangaReq.json().catch(() => ({}));
    c.var.log.warn('Scraping server rejected the add request', {
      scraperStatus: mangaReq.status,
      scraperMessage: errorResp.message,
      urls: preview(urls, 5),
    });
    return c.json(
      {
        message: errorResp.message,
      },
      mangaReq.status
    );
  }

  const ids: {
    batchId: string;
    enqueued: { fetchId: string; url: string }[];
    /** URLs Kumo refused (unsupported site, bad link), passed back to the client as-is */
    rejected?: { reason: string; url: string }[];
    /** @deprecated Older scraping servers' name for `rejected` */
    errors?: { reason: string; url: string }[];
  } = await mangaReq.json();
  const rejected = ids.rejected ?? ids.errors ?? [];
  c.var.log.set({ batchId: ids.batchId, enqueued: ids.enqueued?.length ?? 0 });
  if (rejected.length) {
    // Usually unsupported sites or bad links; worth seeing to know what users try to add
    c.var.log.warn('Some URLs could not be queued', {
      rejected: rejected.length,
      errors: preview(rejected, 5),
    });
  }

  await Promise.all(
    ids.enqueued.map((m) =>
      c.env.KV.put(
        `fetchStatus:${m.fetchId}`,
        JSON.stringify({
          status: 'processing',
          url: m.url,
          timestamp: Date.now(),
          userCat: userCat,
          userId: currentUser.id,
          ...(switchFrom && { switchFrom }),
        }),
        { expirationTtl: 3600 }
      )
    )
  );

  return c.json({ ...ids, rejected }, 200);
});

addRouter.post('/checkStatus', zValidator('json', addStatusSchema), async (c) => {
  const currentUser: User = c.get('user');
  const { batchId, fetchIds } = c.req.valid('json');

  if (!batchId || !fetchIds || fetchIds.length <= 0)
    return c.json({ message: 'No ID provided!' }, 400);

  const rawStatus = await Promise.all(fetchIds.map((id) => c.env.KV.get(`fetchStatus:${id}`)));

  const status = [];

  for (let i = 0; i < fetchIds.length; i++) {
    const statusRaw = rawStatus[i];
    const fetchId = fetchIds[i];

    if (!statusRaw) {
      status.push({
        fetchId,
        status: 'unknown',
      });
      continue;
    }

    const curStat = JSON.parse(statusRaw);

    if (curStat.userId !== currentUser.id) {
      return c.json({ message: `Unauthorized for fetchId ${fetchId}` }, 401);
    }

    status.push({
      fetchId,
      status: curStat.status,
      url: curStat.url,
      mangaId: curStat.mangaId,
      error: curStat.error,
      /** Already read on another site; the user chooses which to keep (resolveDuplicate) */
      duplicateOf: curStat.duplicateOf,
    });
  }

  return c.json({ status }, 200);
});

addRouter.post('/recomended', zValidator('json', addRecomendedSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaId, index, currentChap, userCat } = c.req.valid('json');

  // Already reading this series (this entry or another site's): never overwrite their place or
  // category, and never add a second copy. The recommendation just counts as accepted.
  const mine = await trackedInSeries(db, currentUser.id, mangaId);
  if (mine) {
    const accepted = await db
      .update(recommendations)
      .set({ status: 'accepted' })
      .where(
        and(eq(recommendations.receiverId, currentUser.id), eq(recommendations.mangaId, mangaId))
      )
      .returning({ recommenderId: recommendations.recommenderId });
    await bumpSync(
      db,
      [currentUser.id, ...accepted.map((r) => r.recommenderId)],
      'friends',
      c.var.log
    );
    return c.json({ message: 'Already in your list. Kept your place.', alreadyTracking: true });
  }

  const upsertResult = await db
    .insert(userData)
    .values({
      userID: currentUser.id,
      mangaId: mangaId,
      currentIndex: index,
      currentChap: String(currentChap),
      userCat: userCat,
      interactTime: Date.now(),
    })
    .onConflictDoUpdate({
      target: [userData.userID, userData.mangaId],
      set: {
        currentIndex: index,
        currentChap: String(currentChap),
        userCat,
        interactTime: Date.now(),
      },
    })
    .run();

  if (!upsertResult.success) {
    return new Response(
      JSON.stringify({ message: 'Unable to save to Database contact support!' }),
      { status: 500 }
    );
  }

  const accepted = await db
    .update(recommendations)
    .set({ status: 'accepted' })
    .where(
      and(eq(recommendations.receiverId, currentUser.id), eq(recommendations.mangaId, mangaId))
    )
    .returning({ recommenderId: recommendations.recommenderId });

  await bumpSync(db, [currentUser.id], 'manga', c.var.log);
  // The recommendation's status shows on both sides of the friendship
  await bumpSync(
    db,
    [currentUser.id, ...accepted.map((r) => r.recommenderId)],
    'friends',
    c.var.log
  );

  if (upsertResult.meta.rows_written <= 0 || !upsertResult.meta.changed_db) {
    return new Response(JSON.stringify({ message: 'Already Tracked, Updated chapter!' }), {
      status: 200,
    });
  }

  return new Response(JSON.stringify({ message: 'Success!' }), { status: 200 });
});

addRouter.post('/request', zValidator('json', addUserRequestSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { mangaIds, type, notes, chapterUrl } = c.req.valid('json');

  if (!mangaIds?.length) {
    return new Response(JSON.stringify({ message: 'No mangaIds provided' }), { status: 400 });
  }

  const rows: Array<{
    requestID: string;
    userID: string;
    mangaId: string;
    type: (typeof userRequests.$inferInsert)['type'];
    submittedTime: number;
    status: 'pending';
    notes?: string;
    chapterUrl?: string;
  }> = mangaIds.map((mangaId) => ({
    requestID: crypto.randomUUID(),
    userID: currentUser.id,
    mangaId,
    type,
    submittedTime: Date.now(),
    status: 'pending',
    notes: notes || undefined,
    chapterUrl,
  }));

  const insertResult = await db.insert(userRequests).values(rows).run();

  if (!insertResult.success) {
    return new Response(JSON.stringify({ message: 'Unable to submit request contact support!' }), {
      status: 500,
    });
  }

  return new Response(JSON.stringify({ message: 'Request submitted successfully!' }), {
    status: 200,
  });
});

export default addRouter;
