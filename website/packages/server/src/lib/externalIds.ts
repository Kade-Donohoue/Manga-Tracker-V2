/**
 * Tracker sites whose IDs the scrapers report (stored in mangaExternalIds). Each one names a
 * single series, so two entries sharing any of them are the same series.
 */
export const EXTERNAL_ID_SITES = {
  mal: { label: 'MyAnimeList', url: (id: string) => `https://myanimelist.net/manga/${id}` },
  al: { label: 'AniList', url: (id: string) => `https://anilist.co/manga/${id}` },
  mu: { label: 'MangaUpdates', url: (id: string) => `https://www.mangaupdates.com/series/${id}` },
  md: { label: 'MangaDex', url: (id: string) => `https://mangadex.org/title/${id}` },
  mb: { label: 'MangaBaka', url: (id: string) => `https://mangabaka.org/${id}` },
  kt: { label: 'Kitsu', url: (id: string) => `https://kitsu.app/manga/${id}` },
} as const;

export type ExternalIdSite = keyof typeof EXTERNAL_ID_SITES;
export type ExternalIds = Partial<Record<ExternalIdSite, string>>;

const ID_PATTERN = /^[a-z0-9-]{1,64}$/;

export function isExternalIdSite(site: string): site is ExternalIdSite {
  return Object.hasOwn(EXTERNAL_ID_SITES, site);
}

/** Keep known sites with plausible IDs, lowercased. Anything else is dropped. */
export function cleanExternalIds(raw: Record<string, unknown> | null | undefined): ExternalIds {
  const out: ExternalIds = {};
  for (const [site, value] of Object.entries(raw ?? {})) {
    if (!isExternalIdSite(site)) continue;
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const id = String(value).trim().toLowerCase();
    // 0 is how some sites say "none"
    if (!ID_PATTERN.test(id) || /^0+$/.test(id)) continue;
    out[site] = id;
  }
  return out;
}

/**
 * Two IDs on the same site that can't both be right for one series. MangaUpdates moved from
 * numeric IDs to base-36 ones and some sites still report the old kind, which can't be compared
 * with a new one, so those never conflict.
 */
export function idsConflict(site: string, a: string, b: string): boolean {
  if (a === b) return false;
  if (site === 'mu' && /^\d+$/.test(a) !== /^\d+$/.test(b)) return false;
  return true;
}

/** Links to each tracker page, for display. */
export function externalIdLinks(ids: { site: string; externalId: string }[]) {
  return ids.filter((row) => isExternalIdSite(row.site)).map((row) => {
    const site = EXTERNAL_ID_SITES[row.site as ExternalIdSite];
    return { site: row.site, label: site.label, id: row.externalId, url: site.url(row.externalId) };
  });
}
