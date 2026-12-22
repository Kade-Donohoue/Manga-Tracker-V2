import { and, desc, eq, exists, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Hono } from 'hono';
import { createDb } from '@/db';
import {
  coverImages,
  mangaData,
  mangaStats,
  recommendations,
  user,
  userCategories,
  userData,
  userRequests,
  userStats,
  readingTimes,
  mangaExternalIds,
} from '@/db/schema';
import type { Environment } from '@/env';
import type { AppBindings } from '@/lib/types';
import { getLog } from '@/lib/logger';
import { kumoFetch } from '@/lib/kumo';
import { parseList, remapReadIndex, statChapterCeiling } from '@/mangaMetadata';
import type { ChapterUpdate } from '@/schemas/zodSchemas';
import { chunkArray } from '@/utils';
import {
  findMangaByUrl,
  linkManga,
  linkSuggestions,
  manualLink,
  manualUnlink,
} from '@/lib/mangaLinks';
import { bumpSyncForReaders } from '@/lib/sync';
import { externalIdLinks } from '@/lib/externalIds';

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
  url?: string | null,
  /** Scrape without saving; see /refetchPreview and /refetchApply */
  preview = false
): Promise<RefetchStart> {
  const manga = await db
    .select({
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      chapterHash: mangaData.chapterHash,
      specialFetchData: mangaData.specialFetchData,
      // "index:hash" pairs: a refetched cover that's new is kept as a new index (see getAllManga)
      coverHashes: sql<
        string | null
      >`(SELECT GROUP_CONCAT(${coverImages.coverIndex} || ':' || COALESCE(${coverImages.hash}, ''))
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
        preview,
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
  if (preview && body.preview !== true) {
    // Kumo from before previews ignores the flag and saves as usual
    getLog().warn('Scraping server does not support refetch previews', { mangaId });
    return {
      ok: false,
      status: 502,
      message:
        'The scraping server is out of date and ignored the preview: this refetch is being saved ' +
        `normally (job ${body.jobId}). Update Kumo to use previews.`,
    };
  }
  getLog()
    .keep('refetchStarted')
    .set({ mangaId, refetchJobId: body.jobId, site: body.site, refetchPreview: preview });
  return { ok: true, jobId: body.jobId, site: body.site, url: target };
}

export type RefetchStatus = {
  state: 'completed' | 'failed' | 'processing' | 'unknown';
  result?: { savedImageCount?: number; failedImageCount?: number } & Partial<PreviewResult>;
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

// ---- Refetch previews ----------------------------------------------------------------------------

/** What Kumo returns for a refetch started with preview: the updateManga entry it would send. */
type PreviewResult = {
  preview: true;
  manga: {
    mangaId: string;
    mangaName: string;
    urlBase: string;
    source: string;
    sourceId: string;
    specialFetchData?: unknown;
    authors?: string[];
    author?: string;
    titles?: string[];
    description?: string;
    chapters?: ChapterUpdate;
    slugList?: string;
    chapterTextList?: string;
  } | null;
  /** Cover indexes a new cover would be saved at (empty: the site's cover is already stored) */
  newCovers: number[];
  unchangedCovers: number;
  expiresAt: number;
};

type Issue = { level: 'error' | 'warning' | 'info'; text: string };

const isPlaceholderText = (value: string | null | undefined) =>
  !value?.trim() ||
  ['unknown', 'unknown author', 'no description available'].includes(value.trim().toLowerCase());

/** Chapter texts match when they're the same number ("12" vs "12.0") or the same text. */
const sameChapter = (a: string | null | undefined, b: string | null | undefined) => {
  if (a == null || b == null) return false;
  const x = parseFloat(a);
  const y = parseFloat(b);
  if (Number.isFinite(x) && Number.isFinite(y)) return x === y;
  return a.trim() === b.trim();
};

/**
 * Where remapReadIndex puts a reader, and how it got there:
 * - slug: the same chapter link exists in the new list
 * - number: no same link, but a chapter with the same number
 * - closest: no chapter with their number; the last one numbered below it
 * - none: nothing at or below their number; back to the start
 * - clamped: their position was past the end, or their chapter has no number
 */
export type Placement = 'unchanged' | 'slug' | 'number' | 'closest' | 'none' | 'clamped';

function placeReader(
  index: number,
  old: { slugs: string[]; texts: string[] },
  next: { slugs: string[]; texts: string[] }
): { newIndex: number; method: Placement } {
  const newIndex = remapReadIndex(index, old, next);
  if (index < 0 || next.slugs.length === 0) return { newIndex, method: 'unchanged' };
  if (index >= old.slugs.length) return { newIndex, method: 'clamped' };
  if (next.slugs.includes(old.slugs[index])) return { newIndex, method: 'slug' };
  if (!Number.isFinite(parseFloat(old.texts[index] ?? ''))) return { newIndex, method: 'clamped' };
  if (newIndex < 0) return { newIndex, method: 'none' };
  return {
    newIndex,
    method: sameChapter(next.texts[newIndex], old.texts[index]) ? 'number' : 'closest',
  };
}

/**
 * Compare a previewed refetch with what's stored: the fields that would change, checks on the
 * scraped chapter list, and where every reader would end up. Mirrors what updateManga and
 * realignReadPositions would do, without writing anything.
 */
async function buildRefetchPreview(db: Db, scraped: NonNullable<PreviewResult['manga']>) {
  const current = await db
    .select()
    .from(mangaData)
    .where(eq(mangaData.mangaId, scraped.mangaId))
    .get();
  if (!current) return null;

  const issues: Issue[] = [];
  const old = { slugs: splitList(current.slugList), texts: splitList(current.chapterTextList) };
  if (old.slugs.length === 1 && old.slugs[0] === '') old.slugs = [];
  if (old.texts.length === 1 && old.texts[0] === '') old.texts = [];

  // The chapter list as it would be stored afterwards
  const chapters: ChapterUpdate =
    scraped.chapters ??
    (scraped.slugList != null && scraped.chapterTextList != null
      ? {
          mode: 'full',
          hash: null,
          slugList: scraped.slugList,
          chapterTextList: scraped.chapterTextList,
        }
      : { mode: 'unchanged' });
  let next = old;
  let listReplaced = false;
  if (chapters.mode === 'full') {
    next = { slugs: splitList(chapters.slugList), texts: splitList(chapters.chapterTextList) };
    if (next.slugs.length === 1 && next.slugs[0] === '') next.slugs = [];
    if (next.texts.length === 1 && next.texts[0] === '') next.texts = [];
    listReplaced = chapters.slugList !== current.slugList;
  } else if (chapters.mode === 'append') {
    if (chapters.baseHash !== current.chapterHash) {
      issues.push({
        level: 'warning',
        text: 'The stored chapter list changed since this was scraped, so its new chapters would not be added. Preview again.',
      });
    } else {
      next = {
        slugs: [...old.slugs, ...splitList(chapters.slugs)],
        texts: [...old.texts, ...splitList(chapters.texts)],
      };
    }
  }

  // ---- Checks on the scraped list
  if (next.slugs.length === 0) {
    issues.push({ level: 'error', text: 'The scraped chapter list is empty.' });
  }
  if (next.slugs.length !== next.texts.length) {
    issues.push({
      level: 'error',
      text: `The scraped list has ${next.slugs.length} chapter links but ${next.texts.length} chapter numbers.`,
    });
  }
  if (next.slugs.length < old.slugs.length) {
    issues.push({
      level: 'warning',
      text: `The chapter list would shrink from ${old.slugs.length} to ${next.slugs.length} chapters.`,
    });
  }
  const dupes = next.slugs.length - new Set(next.slugs).size;
  if (dupes > 0) {
    issues.push({ level: 'warning', text: `${dupes} chapter links appear more than once.` });
  }
  const nonNumeric = next.texts.filter((t) => !Number.isFinite(parseFloat(t)));
  if (nonNumeric.length > 0) {
    issues.push({
      level: 'warning',
      text: `${nonNumeric.length} chapters have no number (e.g. ${nonNumeric
        .slice(0, 3)
        .map((t) => `"${t}"`)
        .join(', ')}).`,
    });
  }
  let descents = 0;
  for (let i = 1; i < next.texts.length; i++) {
    if (parseFloat(next.texts[i]) < parseFloat(next.texts[i - 1])) descents++;
  }
  if (descents > 0) {
    issues.push({
      level: 'warning',
      text: `Chapter numbers go down ${descents} time${descents === 1 ? '' : 's'} in the list (out of order?).`,
    });
  }
  const oldSlugSet = new Set(old.slugs);
  const keptSlugs = next.slugs.filter((slug) => oldSlugSet.has(slug)).length;
  if (listReplaced && old.slugs.length > 0 && keptSlugs === 0) {
    issues.push({
      level: 'info',
      text: 'No chapter links match the stored ones, so readers are placed by chapter number.',
    });
  }

  // ---- Static values
  if (scraped.sourceId && scraped.sourceId !== current.sourceId) {
    const owner = await db
      .select({ mangaId: mangaData.mangaId, mangaName: mangaData.mangaName })
      .from(mangaData)
      .where(eq(mangaData.sourceId, scraped.sourceId))
      .get();
    if (owner && owner.mangaId !== current.mangaId) {
      issues.push({
        level: 'warning',
        text: `Source ID "${scraped.sourceId}" already belongs to "${owner.mangaName}" (${owner.mangaId}), so the old one would be kept. This is probably a duplicate to merge.`,
      });
    }
  }
  // A wrong URL usually means a different series: none of its titles match any we have
  const normTitle = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const knownTitles = new Set(
    [current.mangaName, ...parseList(current.titles)].map(normTitle).filter(Boolean)
  );
  const scrapedTitles = [scraped.mangaName, ...(scraped.titles ?? [])]
    .map(normTitle)
    .filter(Boolean);
  if (scrapedTitles.length > 0 && !scrapedTitles.some((t) => knownTitles.has(t))) {
    issues.push({
      level: 'error',
      text: `None of the scraped titles match this manga's titles; the URL may be for a different series (the site calls it "${scraped.mangaName}").`,
    });
  }
  if (scraped.mangaName && scraped.mangaName !== current.mangaName) {
    issues.push({
      level: 'info',
      text: `The name would change from "${current.mangaName}" to "${scraped.mangaName}".`,
    });
  }

  // ---- Readers: where realignReadPositions would put them
  const readers = await db
    .select({
      userID: userData.userID,
      userName: user.name,
      currentIndex: userData.currentIndex,
      currentChap: userData.currentChap,
      category: userCategories.label,
      interactTime: userData.interactTime,
    })
    .from(userData)
    .leftJoin(user, eq(user.id, userData.userID))
    .leftJoin(
      userCategories,
      and(eq(userCategories.userID, userData.userID), eq(userCategories.value, userData.userCat))
    )
    .where(eq(userData.mangaId, current.mangaId))
    .all();

  const readerRows = readers.map((r) => {
    const { newIndex, method } = listReplaced
      ? placeReader(r.currentIndex, old, next)
      : { newIndex: r.currentIndex, method: 'unchanged' as const };
    // realignReadPositions only rewrites currentChap when the index moves
    const newChap = newIndex !== r.currentIndex ? (next.texts[newIndex] ?? '0') : r.currentChap;
    const textAtNewIndex = newIndex >= 0 ? (next.texts[newIndex] ?? null) : null;
    return {
      ...r,
      oldTextAtIndex: r.currentIndex >= 0 ? (old.texts[r.currentIndex] ?? null) : null,
      newIndex,
      textAtNewIndex,
      newChap,
      method,
      /** Their stored chapter text agrees with the chapter they'd be on */
      matches: r.currentIndex < 0 || sameChapter(textAtNewIndex, r.currentChap),
      /** Already off before the refetch: stored text didn't match the old list at their index */
      wasInconsistent:
        r.currentIndex >= 0 && !sameChapter(old.texts[r.currentIndex], r.currentChap),
    };
  });

  const moved = readerRows.filter((r) => r.matches === false);
  if (moved.length > 0) {
    issues.push({
      level: 'warning',
      text: `${moved.length} of ${readerRows.length} readers would land on a chapter that doesn't match their current chapter.`,
    });
  }
  const lost = readerRows.filter((r) => r.method === 'none');
  if (lost.length > 0) {
    issues.push({
      level: 'warning',
      text: `${lost.length} readers have no chapter at or below theirs in the new list and would go back to the start.`,
    });
  }

  const authors = scraped.authors ?? (scraped.author ? [scraped.author] : []);
  const field = <T>(before: T, after: T, kept = false) => ({ before, after, kept });

  return {
    issues,
    chapterMode: chapters.mode,
    fields: {
      mangaName: field(current.mangaName, scraped.mangaName || current.mangaName),
      urlBase: field(current.urlBase, scraped.urlBase),
      source: field(current.source, scraped.source),
      sourceId: field(current.sourceId, scraped.sourceId),
      chapterCount: field(old.slugs.length, next.slugs.length),
      firstChapter: field(old.texts[0] ?? null, next.texts[0] ?? null),
      latestChapter: field(old.texts.at(-1) ?? null, next.texts.at(-1) ?? null),
      statCeiling: field(current.latestChapterText, statChapterCeiling(next.texts)),
      authors: field(
        parseList(current.authors),
        authors.length ? authors : parseList(current.authors),
        !authors.length
      ),
      titles: field(
        parseList(current.titles),
        scraped.titles?.length ? scraped.titles : parseList(current.titles),
        !scraped.titles?.length
      ),
      description: field(
        current.description,
        isPlaceholderText(scraped.description) ? current.description : scraped.description!,
        isPlaceholderText(scraped.description)
      ),
    },
    chapters: {
      old: old.slugs.map((slug, i) => ({ slug, text: old.texts[i] ?? '' })),
      next: next.slugs.map((slug, i) => ({
        slug,
        text: next.texts[i] ?? '',
        isNew: !oldSlugSet.has(slug),
      })),
      keptSlugs,
    },
    readers: readerRows,
  };
}

// ---- Read-position helpers -----------------------------------------------------------------------

const splitList = (list: string) => list.split(',').map((s) => s.trim());

export function registerAdminTools(router: Hono<AppBindings>) {
  // ---- Refetch previews --------------------------------------------------------------------------

  /**
   * A refetch started with preview: while scraping, its state; once scraped, the comparison with
   * what's stored (see buildRefetchPreview). Nothing has been saved at this point.
   */
  router.get('/refetchPreview/:jobId', async (c) => {
    let status: RefetchStatus;
    try {
      status = await getRefetchStatus(c.env, c.req.param('jobId'));
    } catch (err) {
      return c.json(
        { message: (err as Error).message || 'The scraping server is unreachable' },
        502
      );
    }
    if (status.state !== 'completed') return c.json(status);
    const result = status.result;
    if (!result?.preview) {
      return c.json({ message: 'This job was not started as a preview' }, 400);
    }
    if (!result.manga) {
      return c.json({ state: 'failed', error: 'The scrape returned nothing to save' });
    }
    const comparison = await buildRefetchPreview(createDb(c.env), result.manga);
    if (!comparison) return c.json({ state: 'failed', error: 'Manga not found' });
    return c.json({
      state: 'completed',
      expiresAt: result.expiresAt,
      newCovers: result.newCovers ?? [],
      unchangedCovers: result.unchangedCovers ?? 0,
      ...comparison,
    });
  });

  /** Save a previewed refetch exactly as it was scraped (Kumo holds it for an hour). */
  router.post('/refetchApply/:jobId', async (c) => {
    const jobId = c.req.param('jobId');
    c.var.log.keep('refetchApplied').set({ refetchJobId: jobId });
    let resp: Response;
    try {
      resp = await kumoFetch(c.env, '/refetchApply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId }),
      });
    } catch (err) {
      getLog().error('Scraping server unreachable (refetchApply)', err, { refetchJobId: jobId });
      return c.json({ message: 'The scraping server is unreachable' }, 502);
    }
    const body: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return c.json(
        { message: body?.message || `Scraping server error ${resp.status}` },
        resp.status === 404 ? 404 : 502
      );
    }
    return c.json(body);
  });

  // ---- Everything stored for one manga -----------------------------------------------------------

  router.get('/mangaDetails/:mangaId', async (c) => {
    const db = createDb(c.env);
    const mangaId = c.req.param('mangaId');
    const row = await db.select().from(mangaData).where(eq(mangaData.mangaId, mangaId)).get();
    if (!row) return c.json({ message: 'Manga not found' }, 404);

    const [readers, covers, requests, stats, recs, externalIds, linked] = await Promise.all([
      db
        .select({
          userID: userData.userID,
          userName: user.name,
          userTitle: userData.userTitle,
          currentIndex: userData.currentIndex,
          currentChap: userData.currentChap,
          category: userCategories.label,
          userCat: userData.userCat,
          interactTime: userData.interactTime,
          addedAt: userData.addedAt,
          userCoverIndex: userData.userCoverIndex,
        })
        .from(userData)
        .leftJoin(user, eq(user.id, userData.userID))
        .leftJoin(
          userCategories,
          and(
            eq(userCategories.userID, userData.userID),
            eq(userCategories.value, userData.userCat)
          )
        )
        .where(eq(userData.mangaId, mangaId))
        .orderBy(desc(userData.interactTime))
        .all(),
      db
        .select()
        .from(coverImages)
        .where(eq(coverImages.mangaId, mangaId))
        .orderBy(coverImages.coverIndex)
        .all(),
      db
        .select({
          requestID: userRequests.requestID,
          userName: user.name,
          type: userRequests.type,
          status: userRequests.status,
          chapterUrl: userRequests.chapterUrl,
          notes: userRequests.notes,
          submittedTime: userRequests.submittedTime,
          resultMessage: userRequests.resultMessage,
        })
        .from(userRequests)
        .leftJoin(user, eq(user.id, userRequests.userID))
        .where(eq(userRequests.mangaId, mangaId))
        .orderBy(desc(userRequests.submittedTime))
        .limit(50)
        .all(),
      db
        .select({ timestamp: mangaStats.timestamp, value: mangaStats.value, type: mangaStats.type })
        .from(mangaStats)
        .where(eq(mangaStats.mangaId, mangaId))
        .orderBy(desc(mangaStats.timestamp))
        .limit(25)
        .all(),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(recommendations)
        .where(eq(recommendations.mangaId, mangaId))
        .get(),
      db.select().from(mangaExternalIds).where(eq(mangaExternalIds.mangaId, mangaId)).all(),
      row.mangaGroupId
        ? db
            .select({
              mangaId: mangaData.mangaId,
              mangaName: mangaData.mangaName,
              source: mangaData.source,
              urlBase: mangaData.urlBase,
              linkLocked: mangaData.linkLocked,
            })
            .from(mangaData)
            .where(eq(mangaData.mangaGroupId, row.mangaGroupId))
            .all()
        : Promise.resolve([]),
    ]);

    const { slugList, chapterTextList, authors, titles, author: _deprecated, ...fields } = row;
    const slugs = slugList ? splitList(slugList) : [];
    const texts = chapterTextList ? splitList(chapterTextList) : [];
    return c.json({
      manga: { ...fields, authors: parseList(authors), titles: parseList(titles) },
      chapters: slugs.map((slug, i) => ({ slug, text: texts[i] ?? '' })),
      chapterTextCount: texts.length,
      readers: readers.map((r) => ({
        ...r,
        textAtIndex: r.currentIndex >= 0 ? (texts[r.currentIndex] ?? null) : null,
        consistent: r.currentIndex < 0 || sameChapter(texts[r.currentIndex], r.currentChap),
      })),
      covers,
      requests,
      stats,
      recommendationCount: recs?.count ?? 0,
      externalIds: externalIdLinks(externalIds),
      linked: linked.filter((m) => m.mangaId !== mangaId),
    });
  });

  // ---- Cross-site links (see src/lib/mangaLinks.ts) ----------------------------------------------

  /**
   * Link a manga with another one by hand (by ID, or a chapter link of the other): their groups
   * become one and both are locked. 409 with the disagreeing tracker IDs unless `force`.
   */
  router.post('/mangaLinks/link', async (c) => {
    const db = createDb(c.env);
    const body: { mangaId?: string; withMangaId?: string; withUrl?: string; force?: boolean } =
      await c.req.json().catch(() => ({}));
    const { mangaId, force } = body;
    let withMangaId = body.withMangaId;
    if (!withMangaId && body.withUrl) {
      withMangaId = (await findMangaByUrl(db, body.withUrl))?.mangaId;
      if (!withMangaId) {
        return c.json({ message: "That link isn't a chapter of any manga in the database" }, 404);
      }
    }
    if (!mangaId || !withMangaId) {
      return c.json({ message: 'mangaId and a manga to link it with are required' }, 400);
    }
    c.var.log.keep('mangaLinked').set({ mangaId, withMangaId, force: !!force });
    const result = await manualLink(db, mangaId, withMangaId, { force });
    if (!result.ok) return c.json(result, result.status);
    await bumpSyncForReaders(db, result.changed, 'manga', c.var.log);
    return c.json({
      message: result.changed.length ? 'Linked' : 'Already linked (now locked)',
      mangaGroupId: result.group,
    });
  });

  /** Take a manga out of its group and lock it there, so automatic linking won't relink it */
  router.post('/mangaLinks/unlink', async (c) => {
    const db = createDb(c.env);
    const body: { mangaId?: string } = await c.req.json().catch(() => ({}));
    if (!body.mangaId) return c.json({ message: 'mangaId is required' }, 400);
    c.var.log.keep('mangaUnlinked').set({ mangaId: body.mangaId });
    const changed = await manualUnlink(db, body.mangaId);
    if (!changed) return c.json({ message: 'Manga not found' }, 404);
    await bumpSyncForReaders(db, changed, 'manga', c.var.log);
    return c.json({ message: 'Unlinked and locked' });
  });

  /** Entries that may be the same series but aren't linked (shared tracker ID or title) */
  router.get('/mangaLinks/suggestions/:mangaId', async (c) => {
    const db = createDb(c.env);
    return c.json({ suggestions: await linkSuggestions(db, c.req.param('mangaId')) });
  });

  /** Hand a manga back to automatic linking, and link it now */
  router.post('/mangaLinks/unlock', async (c) => {
    const db = createDb(c.env);
    const body: { mangaId?: string } = await c.req.json().catch(() => ({}));
    if (!body.mangaId) return c.json({ message: 'mangaId is required' }, 400);
    const updated = await db
      .update(mangaData)
      .set({ linkLocked: false })
      .where(eq(mangaData.mangaId, body.mangaId))
      .returning({ mangaId: mangaData.mangaId });
    if (!updated.length) return c.json({ message: 'Manga not found' }, 404);
    const { changed } = await linkManga(db, [body.mangaId]);
    await bumpSyncForReaders(db, changed, 'manga', c.var.log);
    return c.json({ message: `Unlocked; ${changed.length} manga linked` });
  });

  /** Run automatic linking for one manga (a locked one is left alone) */
  router.post('/mangaLinks/relink', async (c) => {
    const db = createDb(c.env);
    const body: { mangaId?: string } = await c.req.json().catch(() => ({}));
    if (!body.mangaId) return c.json({ message: 'mangaId is required' }, 400);
    const row = await db
      .select({ locked: mangaData.linkLocked })
      .from(mangaData)
      .where(eq(mangaData.mangaId, body.mangaId))
      .get();
    if (!row) return c.json({ message: 'Manga not found' }, 404);
    if (row.locked) {
      return c.json(
        { message: 'Locked (set by hand): unlock it to hand it back to automatic linking' },
        409
      );
    }
    const { changed } = await linkManga(db, [body.mangaId]);
    await bumpSyncForReaders(db, changed, 'manga', c.var.log);
    return c.json({
      message: changed.length ? `Linked ${changed.length} manga` : 'Nothing new to link',
    });
  });

  /** Run automatic linking over every manga (after a backfill of tracker IDs, or a rule change) */
  router.post('/mangaLinks/relinkAll', async (c) => {
    const db = createDb(c.env);
    const { changed } = await linkManga(db, 'all');
    c.var.log.keep('relinkAll').set({ changed: changed.length });
    return c.json({ message: `${changed.length} manga linked`, changed: changed.length });
  });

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

    // Link requests name the other entry by a chapter link; find it so the admin sees both
    const withOther = await Promise.all(
      rows.map(async (row) => {
        if ((row.type !== 'linkSites' && row.type !== 'unlinkSites') || !row.chapterUrl) {
          return row;
        }
        const other = await findMangaByUrl(db, row.chapterUrl);
        if (!other) return { ...row, other: null };
        const self = await db
          .select({ group: mangaData.mangaGroupId })
          .from(mangaData)
          .where(eq(mangaData.mangaId, row.mangaId))
          .get();
        const { group, ...rest } = other;
        return { ...row, other: { ...rest, linked: !!group && group === self?.group } };
      })
    );

    return c.json({ requests: withOther });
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
      case 'unlinkSites': {
        const other = request.chapterUrl ? await findMangaByUrl(db, request.chapterUrl) : null;
        const otherName = other ? `"${other.mangaName}" on ${other.source}` : null;

        if (request.type === 'unlinkSites') {
          const self = await db
            .select({ group: mangaData.mangaGroupId })
            .from(mangaData)
            .where(eq(mangaData.mangaId, request.mangaId))
            .get();
          if (!self) return c.json({ message: 'Manga not found' }, 404);
          if (other && (!self.group || self.group !== other.group)) {
            return finish(`Already not linked with ${otherName}`);
          }
          const changed = await manualUnlink(db, request.mangaId);
          await bumpSyncForReaders(db, changed ?? [], 'manga', c.var.log);
          return finish(
            otherName ? `Unlinked from ${otherName} and locked` : 'Unlinked and locked'
          );
        }

        if (!other) {
          return c.json(
            {
              message: request.chapterUrl
                ? "The other site's entry isn't in the database yet. Add it from that link (any account), then approve again, or link it from the manga's Links tab."
                : "The request has no link to the other site. Link it from the manga's Links tab.",
            },
            409
          );
        }
        const body: { force?: boolean } = await c.req.json().catch(() => ({}));
        const result = await manualLink(db, request.mangaId, other.mangaId, { force: body.force });
        if (!result.ok) return c.json(result, result.status);
        await bumpSyncForReaders(db, result.changed, 'manga', c.var.log);
        return finish(
          result.changed.length ? `Linked with ${otherName}` : `Already linked with ${otherName}`
        );
      }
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
        out.push({
          mangaId: m.mangaId,
          mangaName: m.mangaName,
          stored: m.latestChapterText,
          ceiling,
        });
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
   * Manga sharing a title (main or alternative, ignoring case and spacing), split two ways:
   *  - duplicateGroups: entries on the same site, to merge (e.g. the site re-id'd the manga)
   *  - unlinkedGroups: the same title on different sites but not linked as one series (see
   *    src/lib/mangaLinks.ts). Already-linked entries count as one; an entry an admin unlinked
   *    (locked, no group) was kept apart on purpose and is left out.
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
        mangaGroupId: mangaData.mangaGroupId,
        linkLocked: mangaData.linkLocked,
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
    const strip = (g: typeof rows) =>
      g.map(({ titles: _titles, mangaGroupId, ...rest }) => ({
        ...rest,
        // Entries with the same value are linked to each other
        linkGroup: mangaGroupId ?? rest.mangaId,
      }));

    const duplicateGroups: ReturnType<typeof strip>[] = [];
    const unlinkedGroups: ReturnType<typeof strip>[] = [];
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const bySource = new Map<string, typeof rows>();
      for (const r of g) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r]);
      for (const same of bySource.values()) if (same.length > 1) duplicateGroups.push(strip(same));

      const open = g.filter((r) => r.mangaGroupId || !r.linkLocked);
      const clusters = new Set(open.map((r) => r.mangaGroupId ?? r.mangaId));
      const sources = new Set(open.map((r) => r.source));
      if (clusters.size > 1 && sources.size > 1) unlinkedGroups.push(strip(open));
    }
    return { duplicateGroups, unlinkedGroups };
  }

  router.get('/dataHealth', async (c) => {
    const db = createDb(c.env);
    const [statCeilings, positionsPastEnd, { duplicateGroups, unlinkedGroups }] = await Promise.all(
      [findStatCeilingMismatches(db), findPositionsPastEnd(db), findDuplicateGroups(db)]
    );
    return c.json({
      statCeilings,
      positionsPastEnd: positionsPastEnd.map(({ chapterTextList, ...rest }) => rest),
      duplicateGroups,
      unlinkedGroups,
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
   * What merging `removeId` into `keepId` would do, without doing it: both manga side by side, both
   * chapter lists, and where each of the removed manga's readers would land (as in mergeManga).
   */
  router.get('/mergePreview', async (c) => {
    const db = createDb(c.env);
    const keepId = c.req.query('keepId');
    const removeId = c.req.query('removeId');
    if (!keepId || !removeId) return c.json({ message: 'keepId and removeId are required' }, 400);

    const rows = await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        sourceId: mangaData.sourceId,
        updateTime: mangaData.updateTime,
        authors: mangaData.authors,
        titles: mangaData.titles,
        description: mangaData.description,
        slugList: mangaData.slugList,
        chapterTextList: mangaData.chapterTextList,
        latestChapterText: mangaData.latestChapterText,
        coverCount: sql<number>`(SELECT COUNT(*) FROM ${coverImages} WHERE ${coverImages.mangaId} = ${mangaData.mangaId})`,
        readerCount: sql<number>`(SELECT COUNT(*) FROM ${userData} WHERE ${userData.mangaId} = ${mangaData.mangaId})`,
      })
      .from(mangaData)
      .where(inArray(mangaData.mangaId, [keepId, removeId]))
      .all();
    const keepRow = rows.find((m) => m.mangaId === keepId);
    const removeRow = rows.find((m) => m.mangaId === removeId);
    if (!keepRow || !removeRow) return c.json({ message: 'Manga not found' }, 404);

    const lists = (m: typeof keepRow) => ({
      slugs: m.slugList ? splitList(m.slugList) : [],
      texts: m.chapterTextList ? splitList(m.chapterTextList) : [],
    });
    const keepLists = lists(keepRow);
    const removeLists = lists(removeRow);
    const describe = (m: typeof keepRow, l: ReturnType<typeof lists>) => {
      const { slugList, chapterTextList, authors, titles, ...rest } = m;
      return {
        ...rest,
        authors: parseList(authors),
        titles: parseList(titles),
        chapterCount: l.slugs.length,
        firstChapter: l.texts[0] ?? null,
        latestChapter: l.texts.at(-1) ?? null,
        chapters: l.slugs.map((slug, i) => ({ slug, text: l.texts[i] ?? '' })),
      };
    };

    const readers = await db
      .select({
        userID: userData.userID,
        userName: user.name,
        mangaId: userData.mangaId,
        currentIndex: userData.currentIndex,
        currentChap: userData.currentChap,
      })
      .from(userData)
      .leftJoin(user, eq(user.id, userData.userID))
      .where(inArray(userData.mangaId, [keepId, removeId]))
      .all();
    const onKeep = new Map(readers.filter((r) => r.mangaId === keepId).map((r) => [r.userID, r]));

    const moving = readers
      .filter((r) => r.mangaId === removeId)
      .map((r) => {
        const { newIndex: mapped, method } = placeReader(r.currentIndex, removeLists, keepLists);
        const existing = onKeep.get(r.userID);
        const newIndex = existing ? Math.max(existing.currentIndex, mapped) : mapped;
        const textAtNewIndex = newIndex >= 0 ? (keepLists.texts[newIndex] ?? null) : null;
        // Tracking both: the further position wins, so check against the one that won
        const keepsKeptPosition = existing != null && existing.currentIndex >= mapped;
        const winner = keepsKeptPosition ? existing : r;
        return {
          userID: r.userID,
          userName: r.userName,
          currentIndex: r.currentIndex,
          currentChap: r.currentChap,
          /** Their position on the kept manga already, when they track both */
          keptIndex: existing?.currentIndex ?? null,
          keptChap: existing?.currentChap ?? null,
          newIndex,
          textAtNewIndex,
          /** How their position on the deleted copy maps onto the kept one */
          method,
          /** Where that is on the kept copy, before taking the further of two positions */
          mappedIndex: mapped,
          mappedChap: mapped >= 0 ? (keepLists.texts[mapped] ?? null) : null,
          /** Which position they end up with */
          outcome: !existing ? 'moved' : keepsKeptPosition ? 'keptPosition' : 'movedForward',
          matches: winner.currentIndex < 0 || sameChapter(textAtNewIndex, winner.currentChap),
        };
      });

    return c.json({
      keep: describe(keepRow, keepLists),
      remove: describe(removeRow, removeLists),
      readers: moving,
    });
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
    const keepRows = new Map(readers.filter((r) => r.mangaId === keepId).map((r) => [r.userID, r]));

    const keptRecs = alias(recommendations, 'keptRecs');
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
      // Tracker IDs the kept manga doesn't have yet, and its group if it has none
      db
        .insert(mangaExternalIds)
        .select(
          db
            .select({
              mangaId: sql<string>`${keepId}`.as('mangaId'),
              site: mangaExternalIds.site,
              externalId: mangaExternalIds.externalId,
            })
            .from(mangaExternalIds)
            .where(eq(mangaExternalIds.mangaId, removeId))
        )
        .onConflictDoNothing(),
      db
        .update(mangaData)
        .set({
          mangaGroupId: sql`(SELECT ${mangaData.mangaGroupId} FROM ${mangaData} WHERE ${mangaData.mangaId} = ${removeId})`,
        })
        .where(and(eq(mangaData.mangaId, keepId), isNull(mangaData.mangaGroupId))),
      db.delete(userData).where(eq(userData.mangaId, removeId)),
      // Covers picked from the removed manga by readers of a linked entry go with it
      db
        .update(userData)
        .set({ userCoverIndex: -1, userCoverMangaId: null })
        .where(eq(userData.userCoverMangaId, removeId)),
      db.update(userStats).set({ mangaId: keepId }).where(eq(userStats.mangaId, removeId)),
      // Chapter indexes point into the removed manga's list, but the times still count
      db.update(readingTimes).set({ mangaId: keepId }).where(eq(readingTimes.mangaId, removeId)),
      // A recommendation already made for the kept manga wins over the duplicate's
      db.delete(recommendations).where(
        and(
          eq(recommendations.mangaId, removeId),
          exists(
            db
              .select({ one: sql`1` })
              .from(keptRecs)
              .where(
                and(
                  eq(keptRecs.mangaId, keepId),
                  eq(keptRecs.recommenderId, recommendations.recommenderId),
                  eq(keptRecs.receiverId, recommendations.receiverId)
                )
              )
          )
        )
      ),
      db
        .update(recommendations)
        .set({ mangaId: keepId })
        .where(eq(recommendations.mangaId, removeId)),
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
