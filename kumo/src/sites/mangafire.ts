import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { settings, siteSettings } from '../settings';
import { createSiteWorker } from '../jobs';
import { createJobLogger, pickMetadata, titleList, trackerIds } from '../util';
import { isCoverCheckDue } from '../hashing';
import sharp from 'sharp';
import { getBrowser } from '../browser';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../redis';
import { createLogger } from '../logger';

const log = createLogger('mangafire');

const Mangafire = 'Mangafire-site';
const SITE_KEY = 'mangafire';
const ENABLED = siteSettings(SITE_KEY).enabled;

export const mangafireQueue = new Queue(Mangafire, {
  connection,
});

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!u.hostname.includes('mangafire.to')) {
    return { ok: false, stage: 1, reason: 'Hostname does not match mangafire.to' };
  }

  const match = u.pathname.match(
    /^\/(?:read\/[^/]+\/[^/]+\/chapter-\d+(?:\.\d+)?|title\/[^/]+\/\d+)$|\/title\/[^/]+\/chapter\/[^/]+/i
  );

  if (!match) {
    return {
      ok: false,
      stage: 2,
      reason:
        'Path must match /read/{slug}.{id}/{lang}/chapter-{chapterNum} or /title/{id}-{slug}/{chapterId} or /title/{id}-{slug}/chapter/{chapterId}',
    };
  }

  return { ok: true, stage: 3 };
}

export const mangafireSite: SiteQueue = {
  name: Mangafire,
  enabled: ENABLED,
  check,
  queue: mangafireQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = createSiteWorker(
    Mangafire,
    SITE_KEY,
    async (job) => {
      const { url } = job.data;
      log.debug(`Processing ${url}`);

      const newUrl = job.data.url.replace(
        /^https:\/\/mangafire\.to\/read\/([^.]+)\.([a-zA-Z0-9]+)\/[^/]+\/chapter-\d+(?:\.\d+)?$/,
        'https://mangafire.to/title/$2-$1/1'
      );

      return await getManga(
        newUrl,
        job.data.getIcon,
        job.data.update,
        job.data.coverIndexes,
        job.data.maxSavedAt,
        job.data.specialFetchData,
        job
      );
    }
  );
}


const BASE_URL = 'https://mangafire.to';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Fetches Data from mangaFire
 * @param url: Chapter URL of a manga from MangaFire.
 * @param icon: wether or not to get icon
 */
export async function getManga(
  url: string,
  icon: boolean = true,
  ignoreIndex = false,
  coverIndexes: number[],
  maxSavedAt: string,
  specialFetchData: string,
  job: Job
): Promise<fetchData> {
  const jobLog = createJobLogger(job);

  try {
    // The title's code (/title/kxozr-...), which the v2 API takes as its id
    const mangaId = url.match(/\/title\/([a-zA-Z0-9]+)-/)?.[1];
    if (!mangaId) throw new Error('Manga: Unable to get Manga ID!');

    const chapterData = await getChapterList(mangaId, jobLog);
    if (!chapterData) throw new Error('Manga: Unable to fetch Chapter List!');

    const titleData = await apiGet<MangaResponse>(`/api/v2/titles/${mangaId}`);

    await jobLog('Finished Fetching Chapter Data. Proccessing!');
    await job.updateProgress(40);

    const mangaName = titleData.data.title;

    // Kept only when the cover is fetched (or the manga is new); otherwise the stored values stay.
    let authors: string[] = [];
    let description = '';

    // maxSavedAt is when the cover was last checked; re-check it every COVER_CHECK_DAYS
    const coverCheckDue = isCoverCheckDue(maxSavedAt);
    const pullCoverImages = icon || settings.autoUpdate.checkCoversEveryRun || coverCheckDue;

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    if (!job.data.update || pullCoverImages) {
      authors = (titleData.data.authors ?? []).map((a) => a.name).filter(Boolean);
      description = titleData.data.synopsis_html || '';

      try {
        jobLog(`Fetching image`);
        const poster = titleData.data.poster;
        const res = await fetch(poster.large || poster.medium || poster.small, {
          signal: AbortSignal.timeout(2000),
        });

        if (res.ok) {
          const iconBuffer = await res.arrayBuffer();

          const resizedImage: Buffer<ArrayBufferLike> = await sharp(iconBuffer)
            .resize(480, 720)
            .toBuffer();

          images.push({ image: resizedImage, index: 0 });
          jobLog(`Image processed successfully`);
        }
      } catch (err) {
        jobLog(`Error processing image: ${(err as Error).message}`);
      }
    }
    await job.updateProgress(90);
    jobLog('All Data Fetched processing now');

    const currIndex = await findCurrentIndex(url, chapterData, jobLog);

    if (currIndex == -1 && !ignoreIndex) {
      throw new Error('Manga: Unable to find current chapter. Please retry or contact Admin!');
    }

    // Tracker links come as [{ site: 'al', url: 'https://anilist.co/manga/1' }, ...]
    const links = Object.fromEntries((titleData.data.links ?? []).map((l) => [l.site, l.url]));

    jobLog('Done');
    await job.updateProgress(100);
    return {
      mangaName: mangaName,
      urlBase: BASE_URL + titleData.data.url + '/chapter/',
      slugList: chapterData.slugList.join(','),
      chapterTextList: chapterData.chapterTextList.join(','),
      currentIndex: currIndex,
      images: images,
      specialFetchData: 'N/A',
      // The code in MangaFire's URLs (/title/kxozr-...), which the extension reads from the page
      // (syncData manga_id)
      sourceId: titleData.data.id ?? 'Unknown',
      authors,
      titles: titleList(mangaName, titleData.data.alt_titles ?? []),
      description: pickMetadata(description, job.data.description),
      source: 'mangafire',
      // The "Trackers" links on the title page
      externalIds: trackerIds({
        mal: titleData.data.mal_id,
        al: titleData.data.anilist_id,
        ...links,
      }),
    };
  } catch (err) {
    jobLog(`Error: ${err}`);
    log.warn(`Could not fetch ${url}: ${err instanceof Error ? err.message : String(err)}`);
    log.debug('Error details:', err);

    //ensure only custom error messages gets sent to user
    if (err instanceof Error) {
      if (err.message.startsWith('Manga:')) throw new Error(err.message);
    }
    throw new Error('Unable to fetch Data! maybe invalid Url?');
  }
}

type ChapterData = { slugList: string[]; chapterTextList: string[]; numberById: Map<string, number> };

/**
 * Index of the URL's chapter in the deduped list, or -1. Each translation group's upload of a
 * chapter has its own id and only one per chapter number is kept, so fall back to the number.
 */
async function findCurrentIndex(
  url: string,
  chapterData: ChapterData,
  jobLog: ReturnType<typeof createJobLogger>
): Promise<number> {
  let currentId = url.match(/\/chapter\/([^/?#]+)/)?.[1] ?? url.split('/').at(-1) ?? '';

  // Links from before the late-2026 redesign end in the old numeric id (/chapter/9564468),
  // which the site redirects to the chapter's code (/chapter/0wdmek2)
  if (/^\d+$/.test(currentId) && url.includes('/chapter/')) {
    const code = await resolveLegacyChapterId(url);
    if (code) {
      jobLog(`Resolved old chapter id ${currentId} to ${code}`);
      currentId = code;
    }
  }

  let currIndex = chapterData.slugList.indexOf(currentId);
  if (currIndex !== -1) return currIndex;

  let number = chapterData.numberById.get(currentId);
  if (number === undefined && currentId && !/^\d+$/.test(currentId)) {
    // Not in the English list (e.g. another language's upload): ask the API for its number
    number = await apiGet<ChapterDetailResponse>(`/api/v2/chapters/${currentId}`)
      .then((r) => r.data.number)
      .catch(() => undefined);
  }

  if (number !== undefined) {
    currIndex = chapterData.chapterTextList.indexOf(number.toString());
    jobLog(`Matched chapter ${currentId} by number ${number}`);
  }
  return currIndex;
}

/** The chapter code an old numeric chapter URL redirects to, or null. */
async function resolveLegacyChapterId(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    const location = res.headers.get('location');
    return location?.match(/\/chapter\/([^/?#]+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

async function getChapterList(
  siteMangaId: string,
  jobLog: ReturnType<typeof createJobLogger>
): Promise<ChapterData> {
  const chapterList: Chapter[] = [];
  let morePages = true;
  let currentPage = 1;

  try {
    while (morePages) {
      // Same query as the site's own reader. Other forms (e.g. order=asc) are refused, oddly as
      // key_retired. dedupeChaptersByNumber sorts the result anyway.
      const chapterData = await apiGet<ChapterResponse>(
        `/api/v2/titles/${siteMangaId}/chapters?language=en&order=desc&page=${currentPage}&limit=200&with_total=1`
      );

      morePages = chapterData.meta?.has_more ?? false;
      currentPage++;
      chapterList.push(...chapterData.data);
    }
  } catch (err) {
    jobLog(`Error fetching chapter list: ${(err as Error).message}`);
    throw new Error('Unable to fetch chapter list!');
  }

  return {
    ...dedupeChaptersByNumber(chapterList),
    numberById: new Map(chapterList.map((c) => [c.id, c.number])),
  };
}

// Dedupe chapters by number, keeping the latest created_at for each chapter number
function dedupeChaptersByNumber(chapters: Chapter[]): {
  slugList: string[];
  chapterTextList: string[];
} {
  const map = new Map<number, Chapter>();

  for (const chapter of chapters) {
    const existing = map.get(chapter.number);

    if (!existing || chapter.created_at > existing.created_at) {
      map.set(chapter.number, chapter);
    }
  }

  const deduped = Array.from(map.values()).sort((a, b) => a.number - b.number);

  const slugList = deduped.map((c) => c.id);
  const chapterTextList = deduped.map((c) => c.number.toString());

  return { slugList, chapterTextList };
}

// ---------------------------------------------------------------------------------------------
// API signing. Every /api/ request needs ?vrf=<prefix>.<period>.<mac>, where period is the number
// of 10-minute periods since the epoch in base 36 and mac is the first 16 chars of the base64url
// HMAC-SHA256 of "<period>\n<path?query>". Responses with `x-enc: 1` are a 12-byte IV followed by
// AES-256-GCM over raw-deflated JSON. The prefix and both keys change with the site's daily
// rebuild, so they're read from the site's own script (see readKeys). Mirrors keiyoushi's
// MangaFire VrfSigner (extensions-source #22118, #22137).
// ---------------------------------------------------------------------------------------------

interface SiteKeys {
  prefix: string;
  sign: Buffer;
  data: Buffer;
}

let siteKeys: SiteKeys | null = null;
let keysInFlight: Promise<SiteKeys> | null = null;
let keysReadAt = 0;

// After a re-read that gave back the retired keys, wait this long before loading the site again
const KEY_REREAD_MS = 60_000;

/** The current keys, reading them if none are cached (or `stale` is the cached set). */
function getKeys(stale?: SiteKeys): Promise<SiteKeys> {
  if (siteKeys && siteKeys !== stale) return Promise.resolve(siteKeys);
  // The site still serves the retired keys: don't load it again for every job
  if (siteKeys && Date.now() - keysReadAt < KEY_REREAD_MS) return Promise.resolve(siteKeys);
  // Concurrent jobs share one read
  keysInFlight ??= readKeys()
    .then((keys) => {
      keysReadAt = Date.now();
      if (stale && keys.prefix === stale.prefix && keys.sign.equals(stale.sign)) {
        log.warn(`MangaFire retired its keys but the site still serves them (prefix ${keys.prefix})`);
        // Keep the same object so the next retry sees it as stale
        return (siteKeys = stale);
      }
      return (siteKeys = keys);
    })
    .finally(() => (keysInFlight = null));
  return keysInFlight;
}

/**
 * Loads the site's polyfill module (its API client) in the browser, captures the keys it passes
 * to SubtleCrypto.importKey, and has it sign a URL to learn the vrf prefix.
 */
async function readKeys(): Promise<SiteKeys> {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.route('**/*', (route) =>
      ['image', 'media', 'font', 'stylesheet'].includes(route.request().resourceType())
        ? route.abort()
        : route.continue()
    );
    // Not the home page: after a rebuild the bare "/" keeps serving the previous build (and its
    // retired keys) for a while, while every other page has the new one
    await page.goto(`${BASE_URL}/filter`, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    const script = (await page.content()).match(/https:[^"']+\/polyfill-[^"']+\.js/)?.[0];
    if (!script) throw new Error('MangaFire: could not find the site script on the home page');

    const keys = await page.evaluate(async (script) => {
      const captured: Record<string, string> = {};
      const importKey = SubtleCrypto.prototype.importKey;
      SubtleCrypto.prototype.importKey = function (this: SubtleCrypto, ...args: any[]) {
        const [, key, algorithm] = args;
        const bytes = ArrayBuffer.isView(key)
          ? new Uint8Array(key.buffer, key.byteOffset, key.byteLength)
          : new Uint8Array(key);
        captured[algorithm?.name ?? algorithm] = Array.from(bytes, (b) =>
          b.toString(16).padStart(2, '0')
        ).join('');
        return (importKey as any).apply(this, args);
      } as typeof importKey;

      try {
        const site: Record<string, unknown> = await import(script);
        // The request interceptor: (config, next) => ...
        const sign = Object.values(site).find(
          (v): v is (config: { url: string }, next: (c: { url: string }) => string) => Promise<{ url: string }> =>
            typeof v === 'function' && v.length === 2
        );
        if (!sign) throw new Error('signing function not found');
        const { url } = await sign({ url: location.origin + '/api/v2/me' }, (c) => c.url);
        const prefix = new URL(url).searchParams.get('vrf')?.split('.')[0] ?? '';
        return { prefix, sign: captured['HMAC'], data: captured['AES-GCM'] };
      } finally {
        SubtleCrypto.prototype.importKey = importKey;
      }
    }, script);

    if (!keys.prefix || !keys.sign || !keys.data) {
      throw new Error(`MangaFire: incomplete keys from ${script}`);
    }
    log.info(`Read MangaFire keys (prefix ${keys.prefix}) from ${script}`);

    return {
      prefix: keys.prefix,
      sign: Buffer.from(keys.sign, 'hex'),
      data: Buffer.from(keys.data, 'hex'),
    };
  } finally {
    if (!page.isClosed()) await page.close().catch(() => {});
  }
}

/** Adds the vrf parameter to an /api/ URL. */
export function signMangafireUrl(inputUrl: string, keys: SiteKeys): string {
  const url = new URL(inputUrl);
  const period = Math.floor(Date.now() / 1000 / 600).toString(36);
  const target = url.pathname + url.search;
  const mac = crypto
    .createHmac('sha256', keys.sign)
    .update(`${period}\n${target}`)
    .digest('base64url')
    .slice(0, 16);
  url.searchParams.append('vrf', `${keys.prefix}.${period}.${mac}`);
  return url.toString();
}

function decryptBody(body: Buffer, key: Buffer): string {
  const iv = body.subarray(0, 12);
  const tag = body.subarray(body.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const deflated = Buffer.concat([decipher.update(body.subarray(12, body.length - 16)), decipher.final()]);
  return zlib.inflateRawSync(deflated).toString('utf8');
}

/** GETs a signed MangaFire API path, re-reading the keys once if the site retired them. */
async function apiGet<T>(path: string): Promise<T> {
  const request = (keys: SiteKeys) =>
    fetch(signMangafireUrl(BASE_URL + path, keys), {
      headers: {
        Accept: 'application/json',
        Referer: `${BASE_URL}/`,
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(20_000),
    });

  let keys = await getKeys();
  let res = await request(keys);

  if (res.status === 403) {
    const text = await res.clone().text();
    // The keys change with the site's daily rebuild
    if (text.includes('"key_retired"')) {
      log.info('MangaFire keys retired, reading them again');
      keys = await getKeys(keys);
      res = await request(keys);
    }
  }

  const body = Buffer.from(await res.arrayBuffer());
  if (!res.ok) {
    throw new Error(`MangaFire API ${path} returned ${res.status}: ${body.toString('utf8').slice(0, 200)}`);
  }

  const json = res.headers.get('x-enc') === '1' ? decryptBody(body, keys.data) : body.toString('utf8');
  log.debug(`MangaFire API ${path} OK`);
  return JSON.parse(json) as T;
}

interface ChapterResponse {
  data: Chapter[];
  meta?: PaginationMeta;
}

interface Chapter {
  id: string;
  number: number;
  name: string | null;
  language: string;
  type: string;
  created_at: number;
}

interface ChapterDetailResponse {
  data: Chapter;
}

interface PaginationMeta {
  page: number;
  limit: number;
  has_more: boolean;
  total?: number;
  last_page?: number;
}

export interface MangaResponse {
  data: Manga;
}

export interface Manga {
  /** The title's code, e.g. "kxozr" */
  id: string;
  slug: string;
  url: string;
  title: string;
  type: string;
  status: string;
  poster: Poster;
  latest_chapter: number;
  year: number;
  synopsis_html: string | null;
  alt_titles: string[] | null;
  rating: { average: number | null; count: number | null } | null;
  languages: string[];
  genres: Tag[];
  themes: Tag[];
  demographics: Tag[];
  authors: Tag[] | null;
  artists: Tag[] | null;
  /** Tracker links (site: mal, al, mu, md, mb) */
  links: Link[] | null;
  mal_id?: string | number | null;
  anilist_id?: string | number | null;
}

export interface Poster {
  small: string;
  medium: string;
  large: string;
}

export interface Tag {
  id: number;
  name: string;
}

export interface Link {
  site: string;
  name: string;
  url: string;
}
