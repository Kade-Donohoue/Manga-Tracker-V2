/**
 * Adds and progress saves that are still running, kept in chrome.storage so they outlive the page
 * that started them: going to the next chapter loads a new page (and content script), which picks
 * the operation up, keeps showing that it's working, and reports the result.
 *
 * One storage key per operation avoids read-modify-write races between tabs and the background.
 *
 * A save goes through phases, and is stored from the moment the chapter is finished:
 *  - resolving: a page (content script) looks the chapter up in the stored list. Any open page of
 *    a supported site resumes it if the page that started it is gone (a full page load).
 *  - refreshing: the chapter is newer than the stored list; the server was asked to re-scrape the
 *    manga and a page re-checks the list until it shows up.
 *  - saving: the background sends it to the server, and keeps retrying while it can't reach it.
 * `retryAt` marks a save waiting to be tried again (server unreachable, signed out).
 *
 * The page working on a resolving/refreshing save keeps a heartbeat under its own key (never on
 * the op: a heartbeat write racing another write to the op would undo it).
 */

/** The user's entry for the same series from another site (the website's saveManga) */
export interface DuplicateOf {
  mangaId: string;
  mangaName: string;
  userTitle: string | null;
  source: string;
  urlBase: string;
  currentChap: string;
  readUrl: string | null;
}

/** skipped: finished without saving on purpose (progress setting, chapter not in the list) */
export type PendingOpStatus = 'working' | 'added' | 'saved' | 'failed' | 'pending' | 'skipped';

export type SavePhase = 'resolving' | 'refreshing' | 'saving';

export interface PendingOp {
  id: string;
  kind: 'add' | 'save';
  sourceId: string;
  siteName: string;
  title: string;
  startedAt: number;
  status: PendingOpStatus;
  /** add: what to poll */
  batchId?: string;
  fetchIds?: string[];
  /** add: the manga it saved, and the user's entry for the series on another site, if any.
   *  save: the manga being saved (from the saving phase on) */
  mangaId?: string;
  duplicateOf?: DuplicateOf;
  /** save: the chapter that was finished, as the page described it when it completed */
  chapterId?: string;
  chapterNumber?: number | null;
  url?: string;
  timeSpent?: number;
  phase?: SavePhase;
  /** save, from the saving phase on: what to send */
  newIndex?: number;
  currentIndex?: number;
  /** save: waiting to try again at this time; tries so far; why it's waiting */
  retryAt?: number;
  attempts?: number;
  waitReason?: 'offline' | 'signed-out';
  /** save: when the server was asked to re-scrape the manga for this chapter */
  refreshStartedAt?: number;
  error?: string;
  /** skipped: what to tell the user (nothing for e.g. re-reading the saved chapter) */
  message?: string;
  finishedAt?: number;
  /** Set once a page has told the user the result, so it isn't reported twice */
  shown?: boolean;
}

const PREFIX = 'tomariOp:';

/** How long an operation can run before it's treated as abandoned. */
export const OP_MAX_AGE_MS: Record<PendingOp['kind'], number> = {
  add: 20 * 60 * 1000,
  // Covers waiting on a re-scrape (refreshing); a save waiting to retry has its own limit
  save: 10 * 60 * 1000,
};

/** A save waiting to retry (offline, signed out) is given up on after this long */
export const QUEUED_SAVE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function isExpired(op: PendingOp, now = Date.now()) {
  if (op.kind === 'save' && (op.retryAt || op.phase === 'saving')) {
    return now - op.startedAt > QUEUED_SAVE_MAX_AGE_MS;
  }
  return now - op.startedAt > OP_MAX_AGE_MS[op.kind];
}

/** Wait before retry number `attempts` (1-based): 30 s, 1 min, 2 min... up to 15 min */
export function retryDelay(attempts: number) {
  return Math.min(30000 * 2 ** Math.max(0, attempts - 1), 15 * 60 * 1000);
}

/** A finished result is reported if a page sees it within this long. */
export const RESULT_FRESH_MS = 60 * 1000;

export const opKey = (id: string) => `${PREFIX}${id}`;
export const isOpKey = (key: string) => key.startsWith(PREFIX);
export const isFinal = (op: PendingOp) => op.status !== 'working';

export function newOpId(kind: PendingOp['kind']) {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getOp(id: string): Promise<PendingOp | null> {
  return new Promise((resolve) =>
    chrome.storage.local.get(opKey(id), (data) => resolve((data?.[opKey(id)] as PendingOp) ?? null))
  );
}

export function putOp(op: PendingOp): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.set({ [opKey(op.id)]: op }, () => resolve()));
}

/** Merges `changes` into an existing op (no-op if it is gone). */
export async function updateOp(id: string, changes: Partial<PendingOp>): Promise<PendingOp | null> {
  const op = await getOp(id);
  if (!op) return null;
  const next = { ...op, ...changes };
  await putOp(next);
  return next;
}

export function removeOp(id: string): Promise<void> {
  return new Promise((resolve) =>
    chrome.storage.local.remove([opKey(id), beatKey(id)], () => resolve())
  );
}

// ---- Heartbeats: which page is working on a save, and whether it's still there ----------------

const BEAT_PREFIX = 'tomariBeat:';
const beatKey = (id: string) => `${BEAT_PREFIX}${id}`;

export interface Beat {
  owner: string;
  at: number;
}

export function getBeat(id: string): Promise<Beat | null> {
  return new Promise((resolve) =>
    chrome.storage.local.get(beatKey(id), (data) => resolve((data?.[beatKey(id)] as Beat) ?? null))
  );
}

export function putBeat(id: string, owner: string): Promise<void> {
  return new Promise((resolve) =>
    chrome.storage.local.set({ [beatKey(id)]: { owner, at: Date.now() } }, () => resolve())
  );
}

export function removeBeat(id: string): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.remove(beatKey(id), () => resolve()));
}

export function listOps(): Promise<PendingOp[]> {
  return new Promise((resolve) =>
    chrome.storage.local.get(null, (data) =>
      resolve(
        Object.entries(data ?? {})
          .filter(([key]) => isOpKey(key))
          .map(([, value]) => value as PendingOp)
      )
    )
  );
}
