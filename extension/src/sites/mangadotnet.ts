import { SiteAdapter } from '../core/types';
import { logger } from '../shared/logger';
import { titleBefore } from '../core/pageTitle';
import { trackEndMarker } from '../core/trackers/endMarkerTracker';
import { waitForElement } from '../core/waitForElement';

// Mirrors kumo/src/sites/mangadotnet.ts:
//   sourceId = "{mangaId}({language})"
//   slug     = "{chapterId}" or "{chapterId}?source=user" for user uploads

const isUserUpload = () => new URLSearchParams(location.search).get('source') === 'user';
const chapterNumericId = () =>
  (location.pathname.match(/\/chapter\/([^/?#]+)/) || [])[1] ?? location.pathname;

type ChapterInfo = { mangaId: string; language: string; chapterNumber: number };

// Chapter API response, cached per chapter (the reader navigates client-side)
const chapterInfoCache = new Map<string, Promise<ChapterInfo | null>>();

function getChapterInfo(chapterId: string, user: boolean): Promise<ChapterInfo | null> {
  const key = `${chapterId}:${user}`;
  let pending = chapterInfoCache.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`/api/${user ? 'uploads' : 'chapters'}/${chapterId}/images`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        const mangaId = body?.manga?.id;
        if (mangaId === undefined || mangaId === null) throw new Error('manga id missing');
        return {
          mangaId: String(mangaId),
          language: body?.chapter?.language || 'en',
          chapterNumber: Number(body?.chapter?.chapter_number),
        };
      } catch (error) {
        chapterInfoCache.delete(key);
        logger.warn('mangadotnet: chapter API lookup failed', error);
        return null;
      }
    })();
    chapterInfoCache.set(key, pending);
  }
  return pending;
}

/** The reader ends with an "End of chapter N / Next chapter" block. */
function findEndMarker(): Element | null {
  const label = Array.from(document.querySelectorAll('p')).find((p) =>
    /^\s*End of chapter\b/i.test(p.textContent ?? '')
  );
  return label ? (label.closest('.reader-lane-pad') ?? label) : null;
}

export const mangadotnetAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('mangadot.net') && /^\/chapter\/[^/]+/.test(url.pathname),

  getSourceId: async () => {
    const info = await getChapterInfo(chapterNumericId(), isUserUpload());
    return info ? `${info.mangaId}(${info.language})` : 'unknown';
  },

  getSiteName: () => 'mangaDotNet',
  // "Gingerly in Love — Chapter 1 | MangaDot"
  getTitle: () => titleBefore(/\s+[—–-]\s+Chapter\s+[\d.]+/i),

  getChapterId: () => `${chapterNumericId()}${isUserUpload() ? '?source=user' : ''}`,

  // The server keeps only the newest upload of each chapter number, so an older upload's id isn't
  // in the slug list. Slugs carry no chapter number, so map ids to numbers via the chapter list.
  findChapterIndex: async (slugList, chapterId) => {
    const exact = slugList.indexOf(chapterId);
    if (exact !== -1) return exact;

    // From chapterId ("{id}" or "{id}?source=user"), not the page, which may have moved on
    const [id, query = ''] = chapterId.split('?');
    const info = await getChapterInfo(id, new URLSearchParams(query).get('source') === 'user');
    if (!info || Number.isNaN(info.chapterNumber)) return -1;

    try {
      const res = await fetch(
        `/api/manga/${info.mangaId}/chapters/list?lang=${encodeURIComponent(info.language)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list: { id: number; chapter_number: number | string }[] = await res.json();
      const numberById = new Map(list.map((c) => [String(c.id), Number(c.chapter_number)]));

      return slugList.findIndex(
        (slug) => numberById.get(slug.split('?')[0]) === info.chapterNumber
      );
    } catch (error) {
      logger.warn('mangadotnet: chapter list lookup failed', error);
      return -1;
    }
  },

  createTracker: async (onComplete) =>
    trackEndMarker(await waitForElement(findEndMarker), onComplete, { site: 'mangadotnet' }),
};
