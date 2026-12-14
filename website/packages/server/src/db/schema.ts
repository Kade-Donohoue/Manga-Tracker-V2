import { relations, sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  real,
  primaryKey,
  foreignKey,
  unique,
  customType,
  index,
} from 'drizzle-orm/sqlite-core';

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .$defaultFn(() => false)
    .notNull(),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .$defaultFn(() => /* @__PURE__ */ new Date())
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .$defaultFn(() => /* @__PURE__ */ new Date())
    .notNull(),
  isAnonymous: integer('is_anonymous', { mode: 'boolean' }),
  role: text('role').notNull().default('user'),
  banned: integer('banned', { mode: 'boolean' }),
  banReason: text('banReason'),
  banExpires: integer('banExpires', { mode: 'timestamp' }),
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  timezone: text('timezone'),
  city: text('city'),
  country: text('country'),
  region: text('region'),
  regionCode: text('region_code'),
  colo: text('colo'),
  latitude: text('latitude'),
  longitude: text('longitude'),
  impersonatedBy: text('impersonatedBy'),
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(
    () => /* @__PURE__ */ new Date()
  ),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(
    () => /* @__PURE__ */ new Date()
  ),
});

export const friends = sqliteTable(
  'friends',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    senderId: text('senderId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    receiverId: text('receiverId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: text('status', {
      enum: ['pending', 'accepted', 'declined'],
    })
      .default('pending')
      .notNull(),
    sentAt: text('sentAt')
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    respondedAt: text('respondedAt'),
  },
  (table) => [unique('friends_unique').on(table.senderId, table.receiverId)]
);

export const userData = sqliteTable(
  'userData',
  {
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mangaId: text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId, { onDelete: 'no action' }),
    userTitle: text('userTitle'),
    currentIndex: integer('currentIndex').notNull(),
    currentChap: text('currentChap').notNull(),
    userCat: text('userCat').notNull(),
    interactTime: integer('interactTime').notNull(),
    addedAt: integer('addedAt')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    userCoverIndex: integer('userCoverIndex').notNull().default(-1),
    /**
     * Whose covers userCoverIndex counts in: another site's entry of the same series (see
     * src/lib/mangaLinks.ts), so a reader can pick from a site with more covers. Null: this
     * manga's own. No foreign key: the admin merge, the only place a manga is deleted, resets it.
     */
    userCoverMangaId: text('userCoverMangaId'),
  },
  (table) => [primaryKey({ columns: [table.userID, table.mangaId] })]
);

export const mangaData = sqliteTable(
  'mangaData',
  {
    mangaId: text('mangaId').primaryKey(),
    mangaName: text('mangaName').notNull(),
    urlBase: text('urlBase').notNull(),
    source: text('source').notNull().default('Temp'),
    /**
     * Shared by every entry of the same series on different sites (see src/lib/mangaLinks.ts).
     * NULL = not linked to anything.
     */
    mangaGroupId: text('mangaGroupId'),
    /**
     * An admin set this manga's group by hand (linked or unlinked it); automatic linking leaves
     * its group alone.
     */
    linkLocked: integer('linkLocked', { mode: 'boolean' }).notNull().default(false),
    slugList: text('slugList').notNull(),
    chapterTextList: text('chapterTextList').notNull(),
    latestChapterText: real('latestChapterText').notNull(),
    updateTime: text('updateTime').notNull(),
    useAltStatCalc: integer('useAltStatCalc', { mode: 'boolean' }).notNull().default(false),
    specialFetchData: text('specialFetchData'),
    sourceId: text('sourceId').unique(),
    description: text('description').notNull().default(''),
    /** @deprecated Replaced by `authors`; no longer read or written. Drop in a later migration. */
    author: text('author').notNull().default('Unknown Author'),
    /** JSON array of author names; '[]' until scraped. */
    authors: text('authors').notNull().default('[]'),
    /** JSON array of every known title. The first one is the main title and matches mangaName. */
    titles: text('titles').notNull().default('[]'),
    /**
     * Hash of the chapter list (slugList + chapterTextList), computed by the scraping server.
     * Lets it check a fresh scrape against the stored list without downloading it. NULL = unknown;
     * the next update then sends the full list and fills it in.
     */
    chapterHash: text('chapterHash'),
    /** When the scraping server last checked the site's cover for changes (see coverImages.hash). */
    coverCheckedAt: text('coverCheckedAt'),
    /**
     * When the scraping server last confirmed the stored chapter list is current. Comix compares
     * the site's "last chapter uploaded" time against it to skip walking an unchanged list.
     */
    chaptersCheckedAt: text('chaptersCheckedAt'),
  },
  // (table) => [unique('mangaData_Unique').on(table.sourceId, table.source)] // got tired fighting migration will get working later... maybe
  (table) => [index('mangaData_group_idx').on(table.mangaGroupId)]
);

/**
 * IDs of a manga on tracker sites (MyAnimeList, AniList, MangaUpdates, ...), as reported by the
 * site it was scraped from. Entries on different sites that share one are the same series (see
 * src/lib/mangaLinks.ts). Keys are listed in EXTERNAL_ID_SITES (src/lib/externalIds.ts).
 */
export const mangaExternalIds = sqliteTable(
  'mangaExternalIds',
  {
    mangaId: text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId, { onDelete: 'cascade' }),
    site: text('site').notNull(),
    externalId: text('externalId').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.site] }),
    index('mangaExternalIds_lookup_idx').on(t.site, t.externalId),
  ]
);

export const userCategories = sqliteTable(
  'userCategories',
  {
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    value: text('value').notNull(),
    color: text('color').notNull(),
    stats: integer('stats', { mode: 'boolean' }).notNull().default(true),
    public: integer('public', { mode: 'boolean' }).notNull().default(false),
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userID, table.value] })]
);

export const coverImages = sqliteTable(
  'coverImages',
  (t) => ({
    id: t.integer('id').primaryKey({ autoIncrement: true }),
    mangaId: t
      .text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId, { onDelete: 'cascade' }),
    coverIndex: t.integer('coverIndex').notNull(),
    savedAt: t
      .text('savedAt')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    /** Perceptual hash of the image (from the scraping server); NULL for covers saved before it. */
    hash: t.text('hash'),
  }),
  (table) => [
    unique('coverImage_Unique').on(table.mangaId, table.coverIndex),
    index('coverImage_SavedAt_Index').on(table.savedAt, table.mangaId, table.coverIndex),
  ]
);

export const userStats = sqliteTable('userStats', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type', {
    enum: ['chapsRead', 'newManga'],
  }).notNull(),
  timestamp: text('timestamp')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  mangaId: text('mangaId')
    .notNull()
    .references(() => mangaData.mangaId),
  userID: text('userID')
    .notNull()
    .references(() => user.id),
  value: real('value').notNull(),
});

/**
 * One row per chapter finished in the extension, with how long the reader spent on it.
 * `timeSpent` is stored raw (ms); outliers such as a tab left open are filtered when stats are
 * computed (see `getReadingTimeStats`), so the rule can change without losing history.
 */
export const readingTimes = sqliteTable(
  'readingTimes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mangaId: text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId),
    chapterIndex: integer('chapterIndex').notNull(),
    timeSpent: integer('timeSpent').notNull(),
    timestamp: text('timestamp')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [index('readingTimes_user_time_idx').on(t.userID, t.timestamp)]
);

export const mangaStats = sqliteTable('mangaStats', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type', {
    enum: ['chapCount', 'mangaCount'],
  }).notNull(),
  timestamp: text('timestamp')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  mangaId: text('mangaId'),
  value: real('value').notNull(),
});

export const recommendations = sqliteTable(
  'recommendations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    recommenderId: text('recommenderId')
      .notNull()
      .references(() => user.id),
    mangaId: text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId),
    receiverId: text('receiverId')
      .notNull()
      .references(() => user.id),
    message: text('message'),
    status: text('status').notNull().default('pending'),
    createdAt: text('createdAt')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [unique('recommend_Unique').on(table.recommenderId, table.receiverId, table.mangaId)]
);

export const userRequests = sqliteTable(
  'userRequests',
  {
    requestID: text('requestID'),
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mangaId: text('mangaId')
      .notNull()
      .references(() => mangaData.mangaId),
    type: text('type', {
      // linkSites: chapterUrl is the same series on another site, to link it with.
      // unlinkSites: chapterUrl is an entry this one was linked with by mistake.
      enum: ['altStats', 'updateCoverImage', 'fullUpdate', 'linkSites', 'unlinkSites'],
    }).notNull(),
    /**
     * A chapter URL the user gave: the manga's new link (fullUpdate), or the other site's entry
     * (linkSites, unlinkSites)
     */
    chapterUrl: text('chapterUrl'),
    submittedTime: integer('submittedTime').notNull(),
    completedTime: integer('completedTime'),
    status: text('status', {
      enum: ['pending', 'inProgress', 'completed', 'denied'],
    }).notNull(),
    notes: text('notes'),
    /** Refetch job started when an admin approved the request (while status is inProgress) */
    jobId: text('jobId'),
    /** What approving did, or why it failed; shown to admins */
    resultMessage: text('resultMessage'),
  },
  (table) => [primaryKey({ columns: [table.userID, table.requestID] })]
);

/**
 * Reports from the browser extension of chapters that didn't save, or tracking that couldn't
 * start (reason list: TRACKING_ISSUE_REASONS in schemas/zodSchemas.ts). Shown on the admin page;
 * the daily cron deletes them after TRACKING_ISSUE_RETENTION_DAYS.
 */
export const trackingIssues = sqliteTable(
  'trackingIssues',
  {
    id: text('id').primaryKey(),
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    /** Extension adapter site name (mangafire, mangaDotNet, ...) */
    site: text('site').notNull(),
    /** mangaData.sourceId when known; not a foreign key, as it may not be in the database */
    sourceId: text('sourceId'),
    chapterId: text('chapterId'),
    chapterNumber: real('chapterNumber'),
    url: text('url'),
    /** JSON object of reason-specific context (list sizes, indexes, error text) */
    details: text('details'),
    extensionVersion: text('extensionVersion'),
    /** When it happened in the extension (ms) */
    occurredAt: integer('occurredAt').notNull(),
    /** When the server received it (ms) */
    receivedAt: integer('receivedAt').notNull(),
  },
  (table) => [
    index('trackingIssues_receivedAt').on(table.receivedAt),
    index('trackingIssues_user_receivedAt').on(table.userID, table.receivedAt),
  ]
);

export const apikey = sqliteTable('apikey', {
  id: text('id').primaryKey(),
  configId: text('config_id').notNull().default('default'),
  name: text('name'),
  start: text('start'),
  prefix: text('prefix'),
  key: text('key').notNull(),
  referenceId: text('referenceId').notNull(),
  refillInterval: integer('refillInterval'), // ms
  refillAmount: integer('refillAmount'),
  lastRefillAt: integer('lastRefillAt', { mode: 'timestamp_ms' }),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  rateLimitEnabled: integer('rateLimitEnabled', { mode: 'boolean' }).notNull().default(false),
  rateLimitTimeWindow: integer('rateLimitTimeWindow'), // ms
  rateLimitMax: integer('rateLimitMax'),
  requestCount: integer('requestCount').default(0),
  remaining: integer('remaining'),
  lastRequest: integer('lastRequest', { mode: 'timestamp_ms' }),
  expiresAt: integer('expiresAt', { mode: 'timestamp_ms' }),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),

  updatedAt: integer('updatedAt', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),

  permissions: text('permissions'),
  metadata: text('metadata').$type<Record<string, any> | null>(),
});

export const dailyUserStats = sqliteTable(
  'dailyUserStats',
  {
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    date: text('date').notNull(), // YYYY-MM-DD
    totalCurrentChapters: real('totalCurrentChapters').notNull(),
    totalLatestChapters: real('totalLatestChapters').notNull(),
    backlog: real('backlog').notNull(), // latest - current
    pastMonthReads: real('pastMonthReads').notNull(),
    updatedAt: text('updatedAt')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [primaryKey({ columns: [t.userID, t.date] })]
);

export const globalDailyStats = sqliteTable(
  'globalDailyStats',
  {
    date: text('date').notNull(),
    mangaTracked: integer('mangaTracked').notNull(),
    newChapters30: integer('newChapters30').notNull(),
    newManga30: integer('newManga30').notNull(),
    totalChaptersTracked: integer('totalChaptersTracked').notNull(),
    totalChaptersRead: integer('totalChaptersRead').notNull(),
    updatedAt: text('updatedAt').default(sql`CURRENT_TIMESTAMP`),
    chaptersRead30: integer('chaptersRead30').notNull(),
  },
  (t) => [primaryKey({ columns: [t.date] })]
);

const customJsonb = <TData>(name: string) =>
  customType<{ data: TData; driverData: string }>({
    dataType() {
      return 'jsonb';
    },
    toDriver(value: TData): string {
      return JSON.stringify(value);
    },
    fromDriver(value) {
      return JSON.parse(value);
    },
  })(name);

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id').notNull(),
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    expirationTime: integer('expirationTime'),
    keys: customJsonb<{
      auth: string;
      p256dh: string;
    }>('keys').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userID, t.id] })]
);

/**
 * When each area of a user's data last changed (ms since epoch), so open clients can poll
 * GET /api/sync and refetch only what changed. Written by bumpSync (src/lib/sync.ts).
 */
export const userSync = sqliteTable(
  'userSync',
  {
    userID: text('userID')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: ['manga', 'categories', 'friends'] }).notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userID, t.scope] })]
);

//--------------------------
// Relations Between Tables
//--------------------------

export const userDataRelations = relations(userData, ({ one, many }) => ({
  user: one(user, {
    fields: [userData.userID],
    references: [user.id],
  }),
  manga: one(mangaData, {
    fields: [userData.mangaId],
    references: [mangaData.mangaId],
  }),
  categories: one(userCategories, {
    fields: [userData.userCat],
    references: [userCategories.value],
  }),
  // friends: one()
}));

export const mangaDataRelations = relations(mangaData, ({ many }) => ({
  coverImages: many(coverImages),
}));

export const mangaCoverRelations = relations(coverImages, ({ one }) => ({
  mangaData: one(mangaData, {
    fields: [coverImages.mangaId],
    references: [mangaData.mangaId],
  }),
}));

export const friendsRelations = relations(friends, ({ one }) => ({
  sender: one(user, {
    fields: [friends.senderId],
    references: [user.id],
  }),
  receiver: one(user, {
    fields: [friends.receiverId],
    references: [user.id],
  }),
}));

export const userCategoriesRelations = relations(userCategories, ({ one }) => ({
  user: one(user, {
    fields: [userCategories.userID],
    references: [user.id],
  }),
}));

export const usersRelations = relations(user, ({ many }) => ({
  categories: many(userCategories),
  sentFriends: many(friends, {
    relationName: 'sender',
  }),
  receivedFriends: many(friends, {
    relationName: 'receiver',
  }),
}));
