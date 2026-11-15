import { logger } from '../shared/logger';

/**
 * How long to wait for a reader to render. Most sites build the reader client-side after their
 * own API calls (and sometimes a "verify you're human" check), so this is generous.
 */
export const DEFAULT_WAIT_MS = 60000;

/**
 * Resolves with the first non-null value `read()` returns, re-checking on every DOM change.
 * Resolves null after `timeout` ms of the tab being visible: time spent in a background tab
 * doesn't count, since browsers throttle hidden tabs and the page may not render until shown.
 */
export function waitForValue<T>(
  read: () => T | null | undefined,
  timeout = DEFAULT_WAIT_MS,
  label = 'value'
): Promise<T | null> {
  const safeRead = () => {
    try {
      return read() ?? null;
    } catch {
      return null;
    }
  };

  const existing = safeRead();
  if (existing !== null) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let remaining = timeout;
    let timer: number | undefined;
    let countingSince = 0;

    const finish = (value: T | null) => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== undefined) window.clearTimeout(timer);
      resolve(value);
    };

    const startCountdown = () => {
      countingSince = Date.now();
      timer = window.setTimeout(() => {
        logger.warn(`Timed out waiting for ${label}`);
        finish(null);
      }, remaining);
    };

    const pauseCountdown = () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (Date.now() - countingSince));
    };

    const onVisibility = () => {
      if (document.hidden) pauseCountdown();
      else if (timer === undefined) startCountdown();
    };

    const observer = new MutationObserver(() => {
      const value = safeRead();
      if (value !== null) finish(value);
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    document.addEventListener('visibilitychange', onVisibility);
    if (!document.hidden) startCountdown();
  });
}

/** Waits for an element matching `selector` (or returned by a finder function). */
export function waitForElement(
  selector: string | (() => Element | null),
  timeout = DEFAULT_WAIT_MS
): Promise<Element | null> {
  const label = typeof selector === 'string' ? selector : 'element';
  logger.info(`Waiting for ${label}`);

  return waitForValue(
    () => (typeof selector === 'string' ? document.querySelector(selector) : selector()),
    timeout,
    label
  );
}
