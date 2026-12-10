import type { Message } from '../shared/messaging';
import type { DuplicateOf } from '../shared/pendingOps';
import { logger } from '../shared/logger';

export type AddOutcome =
  /** duplicateOf: the user already reads this series on another site */
  | { state: 'added'; mangaId?: string; duplicateOf?: DuplicateOf }
  | { state: 'failed'; error: string }
  // Still fetching when we stopped waiting; it lands in the list when the server finishes
  | { state: 'pending' };

/** What the poller needs from the stored operation; null once it is gone or already finished. */
export interface AddOpState {
  batchId?: string;
  fetchIds?: string[];
}

export interface WaitForAddOptions {
  /** When the add started; the wait budget counts from here, across pages. */
  startedAt: number;
  /** Give up waiting (and report 'pending') this long after `startedAt`. */
  maxWaitMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits for a queued add to finish on the server: it scrapes the whole chapter list first, which
 * takes from seconds to several minutes. Server statuses: 'processing', then 'Success' or
 * 'failed' (with an `error`), or 'unknown' if the status record is missing.
 *
 * `getState` re-reads the stored operation each round, so a new page can pick up a wait that an
 * earlier page started, and the background can fill in the batch id after queueing.
 * Resolves null if the operation disappeared or was finished elsewhere.
 */
export async function waitForAddOutcome(
  send: (message: Message) => Promise<any>,
  getState: () => Promise<AddOpState | null>,
  { startedAt, maxWaitMs = 20 * 60 * 1000, sleep = defaultSleep, now = Date.now }: WaitForAddOptions
): Promise<AddOutcome | null> {
  let unknownCount = 0;
  let errorCount = 0;

  while (now() - startedAt < maxWaitMs) {
    // Quick checks at first (most adds finish in seconds), then back off
    await sleep(now() - startedAt < 60000 ? 2000 : 5000);

    const state = await getState();
    if (!state) return null;
    // Not queued yet: the background writes the batch id once the server accepts the add
    if (!state.batchId || !state.fetchIds?.length) continue;

    const result = await send({
      type: 'CHECK_ADD_STATUS',
      payload: { batchId: state.batchId, fetchIds: state.fetchIds },
    });

    if (!result?.ok) {
      logger.warn('Add status check failed', result?.error);
      if (++errorCount >= 5) return { state: 'pending' }; // can't tell
      continue;
    }
    errorCount = 0;

    const items: { status?: string; error?: string; mangaId?: string; duplicateOf?: DuplicateOf }[] =
      result.status ?? [];
    const statuses = items.map((item) => String(item?.status ?? 'unknown').toLowerCase());
    logger.debug('Add status', statuses);

    if (statuses.length && statuses.every((st) => st === 'success')) {
      const saved = items.find((item) => item.duplicateOf) ?? items[0];
      return { state: 'added', mangaId: saved?.mangaId, duplicateOf: saved?.duplicateOf };
    }

    const failed = items.find((item) => String(item?.status).toLowerCase() === 'failed');
    if (failed) return { state: 'failed', error: failed.error || "the server couldn't fetch this manga" };

    // The status record is written when the add is queued; if it stays missing, it was lost
    if (statuses.length && statuses.every((st) => st === 'unknown')) {
      if (++unknownCount >= 3) return { state: 'failed', error: 'the add request was lost' };
    } else {
      unknownCount = 0;
    }
  }

  return { state: 'pending' };
}
