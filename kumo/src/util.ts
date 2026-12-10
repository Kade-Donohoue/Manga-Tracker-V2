import { Job, Queue } from 'bullmq';
import { settings } from './settings';
import { connection } from './redis';
import { queueByName } from './jobs';
import { createLogger } from './logger';

const log = createLogger('job');

export function match(string: string, subStrings: string[]) {
  for (const subString of subStrings) {
    if (string.includes(subString)) return true;
  }
  return false;
}

export async function sendNotif(title: string, message: string): Promise<void> {
  const results = await Promise.allSettled(
    settings.notifications.webhookUrls.map((url) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'Kumo: ' + title,
          content: message,
        }),
      })
    )
  );
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${(seconds - minutes * 60).toFixed(1)}s`;
}

/**
 * Logger for a BullMQ job. Each line is "[HH:MM:SS.mmmZ +elapsed] message", where elapsed is the
 * time since the logger (i.e. the job) started, so the gap between two lines is how long the step
 * between them took. Never throws, and mirrors to the console when verbose logging is on.
 */
export function createJobLogger(job: { id?: string; queueName?: string; log(row: string): Promise<unknown> }) {
  const start = Date.now();
  return async (message: string): Promise<void> => {
    const now = Date.now();
    const line = `[${new Date(now).toISOString().slice(11, 23)}Z +${formatElapsed(now - start)}] ${message}`;
    log.debug(`${job.queueName ?? 'job'}:${job.id ?? '?'} ${line}`);
    try {
      await job.log(line);
    } catch (err) {
      log.warn(`Could not write the job log for ${job.id}:`, err);
    }
  };
}

/** @deprecated Use createJobLogger; kept for the deprecated site scripts. */
export function createTimestampLogger() {
  let lastTimestamp = Date.now();

  return (message: string): string => {
    const currentTimestamp = Date.now();
    const diff = currentTimestamp - lastTimestamp;
    lastTimestamp = currentTimestamp;

    const timestamp = new Date(currentTimestamp).toISOString();
    return `[${timestamp}] ${message}${formatTimeDifference(diff)}`;
  };
}

function formatTimeDifference(diff: number): string {
  if (diff >= 60000) return ` (Took ${(diff / 60000).toFixed(2)} min)`;
  if (diff >= 1000) return ` (Took ${(diff / 1000).toFixed(2)} sec)`;
  return ` (Took ${diff} ms)`;
}

export async function getJobByFullId(fullId: string) {
  const { queueName, jobId } = parseBullJobId(fullId);

  const job = await Job.fromId(queueByName(queueName), jobId);

  return job;
}

function parseBullJobId(fullId: string) {
  const [, queueName, jobId] = fullId.split(':');
  return { queueName, jobId };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

/**
 * Turn a scraped synopsis (HTML from some sites, Markdown-ish text from MangaDex) into plain text
 * with paragraph breaks preserved. Returns '' for empty input.
 */
export function cleanMetadataText(input: string | null | undefined): string {
  if (!input) return '';
  let text = input
    // HTML line/paragraph breaks -> newlines, then drop remaining tags
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    // Entities
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
    // Markdown: [label](url) -> label, bold/italic markers, horizontal rules
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, '');

  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

/**
 * Tidy a scraped list of names or titles: decode entities, collapse whitespace, drop blanks and
 * placeholders, and remove case-insensitive duplicates (first one wins).
 */
export function cleanList(values: readonly (string | null | undefined)[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values ?? []) {
    const text = cleanMetadataText(value).replace(/\s+/g, ' ');
    const key = text.toLowerCase();
    if (!text || PLACEHOLDER_METADATA.has(key) || key === 'unknown title' || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Names from a field that may be an array, a JSON-encoded array (MangaDot), or "A, B" text. */
export function nameList(value: unknown): string[] {
  if (Array.isArray(value)) return cleanList(value.map(String));
  if (typeof value !== 'string') return [];
  const text = value.trim();
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return cleanList(parsed.map(String));
    } catch {}
  }
  return splitNames(text);
}

/** Split "A, B" style text into names. */
export function splitNames(text: string | null | undefined, separator: string | RegExp = ',') {
  return cleanList((text ?? '').split(separator));
}

/**
 * Every title for a manga: the main one first, then the site's alternatives. A scraper that
 * didn't read the alternatives this run should send [] instead, which keeps the stored list.
 */
export function titleList(mainTitle: string, alternatives: readonly (string | null | undefined)[] = []) {
  return cleanList([mainTitle, ...alternatives]);
}

/** Values the database uses for "no author/description yet"; never worth keeping over fresh data. */
const PLACEHOLDER_METADATA = new Set(['', 'unknown', 'unknown author', 'no description available']);

/** Prefer a freshly scraped value; fall back to the stored one, ignoring placeholders. */
export function pickMetadata(fresh: string | null | undefined, stored: string | null | undefined) {
  const f = cleanMetadataText(fresh);
  if (f && !PLACEHOLDER_METADATA.has(f.toLowerCase())) return f;
  const s = (stored ?? '').trim();
  return PLACEHOLDER_METADATA.has(s.toLowerCase()) ? '' : s;
}

/** Tracker sites a manga can be linked by (keys match the website's EXTERNAL_ID_SITES) */
const TRACKER_PATTERNS: Record<string, RegExp[]> = {
  mal: [/myanimelist\.net\/manga\/(\d+)/i, /^(\d+)$/],
  al: [/anilist\.co\/manga\/(\d+)/i, /^(\d+)$/],
  mu: [
    /mangaupdates\.com\/series\/([a-z0-9]+)/i,
    /mangaupdates\.com\/series\.html\?id=(\d+)/i,
    /^([a-z0-9]+)$/i,
  ],
  md: [/mangadex\.org\/title\/([0-9a-f-]{36})/i, /^([0-9a-f-]{36})$/i],
  mb: [/mangabaka\.[a-z]+\/(\d+)/i, /^(\d+)$/],
  kt: [/kitsu\.[a-z]+\/manga\/([a-z0-9-]+)/i, /^([a-z0-9-]+)$/i],
};

/**
 * Tracker IDs from a site's tracker links, by key (mal, al, mu, md, mb, kt). Each value may be a
 * link or a bare ID; other keys, blanks and zeros are dropped.
 */
export function trackerIds(links: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, patterns] of Object.entries(TRACKER_PATTERNS)) {
    const raw = links?.[key];
    if (typeof raw !== 'string' && typeof raw !== 'number') continue;
    const value = String(raw).trim();
    for (const pattern of patterns) {
      const id = value.match(pattern)?.[1];
      if (id && !/^0+$/.test(id)) {
        out[key] = id.toLowerCase();
        break;
      }
    }
  }
  return out;
}
