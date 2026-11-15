import type { SiteAdapter, TrackerHandle } from '../types';
import { waitForElement } from '../waitForElement';
import { logger } from '../../shared/logger';

export interface EndMarkerOptions {
  /** Site name for log messages. */
  site: string;
  /** Minimum time on the chapter before it counts as read (default 10s). */
  minTimeMs?: number;
  /**
   * How far the marker must be scrolled into view, as a share of the viewport height measured
   * from the bottom (default 0.25: its top is in the upper three-quarters of the screen).
   */
  revealFraction?: number;
}

const NOOP: TrackerHandle = { start() {}, stop() {} };

/**
 * Completes once `marker` (an element at the end of the chapter) has been scrolled into view and
 * the reader has been on the chapter for at least `minTimeMs`. "Into view" only looks at where the
 * marker's top is, not how much of it is visible: end-of-chapter areas can grow far taller than the
 * screen (Comix loads the comment thread into its end block when you reach it). Reaching the marker earlier doesn't discard the
 * read: if the marker is still visible when the minimum time is up, the chapter completes then.
 */
export function trackEndMarker(
  marker: Element | null,
  onComplete: (data: { timeSpent: number }) => void,
  { site, minTimeMs = 10000, revealFraction = 0.25 }: EndMarkerOptions
): TrackerHandle {
  if (!marker) {
    logger.warn(`${site}: end marker not found`);
    return NOOP;
  }

  let observers: IntersectionObserver[] = [];
  let waitTimer: number | undefined;
  let triggered = false;
  let visible = false;
  // Reached either way: the marker's top is well into view (tall markers), or the whole marker
  // is on screen (short markers at the very bottom of the page, which can't scroll any higher)
  let topRevealed = false;
  let fullyVisible = false;
  let startTime = Date.now();

  const clearWait = () => {
    if (waitTimer !== undefined) window.clearTimeout(waitTimer);
    waitTimer = undefined;
  };

  const complete = () => {
    if (triggered) return;
    triggered = true;
    clearWait();
    observers.forEach((o) => o.disconnect());
    onComplete({ timeSpent: Date.now() - startTime });
  };

  const check = () => {
    if (triggered || !visible) return;

    const timeSpent = Date.now() - startTime;
    if (timeSpent >= minTimeMs) {
      complete();
      return;
    }

    if (waitTimer === undefined) {
      logger.warn(`${site}: reached end too quickly, re-checking when the minimum time is up`, {
        timeSpent,
        minTimeMs,
      });
      waitTimer = window.setTimeout(() => {
        waitTimer = undefined;
        check();
      }, minTimeMs - timeSpent);
    }
  };

  return {
    target: marker,

    start() {
      startTime = Date.now();
      triggered = false;
      topRevealed = fullyVisible = visible = false;

      const update = () => {
        visible = topRevealed || fullyVisible;
        if (visible) check();
        else clearWait();
      };

      observers = [
        // Viewport with its bottom edge pulled up by `revealFraction`: intersects once the marker
        // is that far into view. Threshold 0 makes it independent of the marker's size.
        new IntersectionObserver(
          (entries) => {
            for (const entry of entries) topRevealed = entry.isIntersecting;
            update();
          },
          { rootMargin: `0px 0px -${Math.round(revealFraction * 100)}% 0px`, threshold: 0 }
        ),
        // Whole marker on screen
        new IntersectionObserver(
          (entries) => {
            for (const entry of entries) fullyVisible = entry.isIntersecting && entry.intersectionRatio >= 0.99;
            update();
          },
          { threshold: [0.99, 1] }
        ),
      ];
      observers.forEach((o) => o.observe(marker));
    },

    stop() {
      clearWait();
      observers.forEach((o) => o.disconnect());
    },
  };
}

/** `createTracker` for sites whose chapter ends with an element matching `selector`. */
export function selectorEndTracker(
  selector: string,
  options: EndMarkerOptions
): SiteAdapter['createTracker'] {
  return async (onComplete) => trackEndMarker(await waitForElement(selector), onComplete, options);
}
