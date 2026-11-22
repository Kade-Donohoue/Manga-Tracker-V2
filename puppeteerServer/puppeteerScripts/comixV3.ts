import { createJobLogger, match, pickMetadata, titleList } from '../util';
import config from '../config.json';
import sharp from 'sharp';
import { getBrowser } from '../jobQueue';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../connections';
import { Page, Route } from 'patchright';
import { COMIX_HARVEST_CHAPTERS_JS } from './comixHarvestChapters';

const comix = 'comix-site';
const ENABLED = true;

// Comix's own official group; preferred when deduplicating (same as the keiyoushi extension)
const OFFICIAL_GROUP_ID = 10702;
/** Hard cap on one chapter-list harvest (~959 rows took ~5-8 min with pacing). */
const HARVEST_TIMEOUT_MS = 20 * 60 * 1000;

/** Spaces chapter-list API requests 2.5-5s apart at random, shared by every job. */
const chapterListPacer = (() => {
  let nextAt = 0;
  return {
    async waitForSlot() {
      const now = Date.now();
      const start = Math.max(now, nextAt);
      nextAt = start + 2500 + Math.random() * 2500;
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

  worker = new Worker(
    comix,
    async (job) => {
      const { url } = job.data;
      console.log('[Comix] processing:', url);

      return await getManga(
        job.data.url,
        job.data.getIcon,
        job.data.update,
        job.data.coverIndexes,
        job.data.maxSavedAt,
        job
      );
    },
    { connection, removeOnFail: { count: 1000 }, removeOnComplete: { age: 86400, count: 1000 } }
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
  if (config.debug.verboseLogging) console.log('Comix, ' + url);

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
        if (!page.isClosed() && config.debug.verboseLogging) {
          console.warn('[Comix] route handler error:', err);
        }
      }
    });

    job.updateProgress(0);
    jobLog('Parsing URL');

    const parts = new URL(url).pathname.split('/').filter(Boolean);

    console.log(parts);

    const overviewUrl = `https://comix.to/title/${parts[1]}/`;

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

    jobLog('Loading title page for chapter list');
    await page.goto(`https://comix.to/title/${mangaSegment}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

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
        await page.goto(`https://comix.to${sluggedPath}`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
      } else {
        jobLog('Could not find slugged title path; harvesting without it');
      }
    }

    job.updateProgress(10);
    const rawChapters = await getChapterList(page, mangaId);

    const { slugList, chapterTextList, currentChapterIndex } = dedupeChapters(rawChapters, url);

    jobLog(
      `Chapter list fetched: ${rawChapters.length} rows -> ${slugList.length} chapters after picking one upload per chapter`
    );
    if (config.debug.verboseLogging) jobLog('Raw chapter rows: ' + JSON.stringify(rawChapters));
    // throw new Error('Not Implemented Yet');

    jobLog('Parsing Chapter Data!');

    job.updateProgress(60);
    jobLog('Chapter Data Parsed! Checking cover Image Status');

    let inputDate = new Date();
    const oneMonthAgo = new Date();
    if (maxSavedAt) {
      inputDate = new Date(maxSavedAt.replace(' ', 'T') + 'Z');
      oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    }

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    let title: string = job.data.mangaName || '';
    // Filled in below, only when the cover is fetched; otherwise the stored values are kept.
    let authors: string[] = [];
    let altTitles: string[] = [];
    let titlesRead = false;
    let description = '';
    // var iconBuffer:Buffer|null|undefined = null
    if (icon || inputDate < oneMonthAgo) {
      jobLog('Loading overview page for title/icon');

      await page.goto(overviewUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      authors = await page.evaluate(() => {
        const blocks = Array.from(document.querySelectorAll('div.mpage__detail'));
        const authorBlock = blocks.find(
          (b) => b.querySelector('dt')?.textContent?.trim() === 'Authors'
        );
        if (!authorBlock) return [];
        return Array.from(authorBlock.querySelectorAll('dd a'))
          .map((a) => (a.textContent ?? '').trim())
          .filter(Boolean);
      });

      // The page embeds its data as JSON; the manga's entry is under a ["manga","detail",id] key
      altTitles = await page
        .evaluate(() => {
          const raw = document.getElementById('initial-data')?.textContent;
          if (!raw) return [];
          const queries: Record<string, any> = JSON.parse(raw)?.queries ?? {};
          const key = Object.keys(queries).find(
            (k) => k.startsWith('["manga","detail"')
          );
          const titles = key ? queries[key]?.altTitles : null;
          return Array.isArray(titles) ? titles.map(String) : [];
        })
        .catch(() => []);
      titlesRead = true;

      description = await page
        .$eval('.mpage__desc', (el) => (el as HTMLElement).innerHTML)
        .catch(() => '');

      const titleSelect = await page.waitForSelector('h1.mpage__title', {
        timeout: 10000,
      });

      title = (await titleSelect?.evaluate((el) => el.textContent.trim())) || 'Unknown Title';

      const imageSelect = await page.waitForSelector(
        'div.mpage__poster > div.poster > img:nth-child(1)',
        {
          timeout: 10000,
        }
      );

      // src is site-relative ("/images/covers/..@280.jpg"); srcset also lists the full-size
      // (600w) cover, so take the widest candidate and resolve it against the page URL.
      const imageUrl = await imageSelect?.evaluate((el) => {
        const img = el as HTMLImageElement;
        const best = (img.getAttribute('srcset') || '')
          .split(',')
          .map((part) => {
            const [u, w] = part.trim().split(/\s+/);
            return { u, w: parseInt(w || '0', 10) || 0 };
          })
          .filter((c) => c.u)
          .sort((a, b) => b.w - a.w)[0]?.u;
        const raw = best || img.getAttribute('src');
        return raw ? new URL(raw, location.href).href : null;
      });

      if (!imageUrl) {
        throw new Error('Unable to find cover image');
      }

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

    if (currentChapterIndex == -1 && !ignoreIndex) {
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
      images: images,
      specialFetchData: '',
      sourceId: mangaId,
      authors,
      // Only read with the cover; [] keeps the stored titles
      titles: titlesRead ? titleList(title, altTitles) : [],
      description: pickMetadata(description, job.data.description),
      source: 'comix',
    };
  } catch (err) {
    jobLog(`Error: ${err}`);
    console.warn(
      `Unable to fetch data for: ${url} -`,
      err instanceof Error ? err.message : String(err)
    );
    if (config.debug.verboseLogging) console.warn(err);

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

  async function getChapterList(
    page: Page,
    mangaId: string,
    knownIds: number[] = []
  ): Promise<ComixChapter[]> {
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

    // The site serves 20 rows per page (the limit is signed, so it can't be raised) and paging is
    // paced, so big lists take minutes. Fail instead of hanging if it never finishes.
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
    if (result.diag?.length && (harvestFailed || config.debug.verboseLogging)) {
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

    return chapters.map((ch) => ({
      id: ch.id,
      number: ch.number,
      title: ch.name,
      url: ch.url,
      votes: ch.votes ?? 0,
      group: ch.group ?? null,
      isOfficial: false,
    }));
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

    // Extract the last part of a URL's path.
    const getSlug = (url: string): string => {
      const parsed = new URL(url, currentUrl);
      const parts = parsed.pathname.split('/').filter(Boolean);

      return parts.at(-1) ?? '';
    };

    const currentSlug = getSlug(currentUrl);

    let currentChapterIndex = -1;
    console.log('Current slug:', currentSlug);
    console.log(
      'tested slugs:',
      dedupedChapters.map((chapter) => getSlug(chapter.url ?? ''))
    );

    const exactIndex = dedupedChapters.findIndex(
      (chapter) => chapter.url && getSlug(chapter.url) === currentSlug
    );

    if (exactIndex !== -1) {
      currentChapterIndex = exactIndex;
    } else {
      const originalCurrentChapter = chapters.find(
        (chapter) => chapter.url && getSlug(chapter.url) === currentSlug
      );

      if (originalCurrentChapter?.number != null) {
        const currentNumber = Number(originalCurrentChapter.number);

        currentChapterIndex = dedupedChapters.findIndex(
          (chapter) => Number(chapter.number) === currentNumber
        );
      }
    }

    return {
      slugList: dedupedChapters.map((chapter) => getSlug(chapter.url ?? '')),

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
  slugList: string[];
  chapterTextList: string[];
  currentChapterIndex: number;
}
