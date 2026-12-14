import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { configureLogging, createLogger, type LogLevel } from './logger';
import { parseJsonc } from './jsonc';
import { getNextMillis } from 'bullmq';

/**
 * config.jsonc next to package.json (this file runs from dist/). An older config.json is still
 * read when there's no config.jsonc. A missing file means all defaults.
 */
const CONFIG_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.jsonc');
const LEGACY_CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
let configNote: string | null = null;

function loadConfig(): unknown {
  const file = existsSync(CONFIG_PATH) ? CONFIG_PATH : existsSync(LEGACY_CONFIG_PATH) ? LEGACY_CONFIG_PATH : null;
  if (!file) {
    configNote = 'No config.jsonc found; using defaults (copy config.example.jsonc to config.jsonc)';
    return {};
  }
  if (file === LEGACY_CONFIG_PATH) configNote = 'Reading config.json; rename it to config.jsonc';
  try {
    return parseJsonc(readFileSync(file, 'utf8'));
  } catch (err) {
    // Logging isn't configured yet, and nothing can run with a broken config
    console.error(`Could not parse ${path.basename(file)}: ${(err as Error).message}`);
    process.exit(1);
  }
}

const config = loadConfig();

/**
 * Every setting the server reads, with its default. config.jsonc only needs the values that
 * differ; anything missing falls back to these. CONFIG.md describes each one.
 */
const defaults = {
  /** This server's HTTP API, called by the website */
  server: {
    port: 80,
    /**
     * Interface to listen on. "0.0.0.0" = all; "127.0.0.1" = this machine only (use this when the
     * website reaches the server through a Cloudflare Tunnel running on the same machine).
     */
    host: '0.0.0.0',
    /**
     * Bearer token the website must send (its SERVER_PASSWORD). The KUMO_PASSWORD
     * environment variable, when set, takes precedence over config.jsonc.
     */
    password: '',
    /**
     * Also require a valid Cloudflare Access JWT (Cf-Access-Jwt-Assertion header) on every request.
     * Set both to enable: teamDomain like "myteam.cloudflareaccess.com", audience = the Access
     * application's AUD tag.
     */
    cloudflareAccess: {
      teamDomain: '',
      audience: '',
    },
  },
  /** The website's server (Cloudflare Worker) this server reports to */
  website: {
    url: '',
    /** API key of an admin account, sent as x-api-key */
    apiKey: '',
    gzipUpdateBody: false,
  },
  redis: {
    host: '127.0.0.1',
    port: 6379,
    /** Empty for a Redis without a password */
    password: '',
  },
  queue: {
    /** Empty the site and auto-update queues on startup */
    clearAtStart: true,
    keepCompletedUserJobs: 1000,
    keepFailedUserJobs: 5000,
    /** Auto-update runs and admin refetches kept, completed and failed each (they hold the scraped results, covers included) */
    keepUpdateRuns: 12,
    /** User-add batches kept, completed and failed each */
    keepUserBatches: 200,
  },
  browser: {
    headless: true,
  },
  logging: {
    /** error, warn, info or debug: messages below this aren't printed */
    level: 'info' as LogLevel,
    timestamps: true,
  },
  notifications: {
    webhookUrls: [] as string[],
    updateSuccess: false,
    updateFailure: true,
    mangaListFetchFailure: true,
  },
  /** Per-site scraper settings; see siteSettings() and SITE_DEFAULTS */
  sites: {} as Record<string, Partial<SiteSettings>>,
  autoUpdate: {
    runAtStart: true,
    /** Repeat every intervalMs; false = only at startup (if runAtStart) */
    repeat: true,
    intervalMs: 7_200_000,
    /**
     * When runs start, as a cron pattern with seconds ("0 0 *\/2 * * *" = every 2 hours on the
     * hour). Empty: built from intervalMs, on the clock (2 h -> 0:00, 2:00, 4:00, ...).
     */
    schedule: '',
    /** Time zone for schedule, e.g. "America/New_York"; empty = this machine's */
    timezone: '',
    checkCoversEveryRun: false,
    coverCheckDays: 7,
    coverHashThreshold: 6,
    sendUnchangedManga: false,
    updateSourceIds: true,
  },
};

export type Settings = typeof defaults;

/** One site's scraper settings (config.jsonc "sites.<site>") */
export type SiteSettings = {
  /** false: no worker, and its URLs count as unsupported */
  enabled: boolean;
  /** Jobs of this site processed at once */
  concurrency: number;
  /** At most maxJobs jobs started per perMs milliseconds; null = no limit */
  rateLimit: { maxJobs: number; perMs: number } | null;
  /** A job still running after this many ms fails (BullMQ has no timeout of its own) */
  jobTimeoutMs: number;
  /** Comix only: random gap between chapter-list page requests, shared by all its jobs */
  chapterListGapMs?: { min: number; max: number };
  /** Comix only: read the chapter list from the site's API (falls back to paging the list); false skips it */
  chapterListApi?: boolean;
};

const SITE_BASE: SiteSettings = { enabled: true, concurrency: 1, rateLimit: null, jobTimeoutMs: 5 * 60_000 };

/** Where a site differs from SITE_BASE. A site missing here and in config.jsonc gets SITE_BASE. */
const SITE_DEFAULTS: Record<string, Partial<SiteSettings>> = {
  asura: { rateLimit: { maxJobs: 1, perMs: 2000 } },
  atsumaru: {},
  // Comix blocks chapter-list paging that is too fast or evenly spaced
  // Its full chapter-list walk (weekly cover check) pages slowly on purpose
  comix: { chapterListGapMs: { min: 2500, max: 5000 }, chapterListApi: true, jobTimeoutMs: 20 * 60_000 },
  mangadex: {},
  mangadotnet: {},
  mangafire: { rateLimit: { maxJobs: 2, perMs: 2000 } },
  manganato: {},
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Defaults overlaid with config.jsonc; only keys the defaults know are taken, except in an
 * empty default object (a map like `sites`), which takes every key. An explicit null is kept
 * (e.g. `rateLimit: null` turns a default limit off); a missing key uses the default.
 */
function withDefaults<T>(base: T, overrides: unknown): T {
  if (!isObject(base) || !isObject(overrides)) return base;
  if (Object.keys(base).length === 0) return { ...overrides } as T;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    const given = overrides[key];
    if (given === undefined) out[key] = value;
    else if (isObject(value) && isObject(given)) out[key] = withDefaults(value, given);
    else out[key] = given;
  }
  return out as T;
}

export const settings: Settings = withDefaults(defaults, config);
// KUMO_PASSWORD (or the older PUPPETEER_SERVER_PASSWORD) overrides config.jsonc
const envPassword = process.env.KUMO_PASSWORD || process.env.PUPPETEER_SERVER_PASSWORD;
if (envPassword) settings.server.password = envPassword;

// Older configs had logging.verbose instead of a level
const legacyVerbose = (config as { logging?: { verbose?: unknown; level?: unknown } }).logging;
if (legacyVerbose?.level === undefined && legacyVerbose?.verbose === true) {
  settings.logging.level = 'debug';
}
configureLogging(settings.logging);
const log = createLogger('settings');
if (configNote) log.warn(configNote);

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * A site's settings: SITE_BASE, then its SITE_DEFAULTS, then config.jsonc "sites.<site>"
 * (an object, or just true/false for `enabled`).
 */
export function siteSettings(site: string): SiteSettings {
  const fromDefaults = { ...SITE_BASE, ...SITE_DEFAULTS[site] };
  const given: unknown = settings.sites[site];
  const merged = withDefaults(fromDefaults, typeof given === 'boolean' ? { enabled: given } : given);

  // A limit missing a number (e.g. only perMs on a site without a default limit) is dropped
  if (merged.rateLimit && !(positive(merged.rateLimit.maxJobs) && positive(merged.rateLimit.perMs))) {
    log.warn(`sites.${site}.rateLimit needs maxJobs and perMs above 0; ignoring it`);
    merged.rateLimit = null;
  }
  if (!positive(merged.concurrency)) merged.concurrency = 1;
  if (!positive(merged.jobTimeoutMs)) {
    log.warn(`sites.${site}.jobTimeoutMs must be above 0; using ${fromDefaults.jobTimeoutMs}`);
    merged.jobTimeoutMs = fromDefaults.jobTimeoutMs;
  }
  return merged;
}

/** BullMQ Worker concurrency and rate limit for a site's queue (retention: SITE_JOB_RETENTION in jobs.ts). */
export function siteWorkerOptions(site: string) {
  const s = siteSettings(site);
  return {
    concurrency: Math.floor(s.concurrency),
    ...(s.rateLimit && { limiter: { max: s.rateLimit.maxJobs, duration: s.rateLimit.perMs } }),
  };
}

/** One line per site for the startup log, e.g. "asura: on, 1 at a time, max 1 job / 2000 ms". */
export function describeSites(): string[] {
  const names = [...new Set([...Object.keys(SITE_DEFAULTS), ...Object.keys(settings.sites)])];
  return names.map((name) => {
    const s = siteSettings(name);
    if (!s.enabled) return `${name}: off`;
    const limit = s.rateLimit ? `max ${s.rateLimit.maxJobs} jobs / ${s.rateLimit.perMs} ms` : 'no rate limit';
    const gap = s.chapterListGapMs ? `, chapter pages ${s.chapterListGapMs.min}-${s.chapterListGapMs.max} ms apart` : '';
    return `${name}: on, ${s.concurrency} at a time, ${limit}, ${s.jobTimeoutMs / 1000}s timeout${gap}`;
  });
}

for (const [name, value] of [
  ['website.url', settings.website.url],
  ['website.apiKey', settings.website.apiKey],
  ['server.password', settings.server.password],
] as const) {
  if (!value) log.warn(`${name} is not set in config.jsonc`);
}

/**
 * The auto-update schedule as a cron pattern: autoUpdate.schedule, or one built from
 * intervalMs that lands on the clock. intervalMs has to divide an hour or a day evenly for that;
 * anything else rounds to the nearest interval that does (with a warning).
 */
export function autoUpdateSchedule(): { pattern: string; tz: string } {
  const systemTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let tz = settings.autoUpdate.timezone.trim() || systemTz;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch {
    log.error(`autoUpdate.timezone "${tz}" is not a known time zone; using ${systemTz}`);
    tz = systemTz;
  }
  const valid = (pattern: string) => {
    try {
      return getNextMillis(Date.now(), { pattern, tz }) !== undefined;
    } catch {
      return false;
    }
  };

  const given = settings.autoUpdate.schedule.trim();
  if (given) {
    if (valid(given)) return { pattern: given, tz };
    log.error(`autoUpdate.schedule "${given}" is not a valid cron pattern; using intervalMs instead`);
  }
  return { pattern: patternForInterval(settings.autoUpdate.intervalMs), tz };
}

const MINUTE_STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];
const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12, 24];

function patternForInterval(ms: number) {
  const minutes = ms / 60_000;
  const nearest = (steps: number[], value: number) =>
    steps.reduce((best, n) => (Math.abs(n - value) < Math.abs(best - value) ? n : best));

  if (minutes < 60) {
    const m = nearest(MINUTE_STEPS, Math.max(1, minutes));
    if (m !== minutes) log.warn(`autoUpdate.intervalMs ${ms} doesn't divide an hour evenly; running every ${m} min`);
    return m === 1 ? '0 * * * * *' : `0 */${m} * * * *`;
  }
  const h = nearest(HOUR_STEPS, minutes / 60);
  if (h !== minutes / 60) log.warn(`autoUpdate.intervalMs ${ms} doesn't divide a day evenly; running every ${h} h`);
  if (h === 24) return '0 0 0 * * *';
  return h === 1 ? '0 0 * * * *' : `0 0 */${h} * * *`;
}
