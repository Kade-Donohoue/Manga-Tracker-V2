import { createRouter } from '@/lib/create-app';
import { createDb } from '@/db';
import { trackingIssues } from '@/db/schema';
import { requireAuth } from '@/middlewares/require-auth';
import { trackingIssueReportSchema } from '@/schemas/zodSchemas';
import { zValidator } from '@hono/zod-validator';
import { and, count, eq, gte, isNull } from 'drizzle-orm';
import type { User } from 'better-auth';

/**
 * Public routes for the browser extension. The Firefox build is unlisted on AMO: Mozilla signs
 * it, and the signed .xpi plus the updates.json its manifest's update_url points at are kept in
 * R2 under extension/firefox/ (uploaded by the extension's `pnpm release:firefox`).
 */
const extensionRouter = createRouter();

const FIREFOX_PREFIX = 'extension/firefox/';
const UPDATES_KEY = `${FIREFOX_PREFIX}updates.json`;

type UpdatesManifest = {
  addons: Record<string, { updates: { version: string; update_link: string }[] }>;
};

async function readUpdates(bucket: R2Bucket): Promise<UpdatesManifest | null> {
  const obj = await bucket.get(UPDATES_KEY);
  if (!obj) return null;
  try {
    return (await obj.json()) as UpdatesManifest;
  } catch {
    return null;
  }
}

/** Newest entry in updates.json (entries are appended in release order). */
function latestFirefox(manifest: UpdatesManifest | null) {
  const addon = manifest && Object.values(manifest.addons)[0];
  const updates = addon?.updates ?? [];
  return updates[updates.length - 1] ?? null;
}

/** Latest version per browser, for the site's install button and "update available" notice. */
extensionRouter.get('/latest', async (c) => {
  const firefox = latestFirefox(await readUpdates(c.env.IMG));
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({
    chrome: c.env.EXTENSION_CHROME_VERSION ?? null,
    firefox: firefox?.version ?? null,
    firefoxUrl: firefox?.update_link ?? null,
  });
});

/** Firefox polls this (the manifest's update_url) to auto-update. */
extensionRouter.get('/firefox/updates.json', async (c) => {
  const obj = await c.env.IMG.get(UPDATES_KEY);
  if (!obj) return c.json({ addons: {} });
  return new Response(obj.body, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
});

/** Signed .xpi downloads. Only files matching the release naming are served. */
extensionRouter.get('/firefox/:file', async (c) => {
  const file = c.req.param('file');
  if (!/^tomari-[0-9][0-9.]*\.xpi$/.test(file)) return c.json({ error: 'Not found' }, 404);

  const obj = await c.env.IMG.get(`${FIREFOX_PREFIX}${file}`);
  if (!obj) return c.json({ error: 'Not found' }, 404);

  return new Response(obj.body, {
    headers: {
      // Makes Firefox offer to install it instead of downloading it
      'Content-Type': 'application/x-xpinstall',
      // A released version's file never changes (changing it would break the signature)
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

/** Reports one user can send per day; past it they're dropped (a broken page reloading in a loop) */
const MAX_ISSUES_PER_DAY = 200;
/** The same chapter and reason again within this long is the same problem */
const DUPLICATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * The extension reports a chapter that didn't save (or tracking that couldn't start). Stored for
 * the admin page's Tracking issues card and logged as a warning, so Workers Logs always keeps it.
 */
extensionRouter.post('/report', requireAuth, zValidator('json', trackingIssueReportSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const report = c.req.valid('json');
  const now = Date.now();

  c.var.log.set({
    issueReason: report.reason,
    issueSite: report.site,
    issueSourceId: report.sourceId ?? null,
    issueChapterId: report.chapterId ?? null,
  });

  const [{ today }] = await db
    .select({ today: count() })
    .from(trackingIssues)
    .where(and(eq(trackingIssues.userID, currentUser.id), gte(trackingIssues.receivedAt, now - 86_400_000)));
  if (today >= MAX_ISSUES_PER_DAY) {
    c.var.log.set({ issueDropped: 'daily cap' });
    return c.json({ stored: false, reason: 'daily cap' }, 202);
  }

  const chapterMatch =
    report.chapterId != null
      ? eq(trackingIssues.chapterId, report.chapterId)
      : isNull(trackingIssues.chapterId);
  const sourceMatch =
    report.sourceId != null ? eq(trackingIssues.sourceId, report.sourceId) : isNull(trackingIssues.sourceId);
  const [duplicate] = await db
    .select({ id: trackingIssues.id })
    .from(trackingIssues)
    .where(
      and(
        eq(trackingIssues.userID, currentUser.id),
        eq(trackingIssues.reason, report.reason),
        eq(trackingIssues.site, report.site),
        sourceMatch,
        chapterMatch,
        gte(trackingIssues.receivedAt, now - DUPLICATE_WINDOW_MS)
      )
    )
    .limit(1);
  if (duplicate) {
    c.var.log.set({ issueDropped: 'duplicate' });
    return c.json({ stored: false, reason: 'duplicate' }, 202);
  }

  await db.insert(trackingIssues).values({
    id: crypto.randomUUID(),
    userID: currentUser.id,
    reason: report.reason,
    site: report.site,
    sourceId: report.sourceId ?? null,
    chapterId: report.chapterId ?? null,
    chapterNumber: report.chapterNumber ?? null,
    url: report.url ?? null,
    details: report.details ? JSON.stringify(report.details) : null,
    extensionVersion: report.version ?? null,
    occurredAt: report.at,
    receivedAt: now,
  });

  c.var.log.warn('tracking issue', {
    reason: report.reason,
    site: report.site,
    sourceId: report.sourceId ?? null,
    chapterId: report.chapterId ?? null,
    chapterNumber: report.chapterNumber ?? null,
    url: report.url ?? null,
    details: report.details ?? null,
    extensionVersion: report.version ?? null,
  });
  return c.json({ stored: true }, 201);
});

export default extensionRouter;
