import { createJobLogger, match, pickMetadata, titleList, trackerIds } from '../util';
import { createSiteWorker } from '../jobs';
import { isCoverCheckDue, storedTail } from '../hashing';
import { settings, siteSettings } from '../settings';
import sharp from 'sharp';
import { getBrowser } from '../browser';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../redis';
import { Page, Route } from 'patchright';
import { COMIX_HARVEST_CHAPTERS_JS } from './comixHarvestChapters';
import { createLogger, isLevelEnabled } from '../logger';
import { ComixKey, decrypt, ENCRYPTED_BODY_VERSION, KEY_MATERIAL_LENGTH, keyFrom, signedUrl } from './comixApi';

const log = createLogger('comix');

const comix = 'comix-site';
const SITE_KEY = 'comix';
const ENABLED = siteSettings(SITE_KEY).enabled;

// Comix's own official group; preferred when deduplicating (same as the keiyoushi extension)
const OFFICIAL_GROUP_ID = 10702;
/**
 * Comix's domains, tried in order: the primary, then the mirrors. Comix moves domains
 * (comix.to -> comix.li in Dec 2026); its hub https://mycomix.info/ lists the current ones.
 * Only the path of a submitted URL is used, so URLs on a retired domain still work.
 */
const COMIX_PRIMARY = 'https://comix.li';
const COMIX_FALLBACKS = ['https://comix.st', 'https://comix.ws'];
/** Where a retired domain (comix.to) redirects its title pages */
const DOMAIN_MOVE_PATH = '/user/domain-move';
/** Rows per API chapter-list page; the page itself asks for 20 */
const API_CHAPTER_PAGE_LIMIT = 100;
/** Guard against a meta.lastPage that never ends (100k chapters) */
const API_MAX_PAGES = 1000;
const API_TIMEOUT_MS = 30_000;
/** Hard cap on one chapter-list harvest (~959 rows took ~5-8 min with pacing). */
const HARVEST_TIMEOUT_MS = 20 * 60 * 1000;

/** Spaces chapter-list API requests a random sites.comix.chapterListGapMs apart, shared by every job. */
const chapterListPacer = (() => {
  const gap = siteSettings('comix').chapterListGapMs ?? { min: 2500, max: 5000 };
  let nextAt = 0;
  return {
    async waitForSlot() {
      const now = Date.now();
      const start = Math.max(now, nextAt);
      nextAt = start + gap.min + Math.random() * Math.max(0, gap.max - gap.min);
      if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));
    },
  };
})();

function safePathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/** /api/v1/manga/{id}/chapters */
function isChapterListRequest(path: string): boolean {
  const seg = path.split('/').filter(Boolean);
  return seg.length === 5 && seg[0] === 'api' && seg[1] === 'v1' && seg[2] === 'manga' && seg[4] === 'chapters';
}

/** Extension's dedupe order: official, then official group, then votes, then newer upload id. */
function isBetterChapter(candidate: ComixChapter, current: ComixChapter): boolean {
  const newOfficial = candidate.isOfficial === true;
  const curOfficial = current.isOfficial === true;
  if (newOfficial !== curOfficial) return newOfficial;

  const newOfficialGroup = candidate.group?.id === OFFICIAL_GROUP_ID;
  const curOfficialGroup = current.group?.id === OFFICIAL_GROUP_ID;
  if (newOfficialGroup !== curOfficialGroup) return newOfficialGroup;

  const newVotes = Number(candidate.votes ?? 0);
  const curVotes = Number(current.votes ?? 0);
  if (newVotes !== curVotes) return newVotes > curVotes;

  return Number(candidate.id ?? 0) > Number(current.id ?? 0);
}

/** The last part of a chapter URL's path ("12345-chapter-12"), which is what's stored. */
function getSlug(url: string, base: string): string {
  return new URL(url, base).pathname.split('/').filter(Boolean).at(-1) ?? '';
}

/**
 * A relative site date ("5 hours ago", "2w ago") as a timestamp; 0 if it can't be read. With
 * latest, the latest time the text can stand for (the site may round up), as the extension does
 * (which also accepts the long unit names, e.g. "hours").
 */
export function parseRelativeDate(text: string | null | undefined, latest = false, now = Date.now()) {
  const m =
    /^(\d+)\s*(s|m|h|d|w|mo|mos|y|yr|yrs|min|mins|minute|minutes|sec|secs|second|seconds|hr|hrs|hour|hours|day|days|week|weeks|month|months|year|years)$/.exec(
      (text ?? '').trim().toLowerCase().replace(/\s+ago$/, '')
    );
  if (!m) return 0;
  const amount = parseInt(m[1], 10) - (latest ? 1 : 0);
  const date = new Date(now);
  switch (m[2]) {
    case 's': case 'sec': case 'secs': case 'second': case 'seconds': date.setSeconds(date.getSeconds() - amount); break;
    case 'm': case 'min': case 'mins': case 'minute': case 'minutes': date.setMinutes(date.getMinutes() - amount); break;
    case 'h': case 'hr': case 'hrs': case 'hour': case 'hours': date.setHours(date.getHours() - amount); break;
    case 'd': case 'day': case 'days': date.setDate(date.getDate() - amount); break;
    case 'w': case 'week': case 'weeks': date.setDate(date.getDate() - 7 * amount); break;
    case 'mo': case 'mos': case 'month': case 'months': date.setMonth(date.getMonth() - amount); break;
    default: date.setFullYear(date.getFullYear() - amount);
  }
  return date.getTime();
}

/** The manga's entry in the page's embedded data (script#initial-data, a ["manga","detail",id] query). */
async function readMangaDetail(page: Page): Promise<ComixMangaDetail | null> {
  return page
    .evaluate(() => {
      const raw = document.getElementById('initial-data')?.textContent;
      if (!raw) return null;
      const queries: Record<string, any> = JSON.parse(raw)?.queries ?? {};
      const key = Object.keys(queries).find((k) => k.includes('"detail"'));
      return key ? (queries[key] ?? null) : null;
    })
    .catch(() => null);
}

/** Fallback for readMangaDetail: the same fields from the rendered page. */
async function readDetailFromDom(page: Page, fallbackTitle: string) {
  return page.evaluate((fallbackTitle) => {
    const blocks = Array.from(document.querySelectorAll('div.mpage__detail'));
    const authorBlock = blocks.find((b) => b.querySelector('dt')?.textContent?.trim() === 'Authors');
    const img = document.querySelector('div.mpage__poster > div.poster > img') as HTMLImageElement | null;
    // srcset lists the full-size cover; take the widest candidate
    const best = (img?.getAttribute('srcset') || '')
      .split(',')
      .map((part) => {
        const [u, w] = part.trim().split(/\s+/);
        return { u, w: parseInt(w || '0', 10) || 0 };
      })
      .filter((c) => c.u)
      .sort((a, b) => b.w - a.w)[0]?.u;
    return {
      authors: authorBlock
        ? Array.from(authorBlock.querySelectorAll('dd a'))
            .map((a) => (a.textContent ?? '').trim())
            .filter(Boolean)
        : [],
      altTitles: [] as string[],
      description: (document.querySelector('.mpage__desc') as HTMLElement | null)?.innerHTML ?? '',
      posterPath: best || img?.getAttribute('src') || null,
      title: document.querySelector('h1.mpage__title')?.textContent?.trim() || fallbackTitle,
    };
  }, fallbackTitle);
}

/**
 * The API signing key the site's script keeps on a plain object under an obfuscated global, as
 * { kid, material() }. Read in the page's main world, where the site's globals are.
 */
async function readSiteKey(page: Page): Promise<ComixKey | null> {
  const raw = await page
    .evaluate(
      (length) => {
        const isKey = (v: any) =>
          !!v && typeof v === 'object' && typeof v.kid === 'string' && typeof v.material === 'function';
        for (const name of Object.getOwnPropertyNames(globalThis)) {
          let holder: any;
          try {
            holder = (globalThis as any)[name];
          } catch {
            continue;
          }
          if (!holder || typeof holder !== 'object') continue;
          const proto = Object.getPrototypeOf(holder);
          if (proto !== null && proto !== Object.prototype) continue;
          for (const k of Object.getOwnPropertyNames(holder)) {
            let value: any;
            try {
              value = holder[k];
            } catch {
              continue;
            }
            if (!isKey(value)) continue;
            const material = value.material();
            if (material && material.length === length) {
              return { kid: value.kid as string, material: Array.from(material as ArrayLike<number>) };
            }
          }
        }
        return null;
      },
      KEY_MATERIAL_LENGTH,
      {},
      false
    )
    .catch(() => null);
  return raw ? keyFrom(raw.kid, raw.material) : null;
}

/** GET a signed API URL from the page and return its decrypted `result` */
async function callApi<T>(page: Page, key: ComixKey, url: URL): Promise<T> {
  const res = await page.evaluate(
    async ({ href, timeoutMs }) => {
      const r = await fetch(href, {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-Rt': '0' },
        credentials: 'include',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const bytes = new Uint8Array(await r.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return { status: r.status, enc: r.headers.get('x-enc'), body: btoa(bin) };
    },
    { href: signedUrl(key, url).href, timeoutMs: API_TIMEOUT_MS }
  );
  const bytes = Buffer.from(res.body, 'base64');

  if (res.status !== 200) {
    let detail = '';
    try {
      const refusal = JSON.parse(bytes.toString('utf8'));
      detail = refusal?.error ?? refusal?.code ?? '';
    } catch {}
    throw new Error(`HTTP ${res.status}${detail ? ` ${detail}` : ''}`);
  }
  if (res.enc && res.enc !== ENCRYPTED_BODY_VERSION) {
    throw new Error(`unsupported response encryption x-enc: ${res.enc}`);
  }
  const text = res.enc ? decrypt(key, bytes) : bytes.toString('utf8');
  const json = JSON.parse(text);
  if (!json || typeof json !== 'object' || !('result' in json)) throw new Error('unexpected API response');
  return json.result as T;
}

export const comixQueue = new Queue(comix, {
  connection,
});

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!u.hostname.includes('comix')) {
    return { ok: false, stage: 1, reason: 'Hostname does not match comix' };
  }

  const match = u.pathname.match(
    /^\/title\/(?<mangaId>[a-z0-9]+)(?:-[^\/]+)?\/(?<chapterId>[0-9]+)(?:-chapter-(?<chapterNumber>[0-9.]+))?$/i
  );

  if (!match?.groups) {
    return {
      ok: false,
      stage: 2,
      reason:
        'Path must match /title/{manga-id}-slug/{chapter-id}-chapter-{chapter-number} OR /title/{manga-id}/{chapter-id}',
    };
  }

  return { ok: true, stage: 3 };
}

export const comixSite: SiteQueue = {
  name: comix,
  enabled: ENABLED,
  check,
  queue: comixQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = createSiteWorker(
    comix,
    SITE_KEY,
    async (job) => {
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
    }
  );
}

/**
 * Gets the chapter list from ChapManganato
 * @param url: Chapter URL of a manga from ChapManganato.
 * @param icon: wether or not to get icon
 * @returns {
 *  "mangaName": name of manga ,
 *  "urlList": string separated by commas(',') for all chapter urls of manga
 *  "chapterTextList": string separated by commas(',') for all chapter text of manga
 *  "iconBuffer": base64 icon for manga
 * }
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
  const browser = await getBrowser();
  let page = await browser.newPage();

  try {
    let allowAllRequests: boolean = false;
    const allowRequests = ['comix', 'challenges.cloudflare.com'];
    const forceAllow = ['/api/v1'];
    // Same as the keiyoushi extension: endpoints the site calls that we never need
    const unusedSitePaths = ['/api/v1/client-errors', '/api/v1/threads/', '/assets/uploads/'];
    // CSS is left on: the chapter harvester taps controls by on-screen position, so layout must be real
    const blockRequests = [
      'facebook',
      'fbcdn.net',
      'bidgear',
      '.png',
      '.jpg',
      '.svg',
      '.webp',
    ];
    // The page can close while a request is still being handled (e.g. waiting on the pacer),
    // so every route call is guarded; a rejection here would otherwise be unhandled.
    const handleRoute = async (route: Route) => {
      if (allowAllRequests) return route.continue();

      const u = route.request().url();
      const path = safePathname(u);

      if (unusedSitePaths.some((p) => path.startsWith(p))) return route.abort();

      // Comix blocks chapter-list paging that is too fast or evenly spaced
      if (isChapterListRequest(path)) {
        await chapterListPacer.waitForSlot();
        if (page.isClosed()) return;
      }

      if (match(u, forceAllow)) return route.continue();
      if (!match(u, allowRequests)) return route.abort();
      if (route.request().resourceType() === 'image') return route.abort();
      if (match(u, blockRequests)) return route.abort();

      return route.continue();
    };
    await page.route('**/*', async (route) => {
      try {
        await handleRoute(route);
      } catch (err) {
        if (!page.isClosed()) log.debug('Route handler error:', err);
      }
    });

    job.updateProgress(0);
    jobLog('Parsing URL');

    // Only the path is used, so URLs on a retired domain (comix.to) still work
    const parts = new URL(url).pathname.split('/').filter(Boolean);

    const mangaSegment = parts[1];
    const chapterSegment = parts[2];

    const mangaId = mangaSegment.split('-')[0];

    job.updateProgress(5);
    jobLog('Url Parsed.');

    // Marks the site's ad overlay as already shown so it never covers the page (as the extension does)
    await page.addInitScript(() => {
      try {
        localStorage.setItem('__pu1', '[' + Date.now() + ']');
      } catch {}
    });
    // Refuse the site's first-click ad window
    page.on('popup', (popup) => {
      popup.close().catch(() => {});
    });

    // The primary domain, or the first mirror whose title page loads
    let base = '';
    for (const candidate of [COMIX_PRIMARY, ...COMIX_FALLBACKS]) {
      jobLog(`Loading title page on ${candidate}`);
      let failure = '';
      try {
        const target = `${candidate}/title/${mangaSegment}`;
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(async (err) => {
          // A domain visited for the first time reloads itself (setting its cookies), which cuts
          // off the goto; let that navigation finish, then check where it landed as usual
          if (!String(err).includes('interrupted by another navigation')) throw err;
          await page.waitForURL((u) => u.pathname.startsWith('/title/'), {
            waitUntil: 'domcontentloaded',
            timeout: 30000,
          });
        });
        const landed = new URL(page.url());
        // A retired domain redirects to its "we moved" page; anything off /title/ is the same problem
        if (landed.pathname.startsWith(DOMAIN_MOVE_PATH) || !landed.pathname.startsWith('/title/')) {
          failure = `redirected to ${landed.host}${landed.pathname}`;
        }
      } catch (err) {
        failure = err instanceof Error ? err.message.split('\n')[0] : String(err);
      }
      if (failure) {
        jobLog(`${candidate} failed (${failure}); trying the next domain`);
        log.warn(`Comix domain ${candidate} failed: ${failure}`);
        // Leave the failed load (and Chrome's error page) behind before the next domain
        await page.goto('about:blank').catch(() => {});
        continue;
      }
      base = new URL(page.url()).origin;
      break;
    }
    if (!base) throw new Error('No Comix domain loaded the title page');

    const overviewUrl = `${base}/title/${mangaSegment}/`;

    // The harvester takes the manga id from "/title/{id}-{slug}" and uses it to ignore other
    // titles' chapter links. A slugless URL ("/title/55kym") still renders, so reload it with the slug.
    if (!/^\/title\/[a-z0-9]+-/i.test(new URL(page.url()).pathname)) {
      const sluggedPath = await page
        .waitForFunction(
          (id) => {
            for (const a of Array.from(document.querySelectorAll('a[href]'))) {
              const m = new RegExp('^(/title/' + id + '-[^/?#]+)/\\d+-chapter-', 'i').exec(
                a.getAttribute('href') || ''
              );
              if (m) return m[1];
            }
            return null;
          },
          mangaId,
          { timeout: 30000, polling: 250 }
        )
        .then((h) => h.jsonValue() as Promise<string>)
        .catch(() => null);

      if (sluggedPath) {
        jobLog(`Reloading slugged title page ${sluggedPath}`);
        await page.goto(`${base}${sluggedPath}`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
      } else {
        jobLog('Could not find slugged title path; harvesting without it');
      }
    }

    job.updateProgress(10);

    // The page's embedded data has everything else (title, synopsis, authors, poster, when the
    // last chapter was uploaded), so this one navigation serves the chapter list and the cover
    const detail = await readMangaDetail(page);
    if (!detail) jobLog('No manga detail in the page data; reading the page instead');

    // maxSavedAt is when the cover was last checked; re-check it every COVER_CHECK_DAYS
    const coverCheckDue = isCoverCheckDue(maxSavedAt);
    const fetchCover = icon || coverCheckDue;

    // Auto updates take a shortcut when they can. Adds, refetches (icon) and the weekly cover
    // check walk the whole list, which also catches chapters inserted below the newest known
    // one and better uploads replacing older chapters (both missed by the shortcuts).
    const tail = storedTail(job.data.slugTail, job.data.textTail, job.data.chapterCount ?? 0);
    const knownIds = tail.map((t) => parseInt(t.slug, 10)).filter((id) => Number.isFinite(id));
    const chainedHash = String(job.data.chapterHash ?? '').startsWith('c1:');
    // Highest stored chapter number; new chapters are the ones above it
    const storedMax = Math.max(...tail.map((t) => parseFloat(t.text)).filter(Number.isFinite));
    const shortcut =
      !!job.data.update &&
      !job.data.noShortcuts &&
      !fetchCover &&
      chainedHash &&
      knownIds.length > 0 &&
      Number.isFinite(storedMax);

    let slugList: string[] = [];
    let chapterTextList: string[] = [];
    let currentChapterIndex = -1;
    let chapterResult: fetchData['chapterResult'];

    // 1. Nothing uploaded since the list was last confirmed current: skip the walk entirely
    const uploadedBy = parseRelativeDate(detail?.chapterUpdatedAtFormatted, true);
    const checkedAt = Date.parse(job.data.chaptersCheckedAt ?? '');
    if (shortcut && uploadedBy > 0 && Number.isFinite(checkedAt) && uploadedBy <= checkedAt) {
      jobLog(
        `Last upload "${detail?.chapterUpdatedAtFormatted}" is before the last check; skipping the chapter list`
      );
      chapterResult = { kind: 'unchanged' };
    } else {
      // 2. Page only until a chapter we already have (usually the first page)
      const harvest = await getChapterList(page, base, mangaId, shortcut ? knownIds : []);

      if (shortcut && harvest.stoppedAtKnown) {
        const { chapters } = dedupeChapters(harvest.chapters, url);
        const added = chapters.filter((ch) => Number(ch.number) > storedMax);
        jobLog(
          `Stopped at a known chapter after ${harvest.chapters.length} rows: ${added.length} new chapters`
        );
        chapterResult = added.length
          ? {
              kind: 'append',
              slugs: added.map((ch) => getSlug(ch.url ?? '', url)),
              texts: added.map((ch) => String(ch.number)),
            }
          : { kind: 'unchanged' };
      } else {
        // 3. The whole list
        if (!harvest.complete) {
          throw new Error(
            `Chapter list is incomplete (${harvest.chapters.length}/${harvest.reportedTotal ?? '?'})`
          );
        }
        const deduped = dedupeChapters(harvest.chapters, url);
        slugList = deduped.slugList;
        chapterTextList = deduped.chapterTextList;
        currentChapterIndex = deduped.currentChapterIndex;
        jobLog(
          `Chapter list fetched: ${harvest.chapters.length} rows -> ${slugList.length} chapters after picking one upload per chapter`
        );
        if (isLevelEnabled('debug')) jobLog('Raw chapter rows: ' + JSON.stringify(harvest.chapters));
      }
    }

    job.updateProgress(60);

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    let title: string = detail?.title?.trim() || job.data.mangaName || '';
    // Filled in below, only when the cover is fetched; otherwise the stored values are kept.
    let authors: string[] = [];
    let altTitles: string[] = [];
    let titlesRead = false;
    let description = '';
    if (fetchCover) {
      let posterPath: string | null = null;
      if (detail) {
        authors = (detail.authors ?? []).map((a) => a?.title ?? '').filter(Boolean);
        altTitles = Array.isArray(detail.altTitles) ? detail.altTitles.map(String) : [];
        description = detail.synopsis ?? '';
        posterPath = detail.poster?.large ?? detail.poster?.medium ?? detail.poster?.small ?? null;
      } else {
        // Same page, read from the DOM
        ({ authors, altTitles, description, posterPath, title } = await readDetailFromDom(page, title));
      }
      titlesRead = true;
      if (!title) title = 'Unknown Title';

      if (!posterPath) throw new Error('Unable to find cover image');
      const imageUrl = new URL(posterPath, base + '/').href;

      jobLog('Downloading cover image');

      const imageResponse = await fetch(imageUrl, {
        headers: {
          Referer: overviewUrl,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        },
      });

      if (!imageResponse.ok) {
        throw new Error('Failed to download cover image');
      }

      const iconBuffer = Buffer.from(await imageResponse.arrayBuffer());

      const resizedImage = await sharp(iconBuffer).resize(480, 720).toBuffer();

      images.push({
        image: resizedImage,
        index: 0,
      });

      job.updateProgress(85);

      jobLog('Cover image processed');
    }

    if (currentChapterIndex == -1 && !ignoreIndex && !chapterResult) {
      jobLog('Unable to find current chapter in chapter list data: ' +
            currentChapterIndex +
            ' - ' +
            chapterSegment);
      throw new Error('Manga: unable to find current chapter. Please retry or contact Admin!');
    }

    jobLog('done');
    await job.updateProgress(100);
    return {
      mangaName: title,
      urlBase: overviewUrl,
      slugList: slugList.join(','),
      chapterTextList: chapterTextList.join(','),
      currentIndex: currentChapterIndex,
      chapterResult,
      // Every path above ends with the list known to be current
      chaptersChecked: true,
      images: images,
      specialFetchData: '',
      sourceId: mangaId,
      authors,
      // Only read with the cover; [] keeps the stored titles
      titles: titlesRead ? titleList(title, altTitles) : [],
      description: pickMetadata(description, job.data.description),
      source: 'comix',
      // The "Trackers" links; only in the page data, not the rendered page
      externalIds: trackerIds(detail?.links),
    };
  } catch (err) {
    jobLog(`Error: ${err}`);
    log.warn(`Could not fetch ${url}: ${err instanceof Error ? err.message : String(err)}`);
    log.debug('Error details:', err);

    if (err instanceof Error) {
      if (err.message.startsWith('Manga:')) throw new Error(err.message);
    }
    throw new Error('Unable to fetch Data! maybe invalid Url?');
  } finally {
    if (page && !page.isClosed()) {
      // Drop in-flight route handlers before closing so they don't reject against a closed page
      await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
      page.removeAllListeners();
      await page.close().catch(() => {});
    }
  }

  /**
   * The chapter list (newest first), from the API when it works, otherwise by paging the list on
   * the page. With knownIds, stops at the first page holding one of them (stoppedAtKnown).
   */
  async function getChapterList(
    page: Page,
    base: string,
    mangaId: string,
    knownIds: number[] = []
  ): Promise<ChapterListResult> {
    if (siteSettings(SITE_KEY).chapterListApi !== false) {
      try {
        return await fetchChapterListFromApi(page, base, mangaId, knownIds);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await jobLog(`[Comix] API chapter list failed (${reason}); paging the list on the page instead`);
        log.warn(`Comix API chapter list failed for ${mangaId}: ${reason}`);
      }
    }
    return harvestChapterList(page, mangaId, knownIds);
  }

  /**
   * Signs the API's chapter-list requests with the page's own key, so pages can be 100 rows
   * instead of the 20 the page asks for (see comixApi.ts). The requests are sent from the page,
   * with its cookies, and pass through the route handler's pacing like the page's own.
   */
  async function fetchChapterListFromApi(
    page: Page,
    base: string,
    mangaId: string,
    knownIds: number[]
  ): Promise<ChapterListResult> {
    const key = await readSiteKey(page);
    if (!key) throw new Error('signing key not found on the page');

    const known = new Set(knownIds);
    const byId = new Map<number, ApiChapter>();
    let total: number | null = null;
    for (let pageNo = 1; pageNo <= API_MAX_PAGES; pageNo++) {
      const url = new URL(`${base}/api/v1/manga/${mangaId}/chapters`);
      url.searchParams.set('page', String(pageNo));
      url.searchParams.set('limit', String(API_CHAPTER_PAGE_LIMIT));
      url.searchParams.set('order[number]', 'desc');
      url.searchParams.set('v', '0');
      url.searchParams.set('w', '0');
      const result = await callApi<ApiChapterPage>(page, key, url);

      const items = result.items ?? [];
      for (const ch of items) if (!byId.has(ch.id)) byId.set(ch.id, ch);
      total = result.meta?.total ?? total;
      const lastPage = result.meta?.lastPage ?? pageNo;
      await jobLog(
        `[Comix] API page ${pageNo}/${lastPage}: +${items.length} rows, ${byId.size}${total != null ? ` of ${total}` : ''}`
      );

      if (items.some((ch) => known.has(ch.id))) {
        return { chapters: toComixChapters(byId), complete: false, stoppedAtKnown: true, reportedTotal: total };
      }
      if (pageNo >= lastPage || items.length === 0) break;
    }

    // An upload landing mid-walk shifts rows between pages; a short count means one was missed
    if (total != null && byId.size < total) {
      throw new Error(`incomplete (${byId.size}/${total})`);
    }
    if (!byId.size) throw new Error('no chapters returned');
    return { chapters: toComixChapters(byId), complete: true, stoppedAtKnown: false, reportedTotal: total };
  }

  function toComixChapters(byId: Map<number, ApiChapter>): ComixChapter[] {
    return Array.from(byId.values()).map((ch) => ({
      id: ch.id,
      number: ch.number,
      title: ch.name ?? '',
      url: ch.url,
      votes: ch.votes ?? 0,
      group: ch.group?.name
        ? { id: ch.group.id ?? null, name: ch.group.name }
        : ch.creator?.name
          ? { id: null, name: ch.creator.name }
          : null,
      isOfficial: ch.isOfficial === true,
      createdAtFormatted: ch.createdAtFormatted,
    }));
  }

  async function harvestChapterList(
    page: Page,
    mangaId: string,
    knownIds: number[] = []
  ): Promise<ChapterListResult> {
    // The harvester clicks the list's "next" control through this, so the click is a real
    // (trusted) mouse event, like the extension's native tap. Patchright runs evaluate in an
    // isolated world where page.exposeFunction bindings aren't visible, so the callback is passed
    // in the argument with { exposeFunctions: true } instead.
    const tap = async (x: number, y: number) => {
      if (page.isClosed()) return;
      await page.mouse.click(x, y, { delay: 40 + Math.floor(Math.random() * 60) });
    };

    // Called by the harvester after the first page and after each page switch
    const harvestStarted = Date.now();
    let lastRoundAt = harvestStarted;
    const onRound = (info: HarvestRoundInfo) => {
      const now = Date.now();
      const pageMs = now - lastRoundAt;
      lastRoundAt = now;
      const of = info.total != null ? ` of ${info.total}` : '';
      if (info.round === 0) {
        void jobLog(`[Comix] Page 1 loaded: ${info.after}${of} chapter rows`);
        return;
      }
      const added = info.after - info.before;
      void jobLog(
        `[Comix] Page ${info.round + 1} (${info.method ?? 'click'}): +${added} rows, ` +
          `${info.after}${of} total, took ${(pageMs / 1000).toFixed(1)}s` +
          (info.grew ? '' : ' (no new rows; stopping)')
      );
    };

    const harvest = page.evaluate(
      async ({ script, mangaId, knownIds, tap, onRound }) => {
        const w = window as any;
        const titlePath = '/title/' + mangaId;
        if (location.pathname !== titlePath && !location.pathname.startsWith(titlePath + '-')) {
          return {
            chapters: [],
            complete: false,
            error: 'Not on the title page: ' + location.pathname,
          };
        }

        w.__comixHarvestOptions = {
          timeoutMs: 60000,
          settleMs: 6000,
          maxRounds: 1000,
          stopAtIds: knownIds,
          // Fire-and-forget so a slow log write never delays paging
          onRound: (info: HarvestRoundInfo) => {
            if (typeof onRound === 'function') Promise.resolve(onRound(info)).catch(() => {});
          },
        };
        // Must throw when the tap can't be sent: the harvester then falls straight back to
        // el.click() instead of waiting out two settle timeouts.
        w.__comixNativeTap = (x: number, y: number) => {
          if (typeof tap !== 'function') throw new Error('tap bridge unavailable');
          Promise.resolve(tap(x, y)).catch(() => {});
        };

        // Inject the harvester without leaving a script element behind
        (0, eval)(script);
        return await w.__comixHarvestPromise;
      },
      { script: COMIX_HARVEST_CHAPTERS_JS, mangaId, knownIds, tap, onRound },
      { exposeFunctions: true }
    ) as Promise<HarvestResult>;

    // The page asks for 20 rows at a time (fetchChapterListFromApi signs its own 100-row
    // requests) and paging is paced, so big lists take minutes this way. Fail instead of hanging if it never finishes.
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      harvest,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Chapter harvest timed out after ${HARVEST_TIMEOUT_MS / 60000} min`)),
          HARVEST_TIMEOUT_MS
        );
      }),
    ]).finally(() => clearTimeout(timer));
    // If the timeout won, the page closes afterwards; don't leave this rejection unhandled
    harvest.catch(() => {});

    await jobLog(`[Comix] Harvested ${result.count ?? result.chapters?.length ?? 0} chapters in ${
        result.rounds ?? 0
      } rounds (complete: ${result.complete}, reported total: ${result.reportedTotal ?? 'n/a'})`);
    // Per-page progress is already logged; keep the raw diagnostics for failures and verbose mode
    const harvestFailed = !!result.error || (!result.complete && !result.stoppedAtKnown);
    if (result.diag?.length && (harvestFailed || isLevelEnabled('debug'))) {
      await jobLog(`[Comix] Harvest diag: ${JSON.stringify(result.diag)}`);
    }

    if (result.error) {
      await jobLog(`[Comix] ERROR: ${result.error}`);
      throw new Error(result.error);
    }

    const chapters = result.chapters ?? [];
    if (!chapters.length) {
      throw new Error('No chapters found on the title page');
    }
    if (!result.complete && !result.stoppedAtKnown) {
      throw new Error(
        `Chapter list is incomplete (${chapters.length}/${result.reportedTotal ?? '?'})`
      );
    }

    return {
      chapters: chapters.map((ch) => ({
        id: ch.id,
        number: ch.number,
        title: ch.name,
        url: ch.url,
        votes: ch.votes ?? 0,
        group: ch.group ?? null,
        isOfficial: false,
      })),
      complete: !!result.complete,
      stoppedAtKnown: !!result.stoppedAtKnown,
      reportedTotal: result.reportedTotal ?? null,
    };
  }

  function dedupeChapters(chapters: ComixChapter[], currentUrl: string): DedupeChapterResult {
    const bestByNumber = new Map<number, ComixChapter>();

    // First determine the best chapter for every chapter number.
    for (const chapter of chapters) {
      const chapterNumber = Number(chapter.number);

      if (!Number.isFinite(chapterNumber)) {
        continue;
      }

      const existing = bestByNumber.get(chapterNumber);

      if (!existing) {
        bestByNumber.set(chapterNumber, chapter);
        continue;
      }

      if (isBetterChapter(chapter, existing)) {
        bestByNumber.set(chapterNumber, chapter);
      }
    }

    // Sort chapters ascending by chapter number.
    const dedupedChapters = Array.from(bestByNumber.values()).sort(
      (a, b) => Number(a.number) - Number(b.number)
    );

    const currentSlug = getSlug(currentUrl, currentUrl);

    let currentChapterIndex = -1;
    const exactIndex = dedupedChapters.findIndex(
      (chapter) => chapter.url && getSlug(chapter.url, currentUrl) === currentSlug
    );

    if (exactIndex !== -1) {
      currentChapterIndex = exactIndex;
    } else {
      const originalCurrentChapter = chapters.find(
        (chapter) => chapter.url && getSlug(chapter.url, currentUrl) === currentSlug
      );

      if (originalCurrentChapter?.number != null) {
        const currentNumber = Number(originalCurrentChapter.number);

        currentChapterIndex = dedupedChapters.findIndex(
          (chapter) => Number(chapter.number) === currentNumber
        );
      }
    }

    return {
      chapters: dedupedChapters,
      slugList: dedupedChapters.map((chapter) => getSlug(chapter.url ?? '', currentUrl)),

      chapterTextList: dedupedChapters.map((chapter) => String(chapter.number)),

      currentChapterIndex,
    };
  }
}

interface ComixChapter {
  id: number | string;
  group?: { id: number | null; name: string } | null;
  number?: number | string;
  title?: string;
  slug?: string;
  url: string;
  votes?: number;
  isOfficial?: boolean;
  createdAtFormatted?: string;
  [key: string]: unknown;
}

/** Fields read from the manga's embedded detail (see readMangaDetail) */
interface ComixMangaDetail {
  title?: string;
  altTitles?: string[];
  synopsis?: string | null;
  authors?: { title?: string }[] | null;
  poster?: { small?: string; medium?: string; large?: string } | null;
  chapterUpdatedAtFormatted?: string | null;
  /** Tracker links by key (al, mal, mu, md, mb) */
  links?: Record<string, string> | null;
}

interface ChapterListResult {
  /** Newest first, every upload (not yet deduplicated) */
  chapters: ComixChapter[];
  complete: boolean;
  /** Stopped at the first page holding a known chapter id */
  stoppedAtKnown: boolean;
  reportedTotal: number | null;
}

/** A row of /api/v1/manga/{id}/chapters */
interface ApiChapter {
  id: number;
  number: number;
  name?: string | null;
  url: string;
  votes?: number;
  isOfficial?: boolean;
  createdAtFormatted?: string;
  group?: { id?: number | null; name?: string | null } | null;
  creator?: { name?: string | null } | null;
}

interface ApiChapterPage {
  items?: ApiChapter[];
  meta?: { total?: number; lastPage?: number; page?: number };
}

interface HarvestRoundInfo {
  round: number;
  before: number;
  after: number;
  total: number | null;
  method?: 'tap' | 'click';
  grew?: boolean;
}

interface HarvestedChapter {
  id: number;
  number: number;
  url: string;
  text?: string;
  name?: string;
  votes?: number;
  group?: { id: number | null; name: string } | null;
}

interface HarvestResult {
  chapters: HarvestedChapter[];
  count?: number;
  complete: boolean;
  stoppedAtKnown?: boolean;
  rounds?: number;
  reportedTotal?: number | null;
  diag?: unknown[];
  error?: string;
}

interface DedupeChapterResult {
  /** One upload per chapter number, ascending */
  chapters: ComixChapter[];
  slugList: string[];
  chapterTextList: string[];
  currentChapterIndex: number;
}
