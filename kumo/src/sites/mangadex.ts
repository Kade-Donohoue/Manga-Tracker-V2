import { createJobLogger, match, pickMetadata, titleList, trackerIds } from '../util';
import { createSiteWorker } from '../jobs';
import { isCoverCheckDue } from '../hashing';
import { settings, siteSettings } from '../settings';
import sharp from 'sharp';
import { getBrowser } from '../browser';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../redis';
import { createLogger } from '../logger';

const log = createLogger('mangadex');

const Mangadex = 'Mangadex-site';
const SITE_KEY = 'mangadex';
const ENABLED = siteSettings(SITE_KEY).enabled;

export const mangadexQueue = new Queue(Mangadex, {
  connection,
});

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!u.hostname.includes('mangadex')) {
    return { ok: false, stage: 1, reason: 'Hostname does not match mangadex' };
  }

  const match = u.pathname.match(/\/chapter\/[0-9a-fA-F-]+(?:\/\d+)?/i);
  if (!match) {
    return {
      ok: false,
      stage: 2,
      reason: 'Path must match /chapter/{chapter-id}',
    };
  }

  return { ok: true, stage: 3 };
}

export const mangadexSite: SiteQueue = {
  name: Mangadex,
  enabled: ENABLED,
  check,
  queue: mangadexQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = createSiteWorker(
    Mangadex,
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

  try {
    jobLog('Pulling Chapter Data!');

    const chapterId = (url.match(/\/chapter\/([\w-]+)/) || [, 'unknown'])[1];
    if (!chapterId)
      throw new Error('Manga: Unable to get Chapter ID. please unsure this url is valid!');

    const chapterRequest = (await fetch(`https://api.mangadex.org/chapter/${chapterId}`)) as any;

    if (!chapterRequest.ok) throw new Error('Manga: Unable to fetch Current Chapter!');

    const currChapData: {
      result: string;
      response: string;
      data: {
        id: string;
        type: string;
        relationships: { id: string; type: string }[];
        attributes: {
          volume: string;
          chapter: string;
          version: number;
          translatedLanguage: string;
          isUnavailable: boolean;
        };
      };
    } = await chapterRequest.json();

    let mangaId =
      currChapData.data.relationships.find((relation) => relation.type === 'manga')?.id || '';

    let language = currChapData.data.attributes.translatedLanguage;

    if (!mangaId) throw new Error('Manga: Unable to get Mangadex mangaId ensure url is valid!');

    const [feedRequest, mangaRequest] = await Promise.all([
      fetch(
        `https://api.mangadex.org/manga/${mangaId}/feed?translatedLanguage[]=${language}&limit=500&order[chapter]=asc`
      ),
      fetch(`https://api.mangadex.org/manga/${mangaId}?includes[]=author`),
    ]);

    if (!feedRequest.ok) throw new Error('Manga: Unable to fetch manga list!');
    if (!mangaRequest.ok) throw new Error('Manga: Unable to fetch manga Overview!');

    jobLog('Data fetched, Proccessing!');

    const chapterData: mangaDexFeed = await feedRequest.json();
    const overViewData: overViewData = await mangaRequest.json();

    let title = getEnglishTitle(overViewData.data);
    // Filled in below, only when the cover is fetched; otherwise the stored values are kept.
    let authors: string[] = [];
    let description = '';

    if (language !== 'en') {
      jobLog('Not English Appending language');
      title = ` (${language}) ${title}`;
    }

    if (!title) throw new Error('Manga: Unable to get title!');

    let slugList: string[] = [];
    let chapterTestList: string[] = [];
    chapterData.data.forEach((data) => {
      let chapCheckIndex = chapterTestList.indexOf(data.attributes.chapter);
      if (chapCheckIndex != -1) {
        let isOlder =
          new Date(data.attributes.publishAt) <
          new Date(chapterData.data[chapCheckIndex].attributes.publishAt);
        if (isOlder) slugList[chapCheckIndex] = data.id;
      }
      slugList.push(data.id);
      chapterTestList.push(data.attributes.chapter ?? 'Unknown');
    });

    if (slugList.length == 0 || slugList.length != chapterTestList.length)
      throw new Error('Manga: Issue fetching Chapters');

    jobLog('Data Proccessed');

    await job.updateProgress(40);

    // maxSavedAt is when the cover was last checked; re-check it every COVER_CHECK_DAYS
    const coverCheckDue = isCoverCheckDue(maxSavedAt);

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    if (icon || coverCheckDue) {
      jobLog('Fetching Image');

      const attrs = overViewData.data.attributes;
      description = attrs.description?.en || Object.values(attrs.description ?? {})[0] || '';
      authors = overViewData.data.relationships
        .filter((rel) => rel.type === 'author')
        .map((rel) => (rel.attributes as { name?: string } | undefined)?.name ?? '')
        .filter(Boolean);

      let coverID =
        overViewData.data.relationships.find((relation) => relation.type === 'cover_art')?.id || '';

      if (!coverID) throw new Error('Manga: Unable to get cover ID!');

      const coverDataReq = await fetch(`https://api.mangadex.org/cover/${coverID}`);

      if (!coverDataReq.ok) throw new Error('Manga: unable to fetch cover data');

      let coverData: {
        result: string;
        response: string;
        data: { id: string; type: 'cover_art'; attributes: { fileName: string } };
      } = await coverDataReq.json();

      const coverReq = await fetch(
        `https://mangadex.org/covers/${mangaId}/${coverData.data.attributes.fileName}`
      );
      log.debug(`https://mangadex.org/covers/${mangaId}/${coverID}.jpg`);

      const iconBuffer = await coverReq.arrayBuffer();
      let resizedImage = await sharp(iconBuffer).resize(480, 720).toBuffer();

      images.push({ image: resizedImage, index: 0 });
    }
    jobLog('All Data fetch. processing data.');
    await job.updateProgress(90);

    let currIndex = slugList.indexOf(chapterId);

    if (currIndex == -1) currIndex = chapterTestList.indexOf(currChapData.data.attributes.chapter);

    if (currIndex == -1 && !ignoreIndex) {
      throw new Error('Manga: unable to find current chapter. Please retry or contact Admin!');
    }

    jobLog('done');
    await job.updateProgress(100);
    return {
      mangaName: title,
      urlBase: 'https://mangadex.org/chapter/',
      slugList: slugList.join(','),
      chapterTextList: chapterTestList.join(','),
      currentIndex: currIndex,
      images: images,
      specialFetchData: mangaId + `(${language})`,
      sourceId: mangaId + `(${language})`,
      authors,
      // The main title (in every language it has), then the alternatives
      titles: titleList(title, [
        ...Object.values(overViewData.data.attributes.title ?? {}),
        ...(overViewData.data.attributes.altTitles ?? []).flatMap((alt) => Object.values(alt)),
      ]),
      description: pickMetadata(description, job.data.description),
      source: 'mangadex',
      // The manga's own MangaDex ID too: other sites link to it
      externalIds: trackerIds({ ...overViewData.data.attributes.links, md: mangaId }),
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
    // if (page && !page.isClosed()) {
    //   page.removeAllListeners();
    //   await page.close().catch(() => {});
    // }
  }

  function getEnglishTitle(data: MangaData): string {
    const { title, altTitles } = data.attributes;

    // Check if an English title exists in altTitles
    for (const altTitle of altTitles) {
      if (altTitle.en) {
        return altTitle.en;
      }
    }

    // Fallback to the main title in English
    if (title.en) {
      return title.en;
    }

    // Default to the first available title
    const firstTitle = Object.values(title)[0];
    return firstTitle || '';
  }
}

type mangaDexFeed = {
  result: 'ok';
  response: 'collection';
  data: [
    {
      id: string;
      type: 'chapter';
      attributes: {
        title: string;
        volume: string;
        chapter: string;
        pages: 0;
        translatedLanguage: string;
        uploader: string;
        externalUrl: string;
        version: 1;
        createdAt: string;
        updatedAt: string;
        publishAt: string;
        readableAt: string;
      };
      relationships: [
        {
          id: string;
          type: string;
          related: string;
          attributes: {};
        },
      ];
    },
  ];
  limit: number;
  offset: number;
  total: number;
};

type MangaAttributes = {
  title: Record<string, string>;
  altTitles: { [key: string]: string }[];
};

type MangaData = {
  attributes: MangaAttributes;
};

type overViewData = {
  result: 'ok';
  response: 'entity';
  data: {
    id: '497f6eca-6276-4993-bfeb-53cbbbba6f08';
    type: 'manga';
    attributes: {
      title: Record<string, string>;
      altTitles: { [key: string]: string }[];
      description: { [key: string]: string };
      isLocked: true;
      /** Tracker IDs by key (al, mal, mu, kt, ap, raw, ...); null when the manga has none */
      links: Record<string, string> | null;
      originalLanguage: string;
      lastVolume: string;
      lastChapter: string;
      publicationDemographic: string;
      status: string;
      year: number;
      contentRating: string;
      chapterNumbersResetOnNewVolume: boolean;
      availableTranslatedLanguages: string[];
      latestUploadedChapter: string;
      tags: [
        {
          id: string;
          type: string;
          attributes: {
            name: {
              property1: string;
              property2: string;
            };
            description: {
              property1: string;
              property2: string;
            };
            group: string;
            version: number;
          };
          relationships: [
            {
              id: string;
              type: string;
              related: string;
              attributes: {};
            },
          ];
        },
      ];
      state: string;
      version: 1;
      createdAt: string;
      updatedAt: string;
    };
    relationships: [
      {
        id: string;
        type: string;
        related: string;
        attributes: {};
      },
    ];
  };
};
