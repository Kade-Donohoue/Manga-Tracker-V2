import { Job } from 'bullmq';

export type fetchData = {
  mangaName: string;
  urlBase: string;
  slugList: string;
  chapterTextList: string;
  currentIndex: number;
  images: { image: Buffer<ArrayBufferLike>; index: number }[];
  specialFetchData: any;
  sourceId: string;
  /** Author names; [] when not read this run (the server keeps the stored list). */
  authors: string[];
  /** Every title, main one first; [] when not read this run (the server keeps the stored list). */
  titles: string[];
  description: string;
  source: string;
  /**
   * Tracker IDs (mal, al, mu, md, mb, kt) from the site's tracker links; {} or missing when the
   * site has none or they weren't read this run (the website keeps the stored ones).
   */
  externalIds?: Record<string, string>;
  /**
   * Set by scrapers that work out the change without the stored list (Comix fast paths), with
   * slugList/chapterTextList left empty: nothing new, or chapters to append to the stored list.
   */
  chapterResult?: { kind: 'unchanged' } | { kind: 'append'; slugs: string[]; texts: string[] };
  /** The stored chapter list is now known to be current (sets chaptersCheckedAt) */
  chaptersChecked?: boolean;
};

export type autoUpdateJobData = {
  type: string;
  url: string;
  getIcon: boolean;
  update: boolean;
  /** When the cover was last checked (or saved); the scrapers fetch it once that's old enough */
  maxSavedAt: string;
  mangaId: string;
  mangaName: string;
  specialFetchData: any;
  /** Length and hash of the stored chapter list; the list itself never leaves the website */
  chapterCount: number;
  chapterHash: string | null;
  /** Stored covers as "index:hash" pairs (see hashing.ts) */
  coverHashes: string | null;
  /** Comix only: end of the stored lists (see storedTail) and when the list was last confirmed */
  slugTail?: string | null;
  textTail?: string | null;
  chaptersCheckedAt?: string | null;
};

export type updateWebsiteJob = Job<autoUpdateJobData, fetchData>;

// export type dataType = {
//   type: string;
//   url: string;
//   mangaId: string;
//   getIcon: boolean;
//   update: boolean;
//   length: number;
//   oldSlugList: string;
//   batchId: number;
//   specialFetchData: any;
// };

export type updateCollector = {
  batchId: number;
  batchData: {
    completedCount: number;
    failedCount: number;
    newChapterCount: number;
    batchLength: number;
    newData: {
      mangaName: string;
      urlBase: string;
      slugList: string;
      chapterTextList: string;
      currentIndex: number;
      images: { image: Buffer<ArrayBufferLike>; index: number }[];
      mangaId: string;
      newChapterCount: number;
      specialFetchData: any;
      sourceId: string;
      authors: string[];
      titles: string[];
      description: string;
    }[];
  };
};

export const getOpts = {
  schema: {
    querystring: {
      type: 'object',
      properties: {
        urls: { type: 'array' },
      },
      required: ['urls'],
    },
  },
};

export const checkOpts = {
  schema: {
    querystring: {
      type: 'object',
      properties: {
        batchId: { type: 'string' },
      },
      required: ['batchId'],
    },
  },
};

export interface SiteQueue {
  name: string;
  enabled: boolean;
  check(url: string): CheckResult;
  queue: import('bullmq').Queue;
  start: () => void;
}

export type CheckResult =
  | { ok: true; stage: number }
  | { ok: false; stage: number; reason: string };

/** One manga from getAllManga?compact=1 */
export type oldMangaData = {
  mangaId: string;
  mangaName: string;
  urlBase: string;
  firstSlug: string;
  chapterCount: number;
  chapterHash: string | null;
  maxSavedAt: string | null;
  maxCoverIndex: number | null;
  coverCheckedAt: string | null;
  coverHashes: string | null;
  chaptersCheckedAt: string | null;
  /** Comix only (see storedTail) */
  slugTail: string | null;
  textTail: string | null;
  specialFetchData: any;
};

export type MangaQueueInsertResult = {
  batchId: string;
  enqueued: { fetchId: string; url: string }[];
  rejected: siteReject[];
};

export type siteReject = { reason: string; url: string };

export type SiteResolveResult =
  | { ok: true; site: SiteQueue }
  | { ok: false; error: { url: string; reason: string } };

export type PendingSave = {
  fetchId: string;
  data: Omit<fetchData, 'images'>;
  images: fetchData['images'];
};
