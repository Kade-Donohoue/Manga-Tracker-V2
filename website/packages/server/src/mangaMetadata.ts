import { sql } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

// mangaData.authors and mangaData.titles hold JSON arrays of strings. titles[0] is the main title
// (the same as mangaName); the rest are alternative titles.

const PLACEHOLDERS = new Set(['', 'unknown', 'unknown author', 'unknown title']);

/** Trim, drop blanks and placeholders, and remove case-insensitive duplicates (first one wins). */
export function cleanList(values: readonly unknown[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values ?? []) {
    if (typeof value !== 'string') continue;
    const text = value.replace(/\s+/g, ' ').trim();
    const key = text.toLowerCase();
    if (PLACEHOLDERS.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Parse a stored JSON list column; anything malformed reads as an empty list. */
export function parseList(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? cleanList(parsed) : [];
  } catch {
    return [];
  }
}

/**
 * Older scrapers send one `author` string: names joined with ", ", or (MangaDot) a JSON array.
 * Used when a request has no `authors` list.
 */
export function splitLegacyAuthor(author: string | null | undefined): string[] {
  const text = (author ?? '').trim();
  if (text.startsWith('[')) {
    const parsed = parseList(text);
    if (parsed.length) return parsed;
  }
  return cleanList(text.split(','));
}

/** The list to store: the main title first, then the alternatives. */
export function titleList(mangaName: string, titles: readonly string[] | null | undefined) {
  return cleanList([mangaName, ...(titles ?? [])]);
}

/** Alternative titles for display: every title except the one being shown. */
export function altTitles(mangaName: string, titlesJson: string | null | undefined) {
  const main = mangaName.trim().toLowerCase();
  return parseList(titlesJson).filter((t) => t.toLowerCase() !== main);
}

/**
 * Upsert SET expression for a JSON list column: take the incoming list unless it's empty (the
 * scraper didn't read it this time), in which case keep the stored one.
 */
export function keepUnlessEmptyList(column: AnySQLiteColumn, name: 'authors' | 'titles') {
  const incoming = sql.raw(`excluded.${name}`);
  return sql`CASE WHEN COALESCE(${incoming}, '[]') IN ('', '[]') THEN ${column} ELSE ${incoming} END`;
}

/**
 * Users' read positions are indexes into a manga's chapter list, so when the list changes
 * (chapters inserted, removed or deduplicated) an index can point at the wrong chapter or past
 * the end. Map an index from the old list to the new one:
 *  - the chapter (by slug) the user was on, if it still exists;
 *  - otherwise the last chapter numbered at or below it (-1 if there is none);
 *  - an index already past the end of the old list is clamped to the new last chapter.
 * Returns the index unchanged for "not started" (-1).
 */
export function remapReadIndex(
  index: number,
  old: { slugs: string[]; texts: string[] },
  next: { slugs: string[]; texts: string[] }
): number {
  if (index < 0 || next.slugs.length === 0) return index;
  if (index >= old.slugs.length) return Math.min(index, next.slugs.length - 1);

  const bySlug = next.slugs.lastIndexOf(old.slugs[index]);
  if (bySlug !== -1) return bySlug;

  const number = parseFloat(old.texts[index] ?? '');
  if (!Number.isFinite(number)) return Math.min(index, next.slugs.length - 1);
  let best = -1;
  next.texts.forEach((text, i) => {
    if (parseFloat(text) <= number) best = i;
  });
  return best;
}

/**
 * A read position on one site's chapter list, as an index into another site's list of the same
 * series. Slugs mean nothing across sites, so only chapter numbers are compared: the last chapter
 * numbered the same, else the last one numbered below it (-1 if there's none). "Not started" (-1)
 * stays -1, as does a position whose chapter has no number.
 */
export function mapIndexAcrossSources(index: number, fromTexts: string[], toTexts: string[]): number {
  if (index < 0) return -1;
  const number = parseFloat(fromTexts[index] ?? '');
  if (!Number.isFinite(number)) return -1;
  let exact = -1;
  let below = -1;
  toTexts.forEach((text, i) => {
    const n = parseFloat(text);
    if (n === number) exact = i;
    else if (n < number && (below === -1 || n >= parseFloat(toTexts[below]))) below = i;
  });
  return exact !== -1 ? exact : below;
}

/**
 * Uploaders sometimes give extras a placeholder number far past the real chapters (Dungeon
 * Meshi's "Volume Guide" is chapter 9000 after 97.5). They stay in the chapter list, but stats
 * that use chapter numbers would count thousands of chapters, so those use this ceiling: the
 * highest chapter number, ignoring numbers more than STAT_OUTLIER_GAP above the rest. Only the
 * top few numbers are checked, since extras come alone or in small groups (9000, 9001).
 */
const STAT_OUTLIER_GAP = 500;
export function statChapterCeiling(chapterTextList: string | readonly string[]): number {
  const texts = typeof chapterTextList === 'string' ? chapterTextList.split(',') : chapterTextList;
  const numbers = [...new Set(texts.map((t) => parseFloat(t)).filter(Number.isFinite))].sort(
    (a, b) => a - b
  );
  if (numbers.length === 0) return 0;
  let top = numbers.length - 1;
  for (let i = numbers.length - 1; i > 0 && i >= numbers.length - 5; i--) {
    if (numbers[i] - numbers[i - 1] > STAT_OUTLIER_GAP) top = i - 1;
  }
  return numbers[top];
}
