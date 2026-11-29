import { SiteAdapter } from '../core/types';
import { logger } from '../shared/logger';
import { waitForElement, waitForValue } from '../core/waitForElement';
import { titleBefore } from '../core/pageTitle';
import { trackEndMarker } from '../core/trackers/endMarkerTracker';

export const mangafireAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('mangafire') && url.pathname.includes('/chapter'),

  getSourceId: () => {
    const syncData = document.getElementById('syncData');
    const rawData = syncData?.textContent || syncData?.innerHTML;
    if (rawData) {
      try {
        const data: unknown = JSON.parse(rawData);
        const mangaId = findMangaId(data);
        if (mangaId !== undefined) return String(mangaId);
      } catch (error) {
        logger.warn('mangafire: failed to parse syncData', error);
      }
    }

    logger.warn('mangafire: canonical manga_id not found in syncData');
    return 'Unknown';
  },
  getSiteName: () => 'mangafire',
  // "God-Level Assassin, I'm the Shadow - Chapter 156"
  getTitle: () => titleBefore(/\s+-\s+Chapter\s+[\d.]+/i),
  getChapterId: () => location.pathname.split('/chapter/').at(-1) ?? location.pathname,
  // Each translation group's upload has its own id and the server stores one per chapter number,
  // so the number is what identifies the chapter. syncData has it; the page title is the fallback.
  getChapterNumber: () => {
    const fromSync = readSyncData()?.number;
    if (typeof fromSync === 'number' || (typeof fromSync === 'string' && fromSync !== '')) {
      const n = Number(fromSync);
      if (Number.isFinite(n)) return n;
    }
    const fromTitle = /\s-\s+Chapter\s+([\d.]+)/i.exec(document.title)?.[1];
    return fromTitle === undefined ? null : Number(fromTitle);
  },

  createTracker: async (onComplete) => {
    const mangaId = await waitForMangaId();
    if (mangaId === undefined) {
      logger.warn('mangafire: syncData manga_id not found');

      return {
        start() {},
        stop() {},
      };
    }

    // The "End of Ch. N" block with the Previous/Next buttons at the end of the reader
    // (.reader-end since MangaFire's late-2026 redesign; .reader__end-btn before it)
    return trackEndMarker(await waitForElement('.reader-end, .reader__end-btn'), onComplete, {
      site: 'mangafire',
    });
  },
};

function readSyncData(): Record<string, unknown> | null {
  const syncData = document.getElementById('syncData');
  const rawData = syncData?.textContent || syncData?.innerHTML;
  if (!rawData) return null;

  try {
    const data: unknown = JSON.parse(rawData);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readMangaId(): string | number | undefined {
  const data = readSyncData();
  return data ? findMangaId(data) : undefined;
}

async function waitForMangaId(): Promise<string | number | undefined> {
  return (await waitForValue(readMangaId, undefined, 'mangafire syncData')) ?? undefined;
}

function findMangaId(value: unknown): string | number | undefined {
  if (!value || typeof value !== 'object') return undefined;

  if ('manga_id' in value) {
    const mangaId = value.manga_id;
    if (typeof mangaId === 'string' || typeof mangaId === 'number') return mangaId;
  }

  for (const child of Object.values(value)) {
    const mangaId = findMangaId(child);
    if (mangaId !== undefined) return mangaId;
  }

  return undefined;
}
