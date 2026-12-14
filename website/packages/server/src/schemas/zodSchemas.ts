import { z } from 'zod';

export const updateUserCategoriesSchema = z.object({
  newCatList: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      color: z.string().default('#fff'),
      stats: z.boolean().default(true),
      public: z.boolean().default(false),
      position: z.number().int().min(0),
    })
  ),
});

export const updateMangaIndexSchema = z.object({
  mangaId: z.string().min(1),
  newIndex: z.number().int().nonnegative(),
});

/** Chapter progress from the site or extension; the extension also sends how long the read took. */
export const updateCurrentIndexSchema = updateMangaIndexSchema.extend({
  // ms between opening the chapter and reaching its end. Never rejected here: a bad value
  // mustn't block the progress save, so the route just skips recording it.
  timeSpent: z.number().nonnegative().optional(),
});

export const userStatsRequestSchema = z.object({
  /** The reader's `Date.getTimezoneOffset()` in minutes, so days follow their local midnight. */
  tzOffset: z
    .number()
    .int()
    .min(-14 * 60)
    .max(14 * 60)
    .default(0),
});

export const updateMangaTitleSchema = z.object({
  mangaId: z.string().min(1),
  newTitle: z.string().min(1),
});

export const updateMangaCategorySchema = z.object({
  mangaId: z.string().min(1),
  newCat: z.string().min(1),
});

export const updateMangaTimeSchema = z.object({
  mangaId: z.string().min(1),
  newTime: z.number().int().min(0),
});

/** The extension asks for a manga's chapter list to be re-scraped (a finished chapter isn't in it) */
export const refreshChaptersSchema = z.object({
  mangaId: z.string().min(1).max(64),
});

export const sendFriendRequestSchema = z.object({
  userName: z.string(),
});

export const updateRequestStatusSchema = z.object({
  requestId: z.number(),
  status: z.enum(['declined', 'accepted']),
});

export const recomendMangaSchema = z.object({
  mangaId: z.uuid(),
  friendId: z.string(),
});

export const getFriendDetailsSchema = z.object({
  friendId: z.string(),
  /** Viewer's `Date.getTimezoneOffset()`: the friend's streak days use the viewer's midnight. */
  tzOffset: z
    .number()
    .int()
    .min(-14 * 60)
    .max(14 * 60)
    .default(0),
});

export const getUserIdSchema = z.object({
  userName: z.string().min(1),
});

export const updateFriendStatusSchema = z.object({
  requestId: z.number(),
  newStatus: z.enum(['pending', 'accepted', 'declined']),
});

export const updateRecomendedStatusSchema = z.object({
  requestId: z.number(),
  newStatus: z.enum(['pending', 'accepted', 'declined', 'ignored', 'canceled']),
});

export const friendBasicSchema = z.object({
  requestId: z.number(),
});

const friendRecomendationsSchema = z
  .object({
    id: z.number(),
    mangaName: z.string().min(1),
    status: z.string(),
    mangaId: z.uuid(),
    urlBase: z.string(),
    slugList: z
      .union([z.string(), z.array(z.string())])
      .transform((val) => (typeof val === 'string' ? val.split(',') : val)),
    chapterTextList: z
      .union([z.string(), z.array(z.string())])
      .transform((val) => (typeof val === 'string' ? val.split(',') : val)),
  })
  .array();

export const friendDetailsSchema = z.object({
  recomendations: z.object({
    received: friendRecomendationsSchema,
    sent: friendRecomendationsSchema,
  }),
  stats: z.object({
    readChapters: z.number(),
    trackedChapters: z.number(),
    readThisMonth: z.number(),
    averagePerDay: z.number(),
  }),
});

export const addMangaSchema = z.object({
  urls: z.array(z.coerce.string()).min(1),
  userCat: z.coerce.string().min(1),
  /**
   * Switching sources: the manga the user tracks now. The added one replaces it in their list
   * (keeping its category, title and history) instead of being added beside it. One URL only.
   */
  switchFrom: z.uuid().optional(),
});

export const addStatusSchema = z.object({
  batchId: z.coerce.string().min(1),
  fetchIds: z.array(z.coerce.string()).min(1),
});

export const addRecomendedSchema = z.object({
  mangaId: z.uuid(),
  index: z.number(),
  currentChap: z.union([z.string(), z.number()]),
  userCat: z.string(),
});

export const addUserRequestSchema = z
  .object({
    mangaIds: z.array(z.uuid()).min(1),
    type: z.enum(['altStats', 'updateCoverImage', 'fullUpdate', 'linkSites']),
    /** The reason for the request */
    notes: z.string().trim().max(500).optional(),
    chapterUrl: z
      .url({ protocol: /^https?$/ })
      .max(500)
      .optional(),
  })
  .refine((r) => r.type !== 'linkSites' || r.chapterUrl, {
    message: 'Give a chapter link from the other site to link with',
    path: ['chapterUrl'],
  });

const newMangaData = z.object({
  mangaName: z.string().min(1),
  urlBase: z.string(),
  slugList: z.string(),
  /** saveManga turns '-' into '.' (and then drops chapterHash, which no longer matches). */
  chapterTextList: z.string(),
  /** Hash of slugList + chapterTextList from the scraping server (see mangaData.chapterHash). */
  chapterHash: z.string().max(64).optional(),
  currentIndex: z.coerce.number(),
  specialFetchData: z.any().nullable(),
  sourceId: z.string().min(1),
  /** Author names. Older scrapers send `author` (one string) instead. */
  authors: z.array(z.string()).optional(),
  author: z.string().optional(),
  /** Every known title, main one first. */
  titles: z.array(z.string()).optional(),
  /** Tracker IDs (MyAnimeList, AniList, ...) by site key; missing or empty keeps what's stored. */
  externalIds: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  description: z.string().default('Unknown'),
  source: z.string().min(1),
});

export const newMangaSchama = z.object({
  fetchId: z.string(),
  newMangaData: newMangaData,
});

export const saveImageSchema = z.object({
  img: z.any(),
  index: z.number(),
  mangaId: z.uuid(),
  /** Perceptual hash of the image, so later checks can tell a changed cover from the same one */
  hash: z.string().max(64).optional(),
});

/**
 * How an update's chapter list relates to the stored one. The scraping server works this out by
 * comparing hashes, so the stored list never has to be downloaded:
 * - unchanged: same list; nothing sent.
 * - append: the stored list followed by new chapters; only the new ones are sent. Applied only
 *   while the stored hash is still `baseHash`.
 * - full: anything else (reorders, removed chapters, re-ids, refetches); the whole list is sent.
 */
export const chapterUpdate = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('unchanged') }),
  z.object({
    mode: z.literal('append'),
    baseHash: z.string().min(1).max(64),
    hash: z.string().min(1).max(64),
    slugs: z.string().min(1),
    texts: z.string(),
  }),
  z.object({
    mode: z.literal('full'),
    /** null when the sender doesn't hash (older scraping servers) */
    hash: z.string().max(64).nullable(),
    slugList: z.string(),
    chapterTextList: z.string(),
  }),
]);

export type ChapterUpdate = z.infer<typeof chapterUpdate>;

export const updateData = z.array(
  z.object({
    mangaName: z.string().min(1),
    mangaId: z.uuid(),
    urlBase: z.string(),
    chapters: chapterUpdate.optional(),
    /** @deprecated Older scraping servers send the full lists here instead of `chapters`. */
    slugList: z.string().optional(),
    /** @deprecated See slugList. */
    chapterTextList: z.string().optional(),
    /**
     * New chapters since the stored list. Optional for a 'full' update, where the server works it
     * out from the stored list.
     */
    newChapterCount: z.coerce.number().optional(),
    currentIndex: z.coerce.string(),
    specialFetchData: z.any().nullable(),
    sourceId: z.string().min(1),
    source: z.string().min(1),
    /**
     * Only re-scraped alongside the cover; empty or missing means "keep what's stored". Older
     * scrapers send `author` (one string) instead of `authors`.
     */
    authors: z.array(z.string()).optional(),
    author: z.string().optional(),
    /** Every known title, main one first; empty or missing means "keep what's stored". */
    titles: z.array(z.string()).optional(),
    /** Tracker IDs (MyAnimeList, AniList, ...) by site key; missing or empty keeps what's stored. */
    externalIds: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    description: z.string().optional().default(''),
    /** The site's cover was checked this run (sets coverCheckedAt). */
    coverChecked: z.boolean().optional(),
  })
);

export type UpdateData = z.infer<typeof updateData>[number];

export const updateDataSchema = z.object({
  newData: updateData,
  /**
   * Manga whose chapter list the scraper confirmed current this run (sets chaptersCheckedAt),
   * including ones not in newData because nothing changed.
   */
  chaptersChecked: z.array(z.uuid()).optional().default([]),
  updateStaticValues: z.boolean().optional().default(false),
});

export const refetchMangaSchema = z.object({
  mangaId: z.uuid(),
  /** Any chapter URL of the manga; the scraper gets everything else from it */
  url: z
    .url({ protocol: /^https?$/ })
    .trim()
    .max(500),
  /** Scrape without saving; check with /refetchPreview, save with /refetchApply */
  preview: z.boolean().optional(),
});

export const isTrackingMangaSchema = z.object({
  sourceId: z.string().min(1),
});

/** What to do about an add of a series the user already reads on another site */
export const resolveDuplicateSchema = z.object({
  /** The manga just added */
  newMangaId: z.uuid(),
  /** The one they already had */
  oldMangaId: z.uuid(),
  /** stay: drop the new one. move: switch to the new one. report: not the same series; keep both */
  choice: z.enum(['stay', 'move', 'report']),
  /** For a report */
  note: z.string().trim().max(500).optional(),
});

export const linkedSourcesSchema = z.object({ mangaId: z.uuid() });

export const userCoverSchema = z.object({
  mangaId: z.string().min(1),
  /** -1: the default (the newest cover of the manga itself) */
  newIndex: z.number().int().min(-1),
  /** Whose covers newIndex counts in: the manga or one linked to it (default: the manga) */
  coverMangaId: z.string().min(1).optional(),
});

export const switchSourceSchema = z.object({
  /** The manga the user tracks now */
  fromMangaId: z.uuid(),
  /** Another entry of the same series (see /data/pull/linkedSources) */
  toMangaId: z.uuid(),
});

/** Admin: start an auto update now (Kumo's POST /autoUpdate; every option is optional) */
export const startAutoUpdateSchema = z.object({
  covers: z.boolean().optional(),
  fullChapterLists: z.boolean().optional(),
  resendChapters: z.boolean().optional(),
  sendUnchanged: z.boolean().optional(),
  updateSourceIds: z.boolean().optional(),
  sites: z.array(z.string().min(1)).max(50).optional(),
});

/** Why a chapter didn't save (matches the extension's shared/trackingIssues.ts) */
export const TRACKING_ISSUE_REASONS = [
  'chapter_not_in_list',
  'progress_rejected',
  'save_failed',
  'tracking_check_failed',
  'no_source_id',
  'tracker_not_found',
  'server_unreachable',
] as const;

const shortText = (max: number) => z.string().max(max).nullish();

export const trackingIssueReportSchema = z.object({
  reason: z.enum(TRACKING_ISSUE_REASONS),
  site: z.string().min(1).max(40),
  sourceId: shortText(200),
  chapterId: shortText(200),
  chapterNumber: z.number().finite().nullish(),
  url: shortText(1000),
  /** Flat reason-specific context; capped so a report stays small */
  details: z
    .record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))
    .refine((d) => Object.keys(d).length <= 20, 'Too many details')
    .nullish(),
  /** ms since epoch, in the extension */
  at: z.number().int().positive(),
  version: shortText(40),
});

export const trackingIssuesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  reason: z.enum(TRACKING_ISSUE_REASONS).optional(),
  site: z.string().max(40).optional(),
  userId: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
