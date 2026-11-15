import { SiteAdapter } from '../core/types';
import { logger } from '../shared/logger';
import { titleBefore } from '../core/pageTitle';
import { waitForElement } from '../core/waitForElement';

/** "/chapter/{uuid}" or "/chapter/{uuid}/{page}" -> uuid */
const chapterIdFromPath = (pathname = location.pathname) =>
  pathname.split('/').filter(Boolean)[1] ?? pathname;

// The server stores sourceId as "{mangaId}({translatedLanguage})" taken from the chapter API,
// so resolve it the same way. Cached per chapter; the reader is an SPA.
const sourceIdCache = new Map<string, Promise<string>>();

async function resolveSourceId(chapterId: string): Promise<string> {
  try {
    // credentials: the API answers 403 "Bot challenge not passed" without the site's cookies
    const res = await fetch(`https://api.mangadex.org/chapter/${chapterId}`, {
      credentials: 'include',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const lang: string | undefined = body?.data?.attributes?.translatedLanguage;
    const mangaId: string | undefined = body?.data?.relationships?.find(
      (r: { type: string; id: string }) => r.type === 'manga'
    )?.id;
    if (mangaId && lang) return `${mangaId}(${lang})`;
    throw new Error('manga id or language missing from chapter response');
  } catch (error) {
    sourceIdCache.delete(chapterId);
    logger.warn('mangadex: chapter API lookup failed, falling back to page header', error);
  }

  // Fallback: manga id from the reader header; language unknown, assume English
  const anchor = document.querySelector<HTMLAnchorElement>('a.reader--header-manga');
  const match = anchor?.href.match(/\/title\/([^/]+)/);
  return match ? `${match[1]}(en)` : 'unknown';
}

export const mangadexAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('mangadex.org') && url.pathname.includes('/chapter/'),

  getSourceId: () => {
    const chapterId = chapterIdFromPath();
    let pending = sourceIdCache.get(chapterId);
    if (!pending) {
      pending = resolveSourceId(chapterId);
      sourceIdCache.set(chapterId, pending);
    }
    return pending;
  },

  getSiteName: () => 'mangadex',
  // The reader header links to the title page with the manga's name
  getTitle: () =>
    document.querySelector('a.reader--header-manga')?.textContent?.trim() ||
    titleBefore(/\s+-\s+MangaDex$/),

  getChapterId: () => chapterIdFromPath(),

  createTracker: async (onComplete) => {
    const selector = 'div.reader--header-meta > div.reader--meta.page';

    logger.info('mangadex: createTracker initialized', selector);

    let observer: MutationObserver | undefined;
    let recheckTimer: number | undefined;
    let triggered = false;
    let startTime = Date.now();
    let highestPageSeen = 0;
    let currentChapter = chapterIdFromPath();

    const getCurrentChapterId = () => chapterIdFromPath();

    const parse = (text: string) => {
      const normalized = text.replace(/\s+/g, ' ').trim();

      const match = normalized.match(/(?:Pg\.?|Page)?\s*(\d+)\s*(?:\/|of)\s*(\d+)/i);
      if (match) {
        return { current: Number(match[1]), total: Number(match[2]) };
      }

      const numbers = Array.from(normalized.matchAll(/\d+/g), (m) => Number(m[0]));
      if (numbers.length >= 2) {
        return { current: numbers[0], total: numbers[1] };
      }

      return null;
    };

    const clearRecheck = () => {
      if (recheckTimer !== undefined) window.clearTimeout(recheckTimer);
      recheckTimer = undefined;
    };

    const resetTracker = (newChapter: string) => {
      logger.info('mangadex: chapter changed, resetting tracker', {
        previousChapter: currentChapter,
        newChapter,
      });
      currentChapter = newChapter;
      triggered = false;
      startTime = Date.now();
      highestPageSeen = 0;
      clearRecheck();
    };

    const waitForPageCounter = () =>
      waitForElement(() => {
        const el = document.querySelector(selector);
        return el && parse(el.textContent?.trim() ?? '') !== null ? el : null;
      });

    const element = await waitForPageCounter();
    if (!element) {
      logger.warn('mangadex: timed out waiting for valid page counter');
      return {
        start() {},
        stop() {},
      };
    }

    const handler = () => {
      const latestChapter = getCurrentChapterId();
      if (latestChapter !== currentChapter) {
        resetTracker(latestChapter);
      }

      if (triggered) return;

      const text = element.textContent?.trim() ?? '';
      const parsed = parse(text);
      if (!parsed) {
        logger.debug('mangadex: page text became invalid', text);
        return;
      }

      const { current, total } = parsed;
      logger.debug(`mangadex: page counter current/total: ${current}/${total}, raw: ${text}`);

      if (current > highestPageSeen) highestPageSeen = current;

      const reachedEnd = current >= total && highestPageSeen >= total - 1;
      if (!reachedEnd) {
        clearRecheck();
        return;
      }

      const timeSpent = Date.now() - startTime;
      const minimumTimeMs = Math.max(total * 1500, 10000);
      if (timeSpent < minimumTimeMs) {
        // The counter only changes on page turns, so re-check once the minimum time is up in
        // case the reader stays on the last page.
        if (recheckTimer === undefined) {
          logger.warn('mangadex: reached final page too quickly, re-checking later', {
            timeSpent,
            minimumTimeMs,
          });
          recheckTimer = window.setTimeout(() => {
            recheckTimer = undefined;
            handler();
          }, minimumTimeMs - timeSpent);
        }
        return;
      }

      clearRecheck();
      triggered = true;
      onComplete({ timeSpent, currentPage: current, totalPages: total });
      observer?.disconnect();
    };

    return {
      target: element,

      start() {
        startTime = Date.now();

        observer = new MutationObserver(handler);
        observer.observe(element, {
          childList: true,
          subtree: true,
          characterData: true,
        });

        handler();
      },

      stop() {
        clearRecheck();
        observer?.disconnect();
      },
    };
  },
};
