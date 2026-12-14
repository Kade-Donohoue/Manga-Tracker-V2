import { cleanList, createJobLogger, pickMetadata, titleList, trackerIds } from '../util';
import { createSiteWorker } from '../jobs';
import { isCoverCheckDue } from '../hashing';
import { siteSettings } from '../settings';
import sharp from 'sharp';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../redis';
import { createLogger } from '../logger';

const log = createLogger('atsumaru');

const Atsumaru = 'Atsumaru-site';
const SITE_KEY = 'atsumaru';
const ENABLED = siteSettings(SITE_KEY).enabled;

const ORIGIN = 'https://atsu.moe';

export const atsumaruQueue = new Queue(Atsumaru, {
  connection,
});

/** Reader URLs: /read/{mangaId}/{chapterId}, optionally with a #rs=... reader-state hash */
const READ_PATH = /^\/read\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/?$/;

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!/(^|\.)atsu\.moe$/i.test(u.hostname)) {
    return { ok: false, stage: 1, reason: 'Hostname does not match atsu.moe' };
  }

  if (!READ_PATH.test(u.pathname)) {
    return {
      ok: false,
      stage: 2,
      reason: 'Path must match /read/{manga-id}/{chapter-id}',
    };
  }

  return { ok: true, stage: 3 };
}

export const atsumaruSite: SiteQueue = {
  name: Atsumaru,
  enabled: ENABLED,
  check,
  queue: atsumaruQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = createSiteWorker(Atsumaru, SITE_KEY, async (job) => {
    const { url } = job.data;
    log.debug(`Processing ${url}`);

    return await getManga(
      job.data.url,
      job.data.getIcon,
      job.data.update,
      job.data.coverIndexes,
      job.data.maxSavedAt,
      job
    );
  });
}

/**
 * Atsumaru's API refuses Node's default User-Agent ("node") with 403, so every request names Kumo
 * instead (plain curl works for the same reason).
 */
const HEADERS = { 'user-agent': 'Kumo (Tomari manga tracker)' };

type AtsuSession = {
  getJson<T>(path: string): Promise<T>;
  /** An image from the site, e.g. "posters/x.jpg" (served from /static/, redirected to its CDN) */
  getImage(path: string): Promise<Buffer>;
};

const site: AtsuSession = {
  async getJson<T>(path: string): Promise<T> {
    const res = await fetch(`${ORIGIN}${path}`, { headers: { ...HEADERS, accept: 'application/json' } });
    const name = path.split('?')[0];
    if (!res.ok) throw new Error(`Manga: Atsumaru answered ${res.status} for ${name}`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new Error(`Manga: Atsumaru sent an unreadable answer for ${name}`);
    }
  },

  async getImage(path: string): Promise<Buffer> {
    const res = await fetch(`${ORIGIN}/static/${path.replace(/^\/?(static\/)?/, '')}`, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
};

/**
 * Gets a manga's chapter list and metadata from Atsumaru's public API (no browser needed).
 *
 * Atsumaru hosts several scanlation groups' uploads of the same series side by side (Solo
 * Leveling has 7, each a full 0-200 run). Chapter numbers line up across groups, so the list
 * sent back has one entry per chapter number: an official upload if there is one, otherwise the
 * upload from the best-ranked group (site score, then chapter count). The choice doesn't depend
 * on which chapter the user submitted, so auto updates keep the same slugs run to run.
 *
 * @param url Reader URL: https://atsu.moe/read/{mangaId}/{chapterId}
 * @param icon Whether to fetch the covers (every one in the site's gallery, the main one last so it
 *   gets the highest index) and the description, authors and titles with them
 */
export async function getManga(
  url: string,
  icon: boolean = true,
  ignoreIndex = false,
  coverIndexes: number[],
  maxSavedAt: string,
  job: Job
): Promise<fetchData> {
  const jobLog = createJobLogger(job);

  try {
    const match = new URL(url).pathname.match(READ_PATH);
    if (!match) throw new Error('Manga: Unable to get the manga and chapter IDs, please ensure this URL is valid!');
    const [, mangaId, chapterId] = match;

    jobLog(`Pulling Data for ${mangaId} / ${chapterId}`);

    const [pageData, chapterData] = await Promise.all([
      site.getJson<MangaPageResponse>(`/api/manga/page?id=${encodeURIComponent(mangaId)}`),
      site.getJson<AllChaptersResponse>(`/api/manga/allChapters?mangaId=${encodeURIComponent(mangaId)}`),
    ]);

    const manga = pageData.mangaPage;
    if (!manga) throw new Error('Manga: Atsumaru has no manga with this ID!');

    const title = manga.englishTitle || manga.title;
    if (!title) throw new Error('Manga: Unable to get title!');

    jobLog(`Fetched "${title}": ${chapterData.chapters?.length ?? 0} uploads from ${manga.scanlators?.length ?? 0} groups`);
    await job.updateProgress(30);

    const chapters = pickChapters(chapterData.chapters ?? [], manga.scanlators ?? []);
    if (chapters.length == 0) throw new Error('Manga: Issue fetching Chapters, no data was found!');

    const slugList = chapters.map((c) => c.id);
    const chapterTextList = chapters.map((c) => String(c.number));

    // The submitted chapter may be another group's upload; fall back to its chapter number
    let currIndex = slugList.indexOf(chapterId);
    if (currIndex == -1) {
      const submitted = chapterData.chapters?.find((c) => c.id === chapterId);
      if (submitted) currIndex = chapters.findIndex((c) => c.number === submitted.number);
    }

    if (currIndex == -1 && !ignoreIndex) {
      throw new Error('Manga: unable to find current chapter. Please retry or contact Admin!');
    }

    await job.updateProgress(50);

    // maxSavedAt is when the cover was last checked; re-check it every COVER_CHECK_DAYS
    const coverCheckDue = isCoverCheckDue(maxSavedAt);

    // Filled in only when the cover is fetched; otherwise the stored values are kept
    let authors: string[] = [];
    let titles: string[] = [];
    let description = '';

    const images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    if (icon || coverCheckDue) {
      jobLog('Fetching Covers');

      authors = cleanList((manga.authors ?? []).map((a) => a.name));
      titles = titleList(title, [manga.title, ...(manga.otherNames ?? [])]);
      description = manga.synopsis ?? '';

      const posters = await listCovers(site, mangaId, manga.poster, jobLog);
      if (posters.length == 0) throw new Error('Manga: Unable to get cover!');

      // Index = position, and the site's main cover comes last: the website shows the highest
      // index by default, and auto updates append new covers in this order
      const fetched = await mapLimit(posters, COVER_CONCURRENCY, async (files) => {
        let lastError: unknown;
        for (const file of files) {
          try {
            return await sharp(await site.getImage(file)).resize(480, 720).toBuffer();
          } catch (err) {
            lastError = err;
          }
        }
        jobLog(`Skipping cover ${files[0]}: ${lastError}`);
        return null;
      });
      for (const image of fetched) if (image) images.push({ image, index: images.length });
      if (images.length == 0) throw new Error('Manga: unable to fetch cover');
      jobLog(`Fetched ${images.length}/${posters.length} covers`);
    }

    jobLog('done');
    await job.updateProgress(100);

    return {
      mangaName: title,
      urlBase: `${ORIGIN}/read/${mangaId}/`,
      slugList: slugList.join(','),
      chapterTextList: chapterTextList.join(','),
      currentIndex: currIndex,
      images,
      specialFetchData: mangaId,
      sourceId: mangaId,
      authors,
      titles,
      description: pickMetadata(description, job.data.description),
      source: 'atsumaru',
      externalIds: trackerIds({
        mal: manga.malId,
        al: manga.anilistId,
        mu: manga.mangaUpdatesId,
        mb: manga.mangaBakaId,
        kt: manga.kitsuId,
      }),
    };
  } catch (err) {
    jobLog(`Error: ${err}`);
    log.warn(`Could not fetch ${url}: ${err instanceof Error ? err.message : String(err)}`);
    log.debug('Error details:', err);

    if (err instanceof Error) {
      if (err.message.startsWith('Manga:')) throw new Error(err.message);
    }
    throw new Error('Unable to fetch Data! maybe invalid Url?');
  }
}

/** Cover downloads at a time */
const COVER_CONCURRENCY = 4;

type PosterFiles = { image: string; largeImage?: string; mediumImage?: string };

/**
 * A cover's files to try in turn. The large copy first: every cover has one and it's bigger than
 * the 480x720 kept, while many covers' originals are missing (404).
 */
const coverFiles = (c: PosterFiles) =>
  [...new Set([c.largeImage, c.image, c.mediumImage].filter((f): f is string => !!f))];

/**
 * Every cover the site has for the manga (volume covers, in its order) as lists of files to try,
 * with the main one moved last. Falls back to the main cover alone when the gallery can't be read.
 */
async function listCovers(
  site: AtsuSession,
  mangaId: string,
  mainPoster: PosterFiles | null,
  jobLog: (msg: string) => unknown
): Promise<string[][]> {
  let covers: GalleryResponse['covers'] = [];
  try {
    covers = (await site.getJson<GalleryResponse>(`/api/manga/gallery?mangaId=${encodeURIComponent(mangaId)}`)).covers ?? [];
  } catch (err) {
    jobLog(`Cover gallery unavailable, using the main cover only: ${err}`);
  }

  const main = covers.find((c) => c.isPrimary) ?? (mainPoster?.image ? mainPoster : null);
  const others = covers.filter((c) => c.image && c.image !== main?.image);
  return [...others, ...(main ? [main] : [])].map(coverFiles);
}

/** Runs fn over items, at most `limit` at once, keeping their order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** One upload per chapter number, ascending: official first, then the best-ranked group. */
function pickChapters(uploads: AtsuChapter[], groups: AtsuScanlator[]): AtsuChapter[] {
  // Higher site score first, then more chapters; groups the page doesn't list rank last
  const ranked = [...groups].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.chapterCount ?? 0) - (a.chapterCount ?? 0)
  );
  const rank = new Map(ranked.map((g, i) => [g.id, i]));
  const rankOf = (c: AtsuChapter) => rank.get(c.scanlationMangaId) ?? ranked.length;

  const best = new Map<number, AtsuChapter>();
  for (const upload of uploads) {
    if (typeof upload.number !== 'number' || !Number.isFinite(upload.number) || !upload.id) continue;
    const current = best.get(upload.number);
    if (
      !current ||
      (!!upload.official && !current.official) ||
      (!!upload.official === !!current.official && rankOf(upload) < rankOf(current))
    ) {
      best.set(upload.number, upload);
    }
  }

  return [...best.values()].sort((a, b) => a.number - b.number);
}

type AtsuChapter = {
  id: string;
  /** The scanlation group's entry for this manga (matches mangaPage.scanlators[].id) */
  scanlationMangaId: string;
  title: string;
  number: number;
  createdAt: number;
  /** Position within the group's own list; differs between groups, unlike `number` */
  index: number;
  pageCount: number;
  /** Only present (true) on official uploads */
  official?: boolean;
};

type AllChaptersResponse = { chapters: AtsuChapter[] };

/** /api/manga/gallery: every cover (posterCount of them), volume order, one isPrimary */
type GalleryResponse = {
  id: string;
  title: string;
  covers: {
    id: string;
    /** "posters/{id}.jpg", served from /static/; missing on the server for some covers */
    image: string;
    /** Resized copies ("posters/{id}-large.webp"), present when the original isn't */
    smallImage?: string;
    mediumImage?: string;
    largeImage?: string;
    kind: string;
    volume: string | null;
    volumeNumber: number | null;
    language: string | null;
    isPrimary: boolean;
    note?: string;
  }[];
};

type AtsuScanlator = {
  id: string;
  name: string;
  score: number;
  chapterCount: number;
  uploaded: boolean;
};

type MangaPageResponse = {
  /** null when there's no manga with this id */
  mangaPage: {
    id: string;
    title: string;
    englishTitle: string | null;
    otherNames: string[] | null;
    synopsis: string | null;
    type: string;
    medium: string;
    status: string;
    isAdult: boolean;
    authors: { id: string; name: string; slug: string; type: string }[] | null;
    poster: { image: string; smallImage?: string; mediumImage?: string; largeImage?: string } | null;
    scanlators: AtsuScanlator[] | null;
    anilistId: string | null;
    malId: string | null;
    mangaUpdatesId: string | null;
    mangaBakaId: string | null;
    kitsuId: string | null;
  } | null;
};
