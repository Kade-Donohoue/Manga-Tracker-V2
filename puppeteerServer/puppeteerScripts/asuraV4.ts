import { createJobLogger, match, pickMetadata, splitNames, titleList } from '../util';
import config from '../config.json';
import sharp from 'sharp';
import { getBrowser } from '../jobQueue';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../connections';

const Asura = 'asura-site';
const ENABLED = true;

export const asuraQueue = new Queue(Asura, {
  connection,
});

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!u.hostname.includes('asuracomic') && !u.hostname.includes('asurascans')) {
    return { ok: false, stage: 1, reason: 'Hostname does not match asuracomic.net' };
  }

  const match = u.pathname.match(/\/chapter\/\d+/i);
  if (!match) {
    return {
      ok: false,
      stage: 2,
      reason: 'Path must match /chapter/{id}',
    };
  }

  return { ok: true, stage: 3 };
}

export const asuraSite: SiteQueue = {
  name: Asura,
  enabled: ENABLED,
  check,
  queue: asuraQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = new Worker(
    Asura,
    async (job) => {
      const url = (job.data.url as string).replace(
        'https://asuracomic.net/series/',
        'https://asurascans.com/comics/'
      );
      console.log('[Asura] processing:', url);

      return await getManga(
        url,
        job.data.getIcon,
        job.data.update,
        job.data.coverIndexes,
        job.data.maxSavedAt,
        job
      );
    },
    {
      connection,
      limiter: { max: 1, duration: 2000 },
      removeOnFail: { count: 1000 },
      removeOnComplete: { age: 86400, count: 1000 },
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
  if (config.debug.verboseLogging) console.log('Asura');

  const jobLog = createJobLogger(job);

  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    page.setDefaultNavigationTimeout(1000); // timeout nav after 1 sec

    let allowAllRequests: boolean = false;
    const allowRequests = ['asura'];
    const forceAllow = ['_astro', 'asura-images/covers/'];
    const blockRequests = [
      '.css',
      'facebook',
      'fbcdn.net',
      'bidgear',
      '.png',
      '.svg',
      'disqus',
      '.js',
      '.woff',
      '/api/',
    ];
    await page.route('**/*', async (route) => {
      if (allowAllRequests) {
        await route.continue();
        return;
      }

      const u = route.request().url();

      if (match(u, forceAllow)) {
        await route.continue();
        return;
      }

      if (!match(u, allowRequests)) {
        await route.abort();
        return;
      }

      if (route.request().resourceType() === 'image') {
        await route.abort();
        return;
      }

      if (route.request().resourceType() === 'fetch') {
        await route.abort();
        return;
      }

      if (match(u, blockRequests)) {
        await route.abort();
        return;
      }

      await route.continue();
    });

    jobLog('Starting Loading Chapter');

    const overviewUrl = url.split('/chapter/')[0];
    await page.goto(overviewUrl, { waitUntil: 'load', timeout: 10 * 1000 });

    await job.updateProgress(20);
    jobLog('Chapter Loaded, starting retrial of overview URL and chapterData');

    // await page.click('div.select-none');

    // await page.click('div.relative > button.w-full');

    const rawData = await page.$$eval(
      'astro-island[component-url*="ChapterListReact"] a[href*="/chapter/"]',
      (anchors: HTMLAnchorElement[]) =>
        anchors
          .filter((a) => !a.innerText.includes('EARLY ACCESS'))
          .map((a) => {
            const text = a.innerText.trim();
            const href = a.href;

            const chapter = text.match(/^Chapter\s+([0-9.]+)/i)?.[1] || 'Unknown';
            const id = href.match(/\/chapter\/([^/?#]+)$/)?.[1] || 'Unknown';

            return {
              href: id,
              text: chapter,
            };
          })
          .reverse()
    );

    jobLog('Chapter List Fetched' + JSON.stringify(rawData));

    const chapterNumList = rawData.map((chapter) => chapter.href);
    const chapterTextData = rawData.map((chapter) => chapter.text);

    jobLog('Chapter List Fetched' + JSON.stringify([chapterNumList, chapterTextData]));

    const comicSlug = new URL(url).pathname.split('/').filter(Boolean)[1];

    const sourceId = comicSlug.slice(0, comicSlug.lastIndexOf('-')) || 'Unknown';

    await job.updateProgress(30);

    const title = await page.evaluate(() => document.title.split('|')[0].trim());
    // "Mugang: The Path of Shaman • Wudang's Cheater Martial • 武當奇俠 • ..."
    const altTitles = splitNames(
      await page
        .$eval('#alt-titles', (el) => (el as HTMLElement).textContent ?? '')
        .catch(() => ''),
      '•'
    );

    // Filled in below, only when the cover is fetched; otherwise the stored values are kept.
    let authors: string[] = [];
    let description = '';

    // const overViewURL = await page.$eval('div > a.gap-3', (el: HTMLAnchorElement) => el.href); //No Longer Used?
    // if (!overViewURL) throw new Error('Manga: Unable to get base URL!'); //No Longer Used?

    // jobLog(overViewURL); //No Longer Used?
    await job.updateProgress(35);

    jobLog('Data Retried! processing Data');
    jobLog('Chapter Data Processed');

    if (chapterNumList.length == 0)
      throw new Error('Manga: Issue fetching Chapters, no data was found!');

    if (config.debug.verboseLogging) {
      // console.log(overViewURL); //No Longer Used?
      console.log(chapterNumList, chapterTextData);
      console.log(title);
    }
    jobLog('Info Gathered');

    await job.updateProgress(40);

    let inputDate = new Date();
    const oneMonthAgo = new Date();
    if (maxSavedAt) {
      inputDate = new Date(maxSavedAt.replace(' ', 'T') + 'Z');
      oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    }

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    if (icon || inputDate < oneMonthAgo) {
      jobLog('Starting Icon Fetch');

      // Still on the overview page: author links to /browse?author=..., full synopsis is #description-text
      ({ authors, description } = await page.evaluate(() => ({
        authors: Array.from(document.querySelectorAll('a[href^="/browse?author="]'))
          .map((a) => (a.textContent ?? '').trim())
          .filter(Boolean)
          .filter((name, i, all) => all.indexOf(name) === i),
        description: (document.querySelector('#description-text') as HTMLElement | null)?.innerHTML ?? '',
      })));

      const photo = await page.$eval(
        '#desktop-cover-container img',
        (img: HTMLImageElement) => img.src
      );

      jobLog('Going to Photo');
      allowAllRequests = true;

      const response = await page.request.get(photo);

      await job.updateProgress(60);

      const iconBuffer = await response.body();

      const resizedImage = await sharp(iconBuffer).resize(480, 720).toBuffer();

      images.push({
        image: resizedImage,
        index: 0,
      });
    }
    jobLog('Data fetched');
    await job.updateProgress(80);

    const currIndex = chapterNumList.indexOf(url.split('/chapter/').at(-1) || '');

    if (currIndex == -1 && !ignoreIndex) {
      throw new Error('Manga: unable to find current chapter. Please retry or contact Admin!');
    }

    await job.updateProgress(100);
    return {
      mangaName: title,
      urlBase: `https://asurascans.com/comics/${comicSlug}/chapter/`,
      slugList: chapterNumList.join(','),
      chapterTextList: chapterTextData.join(','),
      currentIndex: currIndex,
      images: images,
      specialFetchData: 'Pain Site',
      sourceId: sourceId,
      authors,
      titles: titleList(title, altTitles),
      description: pickMetadata(description, job.data.description),
      source: 'asura',
    };
  } catch (err) {
    jobLog(`Error: ${err}`);
    console.warn(`Unable to fetch data for: ${url}, setting 10 second timeout`);
    // await asuraQueue.rateLimit(10000);
    if (config.debug.verboseLogging) console.warn(err);

    if (err instanceof Error) {
      //ensure only custom error messages gets sent to user
      if (err.message.startsWith('Manga:')) throw new Error(err.message);
    }
    throw new Error('Unable to fetch Data! maybe invalid Url?');
  } finally {
    if (page && !page.isClosed()) {
      page.removeAllListeners();
      await page.close().catch(() => {});
    }
  }
}
