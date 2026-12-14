import { and, count, desc, eq, gte, inArray, type SQL } from 'drizzle-orm';
import type { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { createDb } from '@/db';
import { mangaData, trackingIssues, user } from '@/db/schema';
import type { AppBindings } from '@/lib/types';
import { trackingIssuesQuerySchema } from '@/schemas/zodSchemas';

/**
 * Admin views of the extension's tracking issue reports (POST /api/extension/report), on the
 * admin router (signed in + admin): the latest reports, and counts by reason and site.
 */
export function registerTrackingIssueRoutes(router: Hono<AppBindings>) {
  router.get('/trackingIssues', zValidator('query', trackingIssuesQuerySchema), async (c) => {
    const db = createDb(c.env);
    const { days, reason, site, userId, limit } = c.req.valid('query');
    const since = Date.now() - days * 86_400_000;

    const window = gte(trackingIssues.receivedAt, since);
    const filters: SQL[] = [window];
    if (reason) filters.push(eq(trackingIssues.reason, reason));
    if (site) filters.push(eq(trackingIssues.site, site));
    if (userId) filters.push(eq(trackingIssues.userID, userId));
    const where = and(...filters);

    const [rows, byReason, bySite, byVersion] = await Promise.all([
      db
        .select({
          id: trackingIssues.id,
          reason: trackingIssues.reason,
          site: trackingIssues.site,
          sourceId: trackingIssues.sourceId,
          chapterId: trackingIssues.chapterId,
          chapterNumber: trackingIssues.chapterNumber,
          url: trackingIssues.url,
          details: trackingIssues.details,
          extensionVersion: trackingIssues.extensionVersion,
          occurredAt: trackingIssues.occurredAt,
          receivedAt: trackingIssues.receivedAt,
          userID: trackingIssues.userID,
          userName: user.name,
          mangaId: mangaData.mangaId,
          mangaName: mangaData.mangaName,
        })
        .from(trackingIssues)
        .leftJoin(user, eq(user.id, trackingIssues.userID))
        .leftJoin(mangaData, eq(mangaData.sourceId, trackingIssues.sourceId))
        .where(where)
        .orderBy(desc(trackingIssues.receivedAt))
        .limit(limit)
        .all(),
      // Counts ignore the reason/site filters so the chips can switch between them
      db
        .select({ key: trackingIssues.reason, count: count() })
        .from(trackingIssues)
        .where(window)
        .groupBy(trackingIssues.reason)
        .all(),
      db
        .select({ key: trackingIssues.site, count: count() })
        .from(trackingIssues)
        .where(window)
        .groupBy(trackingIssues.site)
        .all(),
      db
        .select({ key: trackingIssues.extensionVersion, count: count() })
        .from(trackingIssues)
        .where(window)
        .groupBy(trackingIssues.extensionVersion)
        .all(),
    ]);

    const byCount = (a: { count: number }, b: { count: number }) => b.count - a.count;
    return c.json({
      days,
      total: byReason.reduce((sum, r) => sum + r.count, 0),
      byReason: byReason.sort(byCount),
      bySite: bySite.sort(byCount),
      byVersion: byVersion.sort(byCount),
      issues: rows.map(({ details, ...row }) => ({
        ...row,
        details: parseDetails(details),
      })),
    });
  });

  /** Remove handled reports (ids from the list above) */
  router.post(
    '/trackingIssues/dismiss',
    zValidator('json', z.object({ ids: z.array(z.string().max(100)).min(1).max(500) })),
    async (c) => {
      const db = createDb(c.env);
      const { ids } = c.req.valid('json');
      // D1 caps bound parameters per statement; 100 at a time stays well under it
      let removed = 0;
      for (let i = 0; i < ids.length; i += 100) {
        const result = await db
          .delete(trackingIssues)
          .where(inArray(trackingIssues.id, ids.slice(i, i + 100)))
          .run();
        removed += result.meta?.changes ?? 0;
      }
      c.var.log.set({ dismissedIssues: removed });
      return c.json({ removed });
    }
  );
}

function parseDetails(details: string | null): Record<string, unknown> | null {
  if (!details) return null;
  try {
    return JSON.parse(details);
  } catch {
    return { raw: details };
  }
}
