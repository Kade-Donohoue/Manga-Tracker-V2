import { createJobLogger, match, nameList, pickMetadata, titleList, trackerIds } from '../util';
import { createSiteWorker } from '../jobs';
import { isCoverCheckDue } from '../hashing';
import { settings, siteSettings } from '../settings';
import sharp from 'sharp';
import { getBrowser } from '../browser';
import { CheckResult, fetchData, SiteQueue } from '../types';
import { Queue, Worker, Job } from 'bullmq';
import { connection } from '../redis';
import { createLogger } from '../logger';

const log = createLogger('mangadotnet');

const MangaDotNet = 'MangaDotNet-site';
const SITE_KEY = 'mangadotnet';
const ENABLED = siteSettings(SITE_KEY).enabled;

export const mangaDotNetQueue = new Queue(MangaDotNet, {
  connection,
});

function check(url: string): CheckResult {
  let u: URL;

  try {
    u = new URL(url);
  } catch {
    return { ok: false, stage: 0, reason: 'Invalid URL' };
  }

  if (!u.hostname.includes('mangadot.net')) {
    return { ok: false, stage: 1, reason: 'Hostname does not match mangadot.net' };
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

export const mangaDotNetSite: SiteQueue = {
  name: MangaDotNet,
  enabled: ENABLED,
  check,
  queue: mangaDotNetQueue,
  start: start,
};

let worker: Worker | null = null;
async function start() {
  if (worker) return;

  worker = createSiteWorker(
    MangaDotNet,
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

  // mangadot.net is behind Cloudflare, which rejects Node's fetch (403). Load the site in the
  // browser once to pass the check, then make every API call from that page.
  const browser = await getBrowser();
  const page = await browser.newPage();

  /** GET from the page; resolves { ok, status, json } (json is null for a non-JSON body). */
  const pageFetch = (path: string) =>
    page.evaluate(async (path) => {
      const res = await fetch(path, { headers: { accept: 'application/json' } });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { ok: res.ok, status: res.status, json, text: res.ok ? '' : text.slice(0, 300) };
    }, path);

  /** Downloads an image through the page (same Cloudflare clearance). */
  const pageFetchImage = async (path: string) => {
    const base64 = await page.evaluate(async (path) => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(`Image request failed: ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }, path);
    return Buffer.from(base64, 'base64');
  };

  try {
    jobLog('Pulling Chapter Data!');

    const chapterId = (url.match(/\/chapter\/([^/?#]+)/) || [, 'unknown'])[1];
    if (!chapterId)
      throw new Error('Manga: Unable to get Chapter ID. please unsure this url is valid!');

    jobLog(`Chapter ID: ${chapterId}`);

    // User uploads ("?source=user") live under /api/uploads, scanlator chapters under /api/chapters
    const isUserUpload = new URL(url).searchParams.get('source') === 'user';

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page
      .waitForFunction(() => !/just a moment/i.test(document.title), null, { timeout: 20000 })
      .catch(() => {
        throw new Error('Manga: Blocked by Cloudflare, please try again later!');
      });
    jobLog('Site loaded');

    const chapterRequest = await pageFetch(
      `/api/${isUserUpload ? 'uploads' : 'chapters'}/${chapterId}/images`
    );
    jobLog(`Chapter Data Fetched! (${chapterRequest.status})`);

    if (!chapterRequest.ok || !chapterRequest.json) {
      log.warn(`Could not fetch chapter data for ${url}: ${chapterRequest.status}`);
      throw new Error('Manga: Unable to fetch Current Chapter!');
    }
    const currChapData: ChapterResponse = chapterRequest.json;

    let mangaId = currChapData.manga?.id?.toString();
    if (!mangaId) throw new Error('Manga: Unable to get mangaId, ensure url is valid!');

    let language = currChapData.chapter?.language || 'en';

    const mangaOverviewRequest = await pageFetch(`/api/manga/${mangaId}`);
    if (!mangaOverviewRequest.ok || !mangaOverviewRequest.json)
      throw new Error('Manga: Unable to fetch Manga Overview!');

    const mangaOverviewData: MangaOverviewResponse = mangaOverviewRequest.json;

    jobLog(`Manga ID: ${mangaId}, Language: ${language}`);

    const chapterListRequest = await pageFetch(
      `/api/manga/${mangaId}/chapters/list?lang=${encodeURIComponent(language)}`
    );

    if (!chapterListRequest.ok || !Array.isArray(chapterListRequest.json))
      throw new Error('Manga: Unable to fetch chapter list!');

    jobLog('Data fetched, Proccessing!');

    const chapterData: ChapterListItem[] = chapterListRequest.json;

    let title = mangaOverviewData.manga?.title;
    // Filled in below, only when the cover is fetched; otherwise the stored values are kept.
    let authors: string[] = [];
    let description = '';

    if (language !== 'en') {
      jobLog('Not English Appending language');
      title = ` (${language}) ${title}`;
    }

    if (!title) throw new Error('Manga: Unable to get title!');

    const { slugList, chapterTextList, currentIndex } = dedupeChapters(
      chapterData,
      currChapData.chapter.id,
      isUserUpload
    );

    if (slugList.length == 0 || slugList.length != chapterTextList.length)
      throw new Error('Manga: Issue fetching Chapters');

    jobLog('Data Proccessed');

    await job.updateProgress(40);

    // maxSavedAt is when the cover was last checked; re-check it every COVER_CHECK_DAYS
    const coverCheckDue = isCoverCheckDue(maxSavedAt);

    let images: { image: Buffer<ArrayBufferLike>; index: number }[] = [];
    if (icon || coverCheckDue) {
      // A JSON-encoded array, e.g. '["Yoshihiro Togashi"]'
      authors = nameList(mangaOverviewData.manga?.authors);
      description = mangaOverviewData.manga?.description || '';
      jobLog('Fetching Image');

      const photo = mangaOverviewData.manga?.photo || currChapData.manga?.photo;
      log.debug('Cover URL:', photo);
      if (!photo) throw new Error('Manga: Unable to get cover image!');

      const iconBuffer = await pageFetchImage(photo);
      let resizedImage = await sharp(iconBuffer).resize(480, 720).toBuffer();

      images.push({ image: resizedImage, index: 0 });
    }
    jobLog('All Data fetch. processing data.');
    await job.updateProgress(90);

    if (currentIndex == -1 && !ignoreIndex) {
      throw new Error('Manga: unable to find current chapter. Please retry or contact Admin!');
    }

    jobLog('done');
    await job.updateProgress(100);
    return {
      mangaName: title,
      urlBase: 'https://mangadot.net/chapter/',
      slugList: slugList.join(','),
      chapterTextList: chapterTextList.join(','),
      currentIndex: currentIndex,
      images: images,
      specialFetchData: mangaId + `(${language})`,
      sourceId: mangaId + `(${language})`,
      authors,
      titles: titleList(title, mangaOverviewData.manga?.alt_titles ?? []),
      description: pickMetadata(description, job.data.description),
      source: 'mangaDotNet',
      externalIds: trackerIds({
        mal: mangaOverviewData.manga?.mal_id,
        al: mangaOverviewData.manga?.anilist_id,
        mu: mangaOverviewData.manga?.mangaupdates_id,
        md: mangaOverviewData.manga?.mangadex_id,
        mb: mangaOverviewData.manga?.mangabaka_id,
        kt: mangaOverviewData.manga?.kitsu_id,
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
  } finally {
    await page.close().catch(() => {});
  }

  function dedupeChapters(
    chapters: ChapterListItem[],
    currentChapterId: number,
    currentIsUser: boolean
  ): {
    slugList: string[];
    chapterTextList: number[];
    currentIndex: number;
  } {
    // Upload ids and chapter ids are separate sequences, so match on the source too
    const isCurrent = (chapter: ChapterListItem) =>
      chapter.id === currentChapterId && (chapter.source?.toLowerCase() === 'user') === currentIsUser;

    const deduped = new Map<string, ChapterListItem>();

    for (const chapter of chapters) {
      const key = `${chapter.volume_number ?? ''}:${chapter.chapter_number}`;
      const existing = deduped.get(key);

      // Keep the newest upload of each chapter, except always keep the one being read
      if (
        !existing ||
        (!isCurrent(existing) &&
          (isCurrent(chapter) || new Date(chapter.date_added) > new Date(existing.date_added)))
      ) {
        deduped.set(key, chapter);
      }
    }

    const result = [...deduped.values()];
    const currentIndex = result.findIndex(isCurrent);

    return {
      slugList: result.map(
        (chapter) => `${chapter.id}${chapter.source?.toLowerCase() === 'user' ? '?source=user' : ''}`
      ),
      chapterTextList: result.map((chapter) => chapter.chapter_number),
      currentIndex,
    };
  }
}

type ChapterResponse = {
  chapter: {
    id: number;
    manga_id: number;
    chapter_number: string;
    volume_number: number | null;
    chapter_title: string;
    language: string;
    group_id: number;
    status: string;
    rejection_reason: string | null;
    page_count: number;
    date_added: string;
    type: string;
    scanlator_name: string;
    torrent_job_id: number | null;
    uploader_id: string;
    country_of_origin: string;
    is_longstrip: boolean;
    groups: {
      id: number;
      name: string;
      slug: string;
      is_scanlator: boolean;
    }[];
  };

  manga: {
    id: number;
    title: string;
    photo: string;
    country_of_origin: string;
    is_longstrip: boolean;
  };

  images: {
    url: string;
    w: number;
    h: number;
    filename: string;
  }[];

  prev_chapter_id: number | null;
  next_chapter_id: number | null;
  prev_source: string | null;
  next_source: string | null;
  prev_volume_id: number | null;
  next_volume_id: number | null;
  type: string;
  volume_number: number | null;
  source: string;
};

type ChapterListItem = {
  id: number;
  chapter_number: number;
  volume_number: number | null;
  chapter_title: string;
  language: string;
  group_id: number;
  group_name: string;
  group_slug: string;
  group_is_scanlator: boolean;
  uploader_id: string;
  uploader_username: string;
  uploader_upload_status: string;
  date_added: string;
  page_count: number;
  source: string;
  scanlator_name: string;
  comment_count: number;
  groups: {
    id: number;
    name: string;
    slug: string;
    is_scanlator: boolean;
  }[];
};

type MangaOverviewResponse = {
  manga: {
    id: number;
    title: string;
    genres: string[];
    status: string;
    photo: string;
    date_added: string;
    description: string;
    hiatus: string;
    source_url: string;
    banner_image: string | null;
    is_adult: boolean;
    scanlation_group: string;
    is_blurworthy: boolean;
    mangaupdates_id: string;
    anilist_id: number;
    mangadex_id: string;
    mal_id: number;
    kitsu_id: number;
    mangabaka_id: number;
    anime_planet_id: string;
    shikimori_id: number;
    ann_id: number;
    chapter_count: number;
    latest_chapter_number: string;
    last_chapter_date: string;
    country_of_origin: string;
    tracked_count: number;
    authors: string;
    artists: string;
    year: number;
    content_rating: string;
    rating: string;
    is_hot: boolean;
    is_popular: boolean;
    view_count: number;
    avg_rating: number;
    rating_count: number;
    comment_count: number;
    alt_titles: string[];
    update_day: string | null;
    is_longstrip: boolean | null;
    tags: {
      category: string;
      is_adult: boolean;
      tags: {
        name: string;
        weight: string;
        is_adult: boolean;
      }[];
    }[];
    review_count: number;
  };

  total_chapters: number;
  latest_chapter_number: number;
  first_chapter_id: number;
  first_chapter_source: string;
  status_text: string;
  date_added_formatted: string;
};
