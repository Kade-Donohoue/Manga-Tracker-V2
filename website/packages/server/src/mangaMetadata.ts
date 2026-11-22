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
