import { logger } from '../shared/logger';
import {
  QUEUED_SAVE_MAX_AGE_MS,
  getOp,
  isFinal,
  listOps,
  retryDelay,
  updateOp,
  type PendingOp,
} from '../shared/pendingOps';
import { notifySite } from '../shared/siteBridge';
import { isTransient, reportIssue, sendPost } from './api';

// Progress saves that are ready to send (pending ops in the saving phase; see shared/pendingOps).
// Sent oldest first, one at a time. A save that can't reach the server (or finds the user signed
// out) stays queued and is retried on a timer, when the browser comes back online, and whenever
// another save comes in. Saves of one manga stay in order: a newer one waits behind an older one
// that's still queued, so the older can't overwrite it when it finally goes through.

const RETRY_ALARM = 'tomari-retry-saves';

const issueOf = (op: PendingOp) => ({
  site: op.siteName,
  sourceId: op.sourceId,
  chapterId: op.chapterId ?? null,
  chapterNumber: op.chapterNumber ?? null,
  url: op.url ?? null,
  title: op.title || null,
});

type SendResult = 'saved' | 'failed' | 'queued';

async function sendSave(op: PendingOp): Promise<SendResult> {
  let status = 0;
  let data: any = {};
  let error = '';
  try {
    const response = await sendPost('/api/data/update/updateCurrentIndex', {
      mangaId: op.mangaId,
      newIndex: op.newIndex,
      // Raw time on the chapter (ms); the server filters outliers when computing stats.
      // Omitted when unknown so it isn't recorded as a zero-length read.
      ...((op.timeSpent ?? 0) > 0 && { timeSpent: Math.round(op.timeSpent!) }),
    });
    status = response.status;
    data = response.data;
    if (response.ok && data?.message === 'Success') {
      await updateOp(op.id, { status: 'saved', finishedAt: Date.now(), retryAt: undefined });
      await notifySite('manga');
      return 'saved';
    }
    error = data?.message || data?.error || `HTTP ${status}`;
  } catch (err) {
    error = String(err);
  }

  const attempts = (op.attempts ?? 0) + 1;
  const signedOut = status === 401;
  if (signedOut || isTransient(status)) {
    // Reported on the first try only; the popup and admin page don't need one per retry
    if (attempts === 1) {
      void reportIssue({
        ...issueOf(op),
        reason: signedOut ? 'save_failed' : 'server_unreachable',
        details: {
          error: String(error).slice(0, 300),
          status,
          newIndex: op.newIndex ?? null,
          queued: true,
        },
      });
    }
    await updateOp(op.id, {
      attempts,
      retryAt: Date.now() + retryDelay(attempts),
      waitReason: signedOut ? 'signed-out' : 'offline',
      error,
    });
    return 'queued';
  }

  void reportIssue({
    ...issueOf(op),
    reason: 'save_failed',
    details: {
      error: String(error).slice(0, 300),
      status,
      newIndex: op.newIndex ?? null,
      currentIndex: op.currentIndex ?? null,
    },
  });
  await updateOp(op.id, { status: 'failed', error, finishedAt: Date.now(), retryAt: undefined });
  return 'failed';
}

async function drainOnce(force: boolean) {
  const now = Date.now();
  const ops = (await listOps())
    .filter((op) => op.kind === 'save' && op.phase === 'saving' && !isFinal(op))
    .sort((a, b) => a.startedAt - b.startedAt);

  // Manga with an older save still queued: newer saves of it wait their turn
  const blocked = new Set<string>();
  let waiting = 0;

  for (const op of ops) {
    const manga = op.mangaId ?? op.sourceId;
    if (now - op.startedAt > QUEUED_SAVE_MAX_AGE_MS) {
      void reportIssue({
        ...issueOf(op),
        reason: 'save_failed',
        details: { error: 'gave up retrying', attempts: op.attempts ?? 0 },
      });
      await updateOp(op.id, {
        status: 'failed',
        error: `couldn't save for ${Math.round(QUEUED_SAVE_MAX_AGE_MS / 86400000)} days`,
        finishedAt: now,
      });
      continue;
    }
    if (blocked.has(manga) || (!force && op.retryAt && op.retryAt > now)) {
      blocked.add(manga);
      waiting += 1;
      // Shown as waiting on the page, like the older one ahead of it
      if (!op.retryAt)
        await updateOp(op.id, { retryAt: now + retryDelay(1), waitReason: 'offline' });
      continue;
    }
    const result = await sendSave(op);
    if (result === 'queued') {
      blocked.add(manga);
      waiting += 1;
    }
  }

  if (waiting > 0) chrome.alarms?.create(RETRY_ALARM, { periodInMinutes: 1 });
  else chrome.alarms?.clear(RETRY_ALARM);
}

let drainChain: Promise<void> = Promise.resolve();

/**
 * Sends every save that's due (`force`: every queued one, now), oldest first. Calls are run one
 * after another, so two can't send the same save.
 */
export function drainSaves(force = false): Promise<void> {
  drainChain = drainChain
    .then(() => drainOnce(force))
    .catch((err) => logger.warn('Sending queued saves failed', err));
  return drainChain;
}

/** Sends a save that's ready (and anything queued ahead of it), and answers with how it went. */
export async function sendPendingSave(opId: string) {
  await drainSaves(true);
  const op = await getOp(opId);
  if (!op) return { success: false, error: 'the save was lost' };
  if (op.status === 'saved') return { success: true };
  if (!isFinal(op)) return { success: false, queued: true, error: op.error };
  return { success: false, error: op.error };
}

export function setUpSaveRetries() {
  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY_ALARM) void drainSaves();
  });
  // Back online: everything queued is worth a try straight away
  self.addEventListener?.('online', () => void drainSaves(true));
  // A save may have been waiting when the browser (or this worker) stopped
  chrome.runtime.onStartup?.addListener(() => void drainSaves(true));
  void drainSaves();
}
