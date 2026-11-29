import { createHash } from 'crypto';
import sharp from 'sharp';
import { settings } from './settings';

/**
 * Hashes the scraping server uses so the website never has to send chapter lists or covers down
 * to be compared: it stores these hashes, and all hashing and comparing happens here (the website
 * runs on a CPU-limited Cloudflare Worker).
 */

/** Days between checks of a manga's cover for changes. */
export const COVER_CHECK_DAYS = settings.autoUpdate.coverCheckDays;
/** Max differing bits (of 64) for two cover hashes to count as the same picture. */
export const COVER_HASH_THRESHOLD = settings.autoUpdate.coverHashThreshold;
/** Gzip the updateManga body. */
export const GZIP_UPDATE_BODY = settings.website.gzipUpdateBody;

/** A comma-separated list as stored by the website, trimmed; '' is an empty list. */
export function splitList(list: string | null | undefined): string[] {
  if (!list) return [];
  return list.split(',').map((item) => item.trim());
}

/**
 * Chained hash of a chapter list: every chapter (slug + number, so a renumbered chapter counts
 * as a change) is folded into the hash of the ones before it. So the hash of a list's first n
 * chapters is the hash the list had when it was n long, and a stored hash can be extended with
 * new chapters without the stored list (how the Comix fast path appends). "c1:" marks the
 * format; a stored hash in any other format never matches, so that manga sends its full list once.
 */
const CHAIN_PREFIX = 'c1:';

function foldChapter(state: string, slug: string, text: string): string {
  return createHash('sha256')
    .update(`${state}\n${slug}\t${text}`)
    .digest('base64url')
    .slice(0, 22);
}

/** Hash of a whole list. */
export function chapterListHash(slugs: readonly string[], texts: readonly string[]): string {
  return extendChapterHash(null, slugs, texts)!;
}

/**
 * A stored hash extended with chapters appended after it (null for an empty list). Returns null
 * when the stored hash isn't in the chained format and so can't be extended.
 */
export function extendChapterHash(
  stored: string | null,
  slugs: readonly string[],
  texts: readonly string[]
): string | null {
  if (stored != null && !stored.startsWith(CHAIN_PREFIX)) return null;
  let state = stored == null ? '' : stored.slice(CHAIN_PREFIX.length);
  for (let i = 0; i < slugs.length; i++) state = foldChapter(state, slugs[i], texts[i] ?? '');
  return CHAIN_PREFIX + state;
}

export type ChapterUpdate =
  | { mode: 'unchanged' }
  | { mode: 'append'; baseHash: string; hash: string; slugs: string; texts: string }
  | { mode: 'full'; hash: string; slugList: string; chapterTextList: string };

/**
 * Work out what to send for a freshly scraped chapter list, given only the stored list's length
 * and hash. `newChapterCount` is undefined when only the website can tell (a changed list, which
 * it compares slug by slug).
 */
export function diffChapters(
  fetched: { slugList: string; chapterTextList: string },
  stored: { chapterCount: number; chapterHash: string | null },
  force = false
): { chapters: ChapterUpdate; newChapterCount: number | undefined } {
  const slugs = splitList(fetched.slugList);
  const texts = splitList(fetched.chapterTextList);
  const n = stored.chapterCount;

  // One pass: the hash after the stored list's length (to recognise an append), then the whole
  let state = '';
  let prefixHash: string | null = n === 0 ? CHAIN_PREFIX : null;
  for (let i = 0; i < slugs.length; i++) {
    state = foldChapter(state, slugs[i], texts[i] ?? '');
    if (i + 1 === n) prefixHash = CHAIN_PREFIX + state;
  }
  const hash = CHAIN_PREFIX + state;

  if (!force && stored.chapterHash) {
    if (hash === stored.chapterHash) return { chapters: { mode: 'unchanged' }, newChapterCount: 0 };

    if (
      n > 0 &&
      slugs.length > n &&
      texts.length === slugs.length &&
      prefixHash === stored.chapterHash
    ) {
      return {
        chapters: {
          mode: 'append',
          baseHash: stored.chapterHash,
          hash,
          slugs: slugs.slice(n).join(','),
          texts: texts.slice(n).join(','),
        },
        newChapterCount: slugs.length - n,
      };
    }
  }

  return {
    chapters: { mode: 'full', hash, slugList: slugs.join(','), chapterTextList: texts.join(',') },
    // A forced refetch usually follows the site re-iding the manga, so every slug looks new;
    // count by list length instead so the chapter stats aren't inflated
    newChapterCount: force ? Math.max(0, slugs.length - n) : undefined,
  };
}

/**
 * The last entries of a stored list, from the end of its slugList/chapterTextList strings as
 * getAllManga cuts them (SUBSTR(-N)). The first entry of a cut string is usually partial and is
 * dropped; `chapterCount` tells whether the string was cut at all. Slugs and numbers line up
 * from the end, since both lists are complete there.
 */
export function storedTail(
  slugTail: string | null | undefined,
  textTail: string | null | undefined,
  chapterCount: number
): { slug: string; text: string }[] {
  const cut = (list: string[]) => (list.length < chapterCount ? list.slice(1) : list);
  const slugs = cut(splitList(slugTail));
  const texts = cut(splitList(textTail));
  const m = Math.min(slugs.length, texts.length);
  return Array.from({ length: m }, (_, i) => ({
    slug: slugs[slugs.length - m + i],
    text: texts[texts.length - m + i],
  }));
}

/** Images come back from Redis as {type:'Buffer', data:[...]}, not as Buffers. */
export function toBuffer(image: Buffer | { data: number[] } | Uint8Array): Buffer {
  if (Buffer.isBuffer(image)) return image;
  if (image instanceof Uint8Array) return Buffer.from(image);
  return Buffer.from(image.data);
}

/**
 * Perceptual hash (dHash, 64 bits) of a cover. Unlike a byte hash it survives the site
 * re-encoding or resizing the same picture, so only an actually different cover counts as new.
 */
export async function coverHash(image: Buffer): Promise<string> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number) => data[(y * 9 + x) * info.channels];

  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px(x, y) > px(x + 1, y) ? 1n : 0n);
  }
  return `dh:${bits.toString(16).padStart(16, '0')}`;
}

/** Whether two cover hashes are the same picture. Different hash kinds never match. */
export function sameCover(a: string, b: string): boolean {
  if (!a.startsWith('dh:') || !b.startsWith('dh:')) return false;
  let diff = BigInt(`0x${a.slice(3)}`) ^ BigInt(`0x${b.slice(3)}`);
  let count = 0;
  while (diff) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count <= COVER_HASH_THRESHOLD;
}

/** "index:hash" pairs from getAllManga (hash blank for covers saved before hashing). */
export function parseCoverHashes(list: string | null | undefined) {
  return splitList(list).flatMap((pair) => {
    // Only the first ':' separates; the hash itself contains one ("dh:...")
    const sep = pair.indexOf(':');
    const i = Number(sep === -1 ? pair : pair.slice(0, sep));
    const hash = sep === -1 ? '' : pair.slice(sep + 1);
    return pair && Number.isInteger(i) ? [{ index: i, hash }] : [];
  });
}

/**
 * Where a freshly fetched cover goes: nowhere if it matches a stored one, otherwise a new index
 * after the existing covers so the old ones stay selectable. Manga whose covers predate hashing
 * have nothing to compare against, so the latest is overwritten once (as before) and gets a hash.
 */
export function placeCover(
  hash: string,
  stored: { index: number; hash: string }[]
): { index: number; reason: string } | null {
  if (stored.length === 0) return { index: 0, reason: 'first cover' };
  if (stored.some((c) => c.hash && sameCover(c.hash, hash))) return null;

  const maxIndex = Math.max(...stored.map((c) => c.index));
  if (!stored.some((c) => c.hash)) return { index: maxIndex, reason: 'recording hash of current cover' };
  return { index: maxIndex + 1, reason: 'new cover' };
}

/** Whether a cover check is due, given when it was last checked (or the cover last saved). */
export function isCoverCheckDue(lastCheckedAt: string | null | undefined, now = Date.now()) {
  if (!lastCheckedAt) return true;
  // savedAt is SQLite's "YYYY-MM-DD HH:MM:SS" (UTC); coverCheckedAt is ISO
  const iso = lastCheckedAt.includes('T') ? lastCheckedAt : `${lastCheckedAt.replace(' ', 'T')}Z`;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return true;
  return now - time >= COVER_CHECK_DAYS * 24 * 60 * 60 * 1000;
}
