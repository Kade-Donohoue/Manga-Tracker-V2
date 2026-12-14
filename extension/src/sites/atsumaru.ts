import { SiteAdapter, TrackerHandle } from '../core/types';
import { logger } from '../shared/logger';
import { titleBefore } from '../core/pageTitle';
import { waitForElement } from '../core/waitForElement';
import { onUrlChange } from '../core/urlChange';

// Mirrors kumo/src/sites/atsumaru.ts:
//   reader   = https://atsu.moe/read/{mangaId}/{chapterId}
//   sourceId = "{mangaId}"
//   slug     = "{chapterId}" (one upload per chapter number, picked from all the groups)

const READ_PATH = /^\/read\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/?$/;
const readIds = () => {
  const m = READ_PATH.exec(location.pathname);
  return m ? { mangaId: m[1], chapterId: m[2] } : null;
};

// The manga of each chapter id seen, so a lookup made after the reader moved on (continuous mode,
// or Next clicked while a save is running) still knows which manga a finished chapter is from
const mangaOfChapter = new Map<string, string>();

// "{manga} - {chapter title}"; chapter titles are the group's own, e.g. "Chapter 200" or
// "Chapter 200 Side Story 21 { THE END }"
const TITLE_CHAPTER = /\s+-\s+Chapter\s+(-?\d+(?:\.\d+)?)/i;

/** "Solo Leveling - Chapter 200 Side Story 21" -> 200 */
const numberFromTitle = (): number | null => {
  const n = TITLE_CHAPTER.exec(document.title)?.[1];
  return n === undefined ? null : Number(n);
};

type ChapterRow = { id: string; number: number; pageCount?: number };

// Every group's uploads for a manga, cached per manga (the reader navigates client-side)
const chapterCache = new Map<string, Promise<ChapterRow[] | null>>();

function getAllChapters(mangaId: string): Promise<ChapterRow[] | null> {
  let pending = chapterCache.get(mangaId);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`/api/manga/allChapters?mangaId=${encodeURIComponent(mangaId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        return (body?.chapters ?? []) as ChapterRow[];
      } catch (error) {
        chapterCache.delete(mangaId);
        logger.warn('atsumaru: chapter list lookup failed', error);
        return null;
      }
    })();
    chapterCache.set(mangaId, pending);
  }
  return pending;
}

// ---- Tracking -------------------------------------------------------------------------------
// The reader keeps its position in the URL hash (replaceState), in every reading mode:
//   long strip (regular or continuous)  #rs=f:{0..1}     fraction of this chapter scrolled
//   paged / double page (ltr or rtl)    #rs=p:{index}    0-based page (double: the spread's last)
// and adds ";c:1" once the reader is at the end (paged: after "next" on the last page; regular
// strip: at the bottom). Continuous mode never sets c:1: f reaches 1, and scrolling on moves the
// URL to the next chapter. Its own "last page" test is the same: frac === 1 / page + 1 === pages.

/** The end of the chapter counts once the reader has been on it this long */
const MIN_READ_MS = 10000;

type ReaderProgress = { frac?: number; page?: number; complete: boolean };

function readProgress(hash = location.hash): ReaderProgress | null {
  const rs = /(?:^#|[;&])rs=([^&]*)/.exec(hash)?.[1];
  if (!rs) return null;
  const out: ReaderProgress = { complete: false };
  for (const part of rs.split(';')) {
    const [key, value] = part.split(':');
    if (key === 'f') out.frac = Number(value);
    else if (key === 'p') out.page = Number(value);
    else if (key === 'c') out.complete = value === '1';
  }
  return out;
}

/** This chapter's page images: /static/pages/{mangaId}/{chapterId}/N.webp or .../{chapterId}/N.webp */
const findChapterPage = (chapterId: string) => () =>
  document.querySelector(`img[src*="/pages/"][src*="/${chapterId}/"]`);

/**
 * The bar after the regular long strip (Previous Chapter / "Manhwa Info" / Next Chapter). Only
 * the tracker's `target` (where the chapter ends on the page); completion comes from the hash.
 */
function findEndBar(mangaId: string): Element | null {
  const strip = document.getElementById('reader-scroll-inner');
  const bar = strip?.closest('.touch-manipulation')?.nextElementSibling;
  return bar?.querySelector(`a[href$="/manga/${mangaId}"]`) ? bar : null;
}

async function createProgressTracker(
  onComplete: (data: { timeSpent: number; currentPage?: number; totalPages?: number }) => void
): Promise<TrackerHandle> {
  const ids = readIds();
  if (!ids) return { start() {}, stop() {} };
  const { mangaId, chapterId } = ids;

  // Wait for the reader to show this chapter (it renders client-side after its API calls)
  const firstPage = await waitForElement(findChapterPage(chapterId));
  if (!firstPage) {
    logger.warn('atsumaru: reader never showed this chapter');
    return { start() {}, stop() {} };
  }

  // Paged mode needs the page count; regular and continuous strips don't
  let totalPages: number | undefined;
  void getAllChapters(mangaId).then((rows) => {
    const n = rows?.find((c) => c.id === chapterId)?.pageCount;
    if (typeof n === 'number' && n > 0) totalPages = n;
  });

  let startTime = Date.now();
  let triggered = false;
  let running = false;
  let waitTimer: number | undefined;
  let pollTimer: number | undefined;
  let stopUrlWatch: (() => void) | undefined;

  const atEnd = (): ReaderProgress | null => {
    // Continuous mode moves the URL to the next chapter; only this chapter's progress counts
    if (readIds()?.chapterId !== chapterId) return null;
    const progress = readProgress();
    if (!progress) return null;
    if (progress.complete) return progress;
    if (progress.frac !== undefined && progress.frac >= 0.999) return progress;
    if (progress.page !== undefined && totalPages && progress.page >= totalPages - 1) return progress;
    return null;
  };

  const clearWait = () => {
    if (waitTimer !== undefined) window.clearTimeout(waitTimer);
    waitTimer = undefined;
  };

  const check = () => {
    if (!running || triggered) return;
    const end = atEnd();
    if (!end) {
      clearWait();
      return;
    }
    const timeSpent = Date.now() - startTime;
    if (timeSpent < MIN_READ_MS) {
      // Still at the end once the minimum time is up: complete then
      if (waitTimer === undefined) waitTimer = window.setTimeout(() => {
        waitTimer = undefined;
        check();
      }, MIN_READ_MS - timeSpent);
      return;
    }
    triggered = true;
    stop();
    logger.info('atsumaru: reached the end of the chapter', { chapterId, hash: location.hash });
    onComplete({
      timeSpent,
      ...(end.page !== undefined && totalPages ? { currentPage: end.page + 1, totalPages } : {}),
    });
  };

  // The hash changes with replaceState (no event of its own), so check on reading input, when the
  // Navigation API reports the URL change, and on a timer.
  // Continuous mode holds f:1 only briefly before the URL moves on, so react straight away.
  const EVENTS = ['scroll', 'wheel', 'keyup', 'click', 'touchend'] as const;
  const onInput = () => window.setTimeout(check, 50);

  function stop() {
    running = false;
    clearWait();
    if (pollTimer !== undefined) window.clearInterval(pollTimer);
    pollTimer = undefined;
    for (const type of EVENTS) document.removeEventListener(type, onInput, true);
    stopUrlWatch?.();
    stopUrlWatch = undefined;
  }

  return {
    target: findEndBar(mangaId) ?? document.getElementById('reader-scroll-inner') ?? firstPage,
    start() {
      if (running || triggered) return;
      running = true;
      startTime = Date.now();
      for (const type of EVENTS) document.addEventListener(type, onInput, { capture: true, passive: true });
      stopUrlWatch = onUrlChange(check);
      pollTimer = window.setInterval(check, 250);
      check();
    },
    stop,
  };
}

export const atsumaruAdapter: SiteAdapter = {
  matches: (url) => /(^|\.)atsu\.moe$/i.test(url.hostname) && READ_PATH.test(url.pathname),

  getSourceId: () => readIds()?.mangaId ?? 'unknown',
  getSiteName: () => 'atsumaru',
  // "Solo Leveling - Chapter 200"
  getTitle: () => titleBefore(TITLE_CHAPTER),

  getChapterId: () => {
    const ids = readIds();
    if (!ids) return location.pathname;
    mangaOfChapter.set(ids.chapterId, ids.mangaId);
    return ids.chapterId;
  },

  getChapterNumber: numberFromTitle,

  // The server keeps one group's upload of each chapter number, so another group's upload isn't
  // in the slug list by id. Map ids to numbers through the site's chapter list.
  findChapterIndex: async (slugList, chapterId) => {
    const mangaId = mangaOfChapter.get(chapterId) ?? readIds()?.mangaId;
    if (!mangaId) return -1;
    const rows = await getAllChapters(mangaId);
    if (!rows) return -1;

    // Unknown ids fall through to the content script's match on the number read at completion
    const numberById = new Map(rows.map((c) => [c.id, c.number]));
    const current = numberById.get(chapterId);
    if (current === undefined || !Number.isFinite(current)) return -1;
    return slugList.findIndex((slug) => numberById.get(slug) === current);
  },

  createTracker: createProgressTracker,
};
