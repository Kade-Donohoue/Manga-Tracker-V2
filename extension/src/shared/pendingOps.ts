/**
 * Adds and progress saves that are still running, kept in chrome.storage so they outlive the page
 * that started them: going to the next chapter loads a new page (and content script), which picks
 * the operation up, keeps showing that it's working, and reports the result.
 *
 * One storage key per operation avoids read-modify-write races between tabs and the background.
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

export type PendingOpStatus = 'working' | 'added' | 'saved' | 'failed' | 'pending';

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
  /** add: the manga it saved, and the user's entry for the series on another site, if any */
  mangaId?: string;
  duplicateOf?: DuplicateOf;
  /** save: the chapter that was finished */
  chapterId?: string;
  error?: string;
  finishedAt?: number;
  /** Set once a page has told the user the result, so it isn't reported twice */
  shown?: boolean;
}

const PREFIX = 'tomariOp:';

/** How long an operation can run before it's treated as abandoned. */
export const OP_MAX_AGE_MS: Record<PendingOp['kind'], number> = {
  add: 20 * 60 * 1000,
  save: 2 * 60 * 1000,
};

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
  return new Promise((resolve) => chrome.storage.local.remove(opKey(id), () => resolve()));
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
