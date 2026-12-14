import { getAdapter } from '../sites';
import { logger } from '../shared/logger';
import { getProgressUpdateMode, shouldUpdateProgress } from '../shared/progressMode';
import { waitForAddOutcome, type AddOutcome } from './addTracking';
import {
  OP_MAX_AGE_MS,
  RESULT_FRESH_MS,
  getBeat,
  getOp,
  isExpired,
  isFinal,
  isOpKey,
  listOps,
  newOpId,
  putBeat,
  putOp,
  removeBeat,
  removeOp,
  retryDelay,
  updateOp,
  type DuplicateOf,
  type PendingOp,
} from '../shared/pendingOps';
import type { Message } from '../shared/messaging';
import type { SiteAdapter } from '../core/types';
import { onUrlChange } from '../core/urlChange';

logger.info('Content script loaded', location.href);

function sendSessionMessage(): Promise<{ authenticated: boolean }> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_SESSION' }, (response) => {
      resolve({ authenticated: response?.authenticated === true });
    });
  });
}

function showLoginWarning() {
  if (document.getElementById('tomari-login-warning')) return;

  const host = document.createElement('div');
  host.id = 'tomari-login-warning';
  const shadow = host.attachShadow({ mode: 'closed' });
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';

  const style = document.createElement('style');
  style.textContent = `
    .warning { max-width: min(360px, calc(100vw - 32px)); padding: 16px; border: 1px solid rgba(148,163,184,.2); border-radius: 10px; background: #0f172a; color: #f8fafc; box-shadow: 0 8px 24px rgba(2,6,23,.6); font: 14px/1.4 system-ui,sans-serif; }
    .title { margin: 0 0 6px; font-weight: 700; }
    .message { margin: 0 0 12px; color: #cbd5e1; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
    button { border: 0; border-radius: 8px; padding: 7px 10px; cursor: pointer; font: inherit; }
    .dismiss { background: rgba(255,255,255,.06); color: #e2e8f0; }
    .never { background: transparent; color: #94a3b8; margin-right: auto; padding-left: 0; padding-right: 0; }
    .sign-in { background: #3b82f6; color: white; }
  `;

  const warning = document.createElement('section');
  warning.className = 'warning';
  warning.setAttribute('role', 'status');

  const title = document.createElement('p');
  title.className = 'title';
  title.textContent = 'Sign in to Tomari Manga Tracker';

  const message = document.createElement('p');
  message.className = 'message';
  message.textContent =
    'Sign in to Tomari to save your reading progress and track this manga across sites.';

  const actions = document.createElement('div');
  actions.className = 'actions';

  const dismiss = document.createElement('button');
  dismiss.className = 'dismiss';
  dismiss.textContent = 'Dismiss';
  dismiss.addEventListener('click', () => host.remove());

  const neverRemind = document.createElement('button');
  neverRemind.className = 'never';
  neverRemind.textContent = "Don't remind me";
  neverRemind.addEventListener('click', () => {
    chrome.storage.local.set({ loginReminderDisabled: true });
    host.remove();
  });

  const signIn = document.createElement('button');
  signIn.className = 'sign-in';
  signIn.textContent = 'Sign in';
  signIn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SIGN_IN' });
    host.remove();
  });

  actions.append(neverRemind, dismiss, signIn);
  warning.append(title, message, actions);
  shadow.append(style, warning);
  document.documentElement.appendChild(host);
}

async function showLoginWarningIfNeeded() {
  try {
    const reminderSettings = await new Promise<any>((resolve) =>
      chrome.storage.local.get('loginReminderDisabled', (settings) => resolve(settings))
    );
    if (reminderSettings?.loginReminderDisabled === true) return;

    const session = await sendSessionMessage();
    if (!session.authenticated) showLoginWarning();
  } catch (error) {
    logger.warn('Unable to check login state', error);
  }
}

type TrackingIndicatorState =
  | 'checking'
  | 'watching'
  | 'tracking'
  | 'read'
  | 'adding'
  | 'saving'
  | 'refreshing'
  | 'queued'
  | 'unknown';

const INDICATOR_LABELS: Record<TrackingIndicatorState, string> = {
  checking: 'Checking if tracking…',
  watching: 'Watching · not saved',
  tracking: 'Tracking · synced',
  read: 'Marked read',
  adding: 'Adding to your list…',
  saving: 'Saving progress…',
  refreshing: 'Looking for new chapters…',
  queued: 'Not synced yet · will retry',
  unknown: "Couldn't check tracking",
};

// States with a request in flight show a spinner instead of the dot
const BUSY_INDICATOR_STATES: TrackingIndicatorState[] = ['adding', 'saving', 'refreshing'];

let trackingIndicatorHost: HTMLDivElement | null = null;
let trackingIndicatorPill: HTMLDivElement | null = null;
let trackingIndicatorCollapsed = false;
let trackingIndicatorDisabled = false;
let trackingIndicatorState: TrackingIndicatorState | null = null;

// The indicator shows a base state (checking / watching / tracking / read) unless an add or
// progress save for this page's manga is still running, which shows a spinner on top. Running
// work comes from pending ops in storage, so it survives going to the next chapter.
let indicatorBase: TrackingIndicatorState | null = null;
let pageSourceId: string | null = null;
let pageAdapter: SiteAdapter | null = null;
const workingOps = new Map<string, PendingOp>();

/** Most important first: an add, a save being sent, a re-scrape, then a save waiting to retry */
const BUSY_PRIORITY: TrackingIndicatorState[] = ['adding', 'saving', 'refreshing', 'queued'];

function busyIndicatorState(): TrackingIndicatorState | null {
  if (!pageSourceId) return null;
  let busy: TrackingIndicatorState | null = null;
  const consider = (state: TrackingIndicatorState) => {
    if (!busy || BUSY_PRIORITY.indexOf(state) < BUSY_PRIORITY.indexOf(busy)) busy = state;
  };
  for (const op of workingOps.values()) {
    if (op.sourceId !== pageSourceId) continue;
    if (op.kind === 'add') consider('adding');
    else if (op.retryAt) consider('queued');
    else if (op.phase === 'refreshing') consider('refreshing');
    else if (op.phase === 'saving') consider('saving');
    // resolving: the base state ("checking") says it
  }
  return busy;
}

/** Sets the base state; a running add/save for this manga still shows its spinner on top. */
function updateTrackingIndicator(state: TrackingIndicatorState) {
  indicatorBase = state;
  refreshTrackingIndicator();
}

function refreshTrackingIndicator() {
  const state = busyIndicatorState() ?? indicatorBase;
  if (state) renderTrackingIndicator(state);
}

function renderTrackingIndicator(state: TrackingIndicatorState) {
  trackingIndicatorState = state;
  if (trackingIndicatorDisabled) return;

  if (!trackingIndicatorHost) {
    trackingIndicatorHost = document.createElement('div');
    trackingIndicatorHost.id = 'tomari-tracking-indicator';
    trackingIndicatorHost.style.cssText =
      'position:fixed;left:16px;bottom:16px;z-index:2147483647;pointer-events:auto;';

    const shadow = trackingIndicatorHost.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .pill { display:flex; align-items:center; gap:7px; padding:7px 10px; border:1px solid rgba(148,163,184,.2); border-radius:999px; background:#0f172a; color:#cbd5e1; box-shadow:0 8px 24px rgba(2,6,23,.45); font:12px/1 system-ui,sans-serif; cursor:pointer; }
      .pill.collapsed { padding:7px; }
      .pill.collapsed .label { display:none; }
      .dot { display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box; width:7px; height:7px; border-radius:50%; background:#60a5fa; box-shadow:0 0 0 3px rgba(96,165,250,.16); font-size:7px; line-height:1; color:#eff6ff; }
      .checking, .queued, .unknown { color:#fef3c7; }
      .checking .dot, .queued .dot, .unknown .dot { background:#f59e0b; box-shadow:0 0 0 3px rgba(245,158,11,.18); }
      .tracking { color:#dcfce7; }
      .tracking .dot { background:#4ade80; box-shadow:0 0 0 3px rgba(74,222,128,.16); }
      .read { color:#dcfce7; }
      .read .dot { width:10px; height:10px; font-size:8px; font-weight:800; background:#15803d; color:#f0fdf4; box-shadow:0 0 0 3px rgba(21,128,61,.2); }
      .busy { color:#dbeafe; }
      .busy .dot { width:11px; height:11px; margin:-2px; background:transparent; box-shadow:none; border:2px solid rgba(96,165,250,.25); border-top-color:#60a5fa; animation:tomari-spin .8s linear infinite; }
      @keyframes tomari-spin { to { transform:rotate(360deg); } }
      @keyframes tomari-pulse { 50% { opacity:.35; } }
      @media (prefers-reduced-motion: reduce) {
        .busy .dot { animation:tomari-pulse 1.6s ease-in-out infinite; }
      }
    `;

    trackingIndicatorPill = document.createElement('div');
    trackingIndicatorPill.className = 'pill';
    trackingIndicatorPill.setAttribute('role', 'button');
    trackingIndicatorPill.setAttribute('aria-label', 'Toggle tracking status label');
    trackingIndicatorPill.addEventListener('click', () => {
      trackingIndicatorCollapsed = !trackingIndicatorCollapsed;
      chrome.storage.local.set({ trackingIndicatorCollapsed });
      trackingIndicatorPill?.classList.toggle('collapsed', trackingIndicatorCollapsed);
    });
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.className = 'label';
    // Announce state changes (e.g. "Saving progress…" -> "Marked read") to screen readers
    label.setAttribute('role', 'status');
    label.setAttribute('aria-live', 'polite');
    trackingIndicatorPill.append(dot, label);
    shadow.append(style, trackingIndicatorPill);
    document.documentElement.appendChild(trackingIndicatorHost);
  }

  const pill = trackingIndicatorPill;
  if (!pill) return;

  const busy = BUSY_INDICATOR_STATES.includes(state);
  const stateClass = busy ? 'busy' : state === 'watching' ? '' : state;
  pill.className = ['pill', stateClass, trackingIndicatorCollapsed ? 'collapsed' : '']
    .filter(Boolean)
    .join(' ');
  pill.setAttribute('aria-busy', String(busy));

  const dot = pill.firstElementChild as HTMLElement | null;
  if (dot) dot.textContent = state === 'read' ? '✓' : '';
  pill.lastElementChild!.textContent = INDICATOR_LABELS[state];
}

function hideTrackingIndicator() {
  trackingIndicatorHost?.remove();
  trackingIndicatorHost = null;
  trackingIndicatorPill = null;
}

/** Forget the page's manga (SPA navigation); the indicator is rebuilt for the next one. */
function resetPageIndicator() {
  hideTrackingIndicator();
  indicatorBase = null;
  pageSourceId = null;
  pageAdapter = null;
}

// Reported once per page per chapter and reason (a tracker may complete more than once)
const reportedIssues = new Set<string>();

/** Record why a chapter didn't save (popup "Recent problems", website admin page). */
function reportTrackingIssue(issue: Extract<Message, { type: 'REPORT_TRACKING_ISSUE' }>['payload']) {
  const key = `${issue.reason}|${issue.site}|${issue.sourceId ?? ''}|${issue.chapterId ?? ''}`;
  if (reportedIssues.has(key)) return;
  reportedIssues.add(key);
  logger.warn('Tracking issue', issue);
  void sendMessageToBackground({ type: 'REPORT_TRACKING_ISSUE', payload: issue }).catch(() => {});
}

function sendMessageToBackground<T extends Message>(message: T): Promise<any> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      resolve(response);
    });
  });
}

async function isTrackingManga(
  sourceId: string,
  siteName: string
): Promise<{
  isTracking: boolean;
  mangaData: {
    mangaId: string;
    currentIndex: number;
    currentChap: string;
    slugList: string[];
    /** Chapter numbers parallel to slugList (missing from older backends) */
    chapterTextList?: string[];
  };
  linked: LinkedManga | null;
  /**
   * Set when there's no answer (server unreachable or erroring, or no reply from the
   * background): isTracking is then unknown, not false
   */
  error?: string;
}> {
  const response = await sendMessageToBackground({
    type: 'CHECK_TRACKING',
    payload: { sourceId, siteName },
  });

  return {
    isTracking: response?.isTracking === true,
    mangaData: response?.mangaData,
    linked: response?.linked ?? null,
    error: response === undefined ? 'no reply from the background' : response?.error,
  };
}

/** The same series, tracked by the user from another site */
type LinkedManga = {
  mangaId: string;
  mangaName: string;
  userTitle: string | null;
  source: string;
  currentChap: string;
};

const SOURCE_NAMES: Record<string, string> = {
  mangadex: 'MangaDex',
  asura: 'Asura Scans',
  atsumaru: 'Atsumaru',
  comix: 'Comix',
  mangaDotNet: 'MangaDot',
  mangafire: 'MangaFire',
  manganato: 'Manganato',
};

/**
 * The add turned out to be a series the user already reads on another site: stay there (drop the
 * new entry), move here, or report that they aren't the same series. Ignoring it keeps both.
 */
async function askAboutDuplicate(
  op: PendingOp,
  newMangaId: string,
  duplicateOf: DuplicateOf,
  here: boolean
) {
  const oldSite = SOURCE_NAMES[duplicateOf.source] ?? duplicateOf.source;
  const name = duplicateOf.userTitle || duplicateOf.mangaName;
  const choice = await createTrackingPrompt(name, op.sourceId, {
    heading: "You're already reading this",
    description:
      `You read “${name}” on ${oldSite}` +
      (duplicateOf.currentChap ? ` (Ch. ${duplicateOf.currentChap})` : '') +
      ` and just added it here too. Keep one? Your place, category and title carry over.`,
    link: duplicateOf.readUrl ? { href: duplicateOf.readUrl, label: `Open on ${oldSite}` } : undefined,
    never: 'Report issue',
    cancel: `Stay on ${oldSite}`,
    confirm: 'Move here',
  });
  const resolution = choice === 'never' ? 'report' : choice === 'later' ? 'stay' : 'move';

  const response = await sendMessageToBackground({
    type: 'RESOLVE_DUPLICATE',
    payload: { newMangaId, oldMangaId: duplicateOf.mangaId, choice: resolution },
  });
  if (!response?.ok) {
    showNotification(`Couldn't update your list: ${response?.error || 'unknown error'}`, 'error', 6000);
    return;
  }
  if (resolution === 'stay') {
    showNotification(`Kept reading on ${oldSite}`, 'success');
    if (here) updateTrackingIndicator('watching');
  } else if (resolution === 'move') {
    showNotification(`Now reading "${name}" here`, 'success');
  } else {
    showNotification('Reported. Both stay in your list until an admin looks at it.', 'info', 5000);
  }
}

/** The prompt's wording when the manga is tracked from another site: switch instead of add */
function switchPromptText(linked: LinkedManga | null): PromptText | undefined {
  if (!linked) return undefined;
  return {
    heading: 'Switch sites?',
    description:
      `You track “${linked.userTitle || linked.mangaName}” on ` +
      `${SOURCE_NAMES[linked.source] ?? linked.source}` +
      (linked.currentChap ? ` (Ch. ${linked.currentChap})` : '') +
      '. Track it here instead? Your place, category and title carry over.',
    confirm: 'Switch here',
  };
}

/**
 * Index of this chapter in the stored list: exact id first, then the adapter's own lookup, then
 * by chapter number (a different group's upload of the same chapter has a different id).
 */
async function locateChapter(
  /** Only when the page is on the chapter's site (its lookup may call the site's own API) */
  adapter: SiteAdapter | null,
  mangaData: { slugList: string[]; chapterTextList?: string[] },
  chapterId: string,
  /** The finished chapter's number, read when it completed (the page may have moved on since) */
  number: number | null
): Promise<number> {
  const exact = mangaData.slugList.indexOf(chapterId);
  if (exact !== -1) return exact;

  if (adapter?.findChapterIndex) {
    const found = await adapter.findChapterIndex(mangaData.slugList, chapterId);
    if (found !== -1) return found;
  }

  const numbers = mangaData.chapterTextList;
  if (number == null || !Number.isFinite(number) || numbers?.length !== mangaData.slugList.length)
    return -1;

  const index = numbers.findIndex((text) => text !== '' && Number(text) === number);
  if (index !== -1) logger.info('Matched chapter by number', { chapterId, number, index });
  return index;
}

// ---- Pending work (adds and progress saves) -------------------------------------------------
// Each add/save is stored as a pending op (shared/pendingOps). Whichever page is open shows the
// spinner, keeps polling an add, and reports the result, so leaving for the next chapter mid-way
// doesn't lose either. The background records queue/save outcomes on the op itself.

const pollingOps = new Set<string>();
const reportedOps = new Set<string>();
/**
 * Ops this page has seen finish. A storage read that started before an op finished can resolve
 * after its "finished" change event (e.g. syncPendingOps on the next chapter while the save is
 * still in flight); without this, that stale "working" copy would bring the spinner back until
 * the op is removed.
 */
const finishedOps = new Set<string>();

function noteOp(op: PendingOp | null, id?: string) {
  const opId = op?.id ?? id ?? '';
  if (op && isFinal(op)) finishedOps.add(opId);
  if (op && !isFinal(op) && !finishedOps.has(opId)) workingOps.set(opId, op);
  else workingOps.delete(opId);
  refreshTrackingIndicator();
}

/** Records a final status unless another page already did. */
async function finishOp(id: string, changes: Partial<PendingOp>) {
  const current = await getOp(id);
  if (!current || isFinal(current)) return;
  await updateOp(id, { ...changes, finishedAt: Date.now() });
}

async function pollAddOp(op: PendingOp) {
  if (pollingOps.has(op.id)) return;
  pollingOps.add(op.id);
  try {
    const outcome: AddOutcome | null = await waitForAddOutcome(
      sendMessageToBackground,
      async () => {
        const current = await getOp(op.id);
        return current && !isFinal(current) ? current : null;
      },
      { startedAt: op.startedAt, maxWaitMs: OP_MAX_AGE_MS.add }
    );
    if (!outcome) return; // finished elsewhere or removed
    if (outcome.state === 'added') {
      await finishOp(op.id, {
        status: 'added',
        mangaId: outcome.mangaId,
        duplicateOf: outcome.duplicateOf,
      });
    }
    else if (outcome.state === 'failed') await finishOp(op.id, { status: 'failed', error: outcome.error });
    else await finishOp(op.id, { status: 'pending' });
  } catch (error) {
    logger.warn('Polling add status failed', error);
  } finally {
    pollingOps.delete(op.id);
  }
}

/** Tells the user how a finished op went, once. */
async function reportOp(op: PendingOp) {
  finishedOps.add(op.id);
  workingOps.delete(op.id);
  if (op.shown || reportedOps.has(op.id)) return;
  reportedOps.add(op.id);
  await updateOp(op.id, { shown: true });
  window.setTimeout(() => void removeOp(op.id), 30000);

  const here = pageSourceId !== null && op.sourceId === pageSourceId;
  const name = op.title || op.sourceId;

  if (op.kind === 'add') {
    if (op.status === 'added' && op.duplicateOf && op.mangaId) {
      if (here) updateTrackingIndicator('tracking');
      void askAboutDuplicate(op, op.mangaId, op.duplicateOf, here);
    } else if (op.status === 'added') {
      showNotification(`📚 "${name}" added to your list!`, 'success');
      if (here) updateTrackingIndicator('tracking');
    } else if (op.status === 'failed') {
      showNotification(`❌ Couldn't add "${name}": ${op.error || 'unknown error'}`, 'error', 6000);
      if (here) updateTrackingIndicator('watching');
    } else {
      showNotification(
        `"${name}" is still being added. It will show up in your list once the server finishes.`,
        'info',
        7000
      );
      if (here) updateTrackingIndicator('watching');
    }
  } else if (op.status === 'saved') {
    // Still on the chapter that was finished: the indicator says it. Moved on: say it here.
    if (here && op.chapterId === pageAdapter?.getChapterId()) updateTrackingIndicator('read');
    else {
      showNotification(`Progress saved for "${name}"`, 'success');
      if (here) updateTrackingIndicator('tracking');
    }
  } else if (op.status === 'skipped') {
    // Not saved on purpose; the op says why, if there's anything to say
    if (op.message) showNotification(op.message, 'info', 6000);
    const onChapter = here && op.chapterId === pageAdapter?.getChapterId();
    // Re-read the saved chapter: it's read. Otherwise the manga is tracked, nothing more.
    if (here) updateTrackingIndicator(onChapter && !op.message ? 'read' : 'tracking');
  } else {
    showNotification(
      `Couldn't save progress for "${name}": ${op.error || 'unknown error'}`,
      'error',
      6000
    );
    if (here) updateTrackingIndicator('tracking');
  }
  refreshTrackingIndicator();
}

// Saves this page has said are waiting to retry (said once; the indicator keeps showing it)
const announcedWaits = new Set<string>();

function announceWait(op: PendingOp) {
  // Only where that manga is open (every tab of a supported site sees the change)
  if (announcedWaits.has(op.id) || op.attempts !== 1 || op.sourceId !== pageSourceId) return;
  announcedWaits.add(op.id);
  showNotification(
    op.waitReason === 'signed-out'
      ? `Sign in to Tomari to save your progress on "${op.title || op.sourceId}". It's kept until you do.`
      : `Couldn't reach the tracking server. Your progress on "${op.title || op.sourceId}" will save once it's back.`,
    'info',
    6000
  );
}

function handleOpChange(id: string, op: PendingOp | null) {
  noteOp(op, id);
  if (!op) return;
  if (op.kind === 'save' && !isFinal(op) && op.retryAt) announceWait(op);
  if (isFinal(op)) {
    if (!op.shown) void reportOp(op);
  } else if (op.kind === 'add') {
    // Keep it moving even if the page that started it is gone
    void pollAddOp(op);
  }
}

/** On page load / navigation: resume running work, report results that landed meanwhile. */
async function syncPendingOps() {
  const now = Date.now();
  for (const op of await listOps()) {
    if (isFinal(op)) {
      finishedOps.add(op.id);
      workingOps.delete(op.id);
      const age = now - (op.finishedAt ?? op.startedAt);
      if (!op.shown && age < RESULT_FRESH_MS) void reportOp(op);
      else if (age >= RESULT_FRESH_MS) void removeOp(op.id);
      continue;
    }
    if (isExpired(op, now)) {
      workingOps.delete(op.id);
      void removeOp(op.id);
      continue;
    }
    // Finished while this read was in flight: the change event already handled it
    if (finishedOps.has(op.id)) continue;
    workingOps.set(op.id, op);
    if (op.kind === 'add') void pollAddOp(op);
  }
  refreshTrackingIndicator();
  void resumeSaves();
}

function hasWorkingAdd(sourceId: string) {
  for (const op of workingOps.values()) {
    if (op.kind === 'add' && op.sourceId === sourceId) return true;
  }
  return false;
}

/** Starts adding the manga; progress and the result are shown via the pending op. */
async function startAdd(
  sourceId: string,
  siteName: string,
  url: string,
  title: string,
  currentPage = 0,
  totalPages = 0,
  switchFrom?: string
) {
  const op: PendingOp = {
    id: newOpId('add'),
    kind: 'add',
    sourceId,
    siteName,
    title,
    startedAt: Date.now(),
    status: 'working',
  };
  await putOp(op);
  noteOp(op);
  void pollAddOp(op);

  const response = await sendMessageToBackground({
    type: 'ADD_TRACKING',
    payload: {
      sourceId,
      siteName,
      url,
      currentPage,
      totalPages,
      title,
      userCat: 'reading',
      switchFrom,
      opId: op.id,
    },
  });
  // The background records rejections on the op; no response at all means it never got there
  if (response === undefined) {
    await finishOp(op.id, { status: 'failed', error: "couldn't reach the extension's background" });
  }
}

/** Saves progress; the background records the outcome on the pending op. */
// ---- Progress saves ---------------------------------------------------------------------------
// A save is stored as a pending op the moment the chapter is finished, with everything about the
// chapter read then. This page looks it up (resolving), maybe waits for a re-scrape (refreshing),
// then hands it to the background (saving), which sends it and retries while it can't. If this
// page goes away first (a full page load to the next chapter), another page picks it up: the op's
// owner stops updating its heartbeat, and a page that sees that takes over.

const PAGE_ID = Math.random().toString(36).slice(2, 10);
const HEARTBEAT_MS = 2000;
/** An owner that hasn't updated its heartbeat in this long is gone */
const OWNER_STALE_MS = 6000;
/** How long to wait for a re-scrape to bring the chapter in, and how often to look */
const REFRESH_WAIT_MS = 4 * 60 * 1000;
const REFRESH_POLL_MS = 15000;

const runningSaves = new Set<string>();
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

type ResolveOutcome =
  | { kind: 'handled' }
  | { kind: 'untracked'; linked: LinkedManga | null }
  | { kind: 'busy' };

const isResolvable = (op: PendingOp, now = Date.now()) =>
  op.kind === 'save' &&
  !isFinal(op) &&
  (op.phase === 'resolving' || op.phase === 'refreshing') &&
  !(op.retryAt && op.retryAt > now);

/** Takes over a save that no page is working on. True if this page now owns it. */
async function claimSave(id: string): Promise<boolean> {
  if (runningSaves.has(id)) return false;
  const op = await getOp(id);
  if (!op || !isResolvable(op)) return false;
  const beat = await getBeat(id);
  if (beat && beat.owner !== PAGE_ID && Date.now() - beat.at < OWNER_STALE_MS) return false;
  await putBeat(id, PAGE_ID);
  // Another tab may have claimed it at the same moment: the last write wins, and only it goes on
  await sleep(250);
  return (await getBeat(id))?.owner === PAGE_ID;
}

/** Still this page's to work on (another page may have taken it over after a stall) */
const ownsSave = async (id: string) => (await getBeat(id))?.owner === PAGE_ID;

/** The adapter to look a chapter up with: this page's, if it's on the chapter's site */
function adapterFor(op: PendingOp): SiteAdapter | null {
  const adapter = pageAdapter ?? getAdapter();
  return adapter && adapter.getSiteName() === op.siteName ? adapter : null;
}

/** The highest chapter number in the stored list, if it has any numbers */
function lastStoredNumber(texts: string[] | undefined): number | null {
  let last: number | null = null;
  for (const text of texts ?? []) {
    const n = text === '' ? NaN : Number(text);
    if (Number.isFinite(n) && (last === null || n > last)) last = n;
  }
  return last;
}

/**
 * Looks a save's chapter up and hands it to the background, or finishes it without saving
 * (reported through the op). The caller must own the op (claimSave, or it just created it).
 */
async function resolveSave(id: string): Promise<ResolveOutcome> {
  if (runningSaves.has(id)) return { kind: 'busy' };
  runningSaves.add(id);
  void putBeat(id, PAGE_ID);
  const beat = window.setInterval(() => void putBeat(id, PAGE_ID), HEARTBEAT_MS);
  try {
    let op = await getOp(id);
    if (!op || isFinal(op)) return { kind: 'handled' };
    const issueBase = {
      site: op.siteName,
      sourceId: op.sourceId,
      chapterId: op.chapterId ?? null,
      chapterNumber: op.chapterNumber ?? null,
      url: op.url ?? null,
      title: op.title || null,
    };

    /** No answer from the server: try again later, from whichever page is open then */
    const wait = async (error: string) => {
      const attempts = (op!.attempts ?? 0) + 1;
      if (attempts === 1) {
        reportTrackingIssue({
          ...issueBase,
          reason: 'server_unreachable',
          details: { error: error.slice(0, 300), phase: op!.phase ?? null, queued: true },
        });
      }
      await updateOp(id, {
        attempts,
        retryAt: Date.now() + retryDelay(attempts),
        waitReason: 'offline',
        error,
      });
      return { kind: 'handled' } as const;
    };

    let check = await isTrackingManga(op.sourceId, op.siteName);
    if (check.error) return await wait(check.error);
    if (!check.isTracking || !check.mangaData) {
      await removeOp(id);
      return { kind: 'untracked', linked: check.linked };
    }

    const chapterId = op.chapterId ?? '';
    const number = op.chapterNumber ?? null;
    let mangaData = check.mangaData;
    let newIndex = await locateChapter(adapterFor(op), mangaData, chapterId, number);

    // Newer than the stored list (or no number to tell): ask for a re-scrape, once, and wait
    const last = lastStoredNumber(mangaData.chapterTextList);
    const mayBeNew = number == null || last == null || number > last;
    if (newIndex === -1 && mayBeNew) {
      if (!op.refreshStartedAt) {
        const refresh = await sendMessageToBackground({
          type: 'REFRESH_CHAPTERS',
          payload: { mangaId: mangaData.mangaId },
        });
        // Refreshed a while ago by someone else: the wait counts from then
        const startedAt =
          refresh?.ok && refresh.started ? Date.now() : refresh?.ok ? refresh.startedAt : null;
        logger.info('Asked for new chapters', { mangaId: mangaData.mangaId, refresh });
        if (startedAt) {
          op = (await updateOp(id, { phase: 'refreshing', refreshStartedAt: startedAt })) ?? op;
        }
      }
      while (
        newIndex === -1 &&
        op.refreshStartedAt &&
        Date.now() - op.refreshStartedAt < REFRESH_WAIT_MS
      ) {
        await sleep(REFRESH_POLL_MS);
        const latest = await getOp(id);
        if (!latest || isFinal(latest) || !(await ownsSave(id))) return { kind: 'handled' };
        check = await isTrackingManga(op.sourceId, op.siteName);
        if (check.error) return await wait(check.error);
        if (!check.isTracking || !check.mangaData) {
          await removeOp(id);
          return { kind: 'handled' };
        }
        mangaData = check.mangaData;
        newIndex = await locateChapter(adapterFor(op), mangaData, chapterId, number);
      }
    }

    if (newIndex === -1) {
      logger.warn('Finished chapter not found in the stored list', { chapterId, number });
      const texts = mangaData.chapterTextList ?? [];
      reportTrackingIssue({
        ...issueBase,
        reason: 'chapter_not_in_list',
        details: {
          mangaId: mangaData.mangaId,
          slugCount: mangaData.slugList.length,
          textCount: texts.length,
          // Matching by number needs the two lists in step
          numberMatchUsable: texts.length === mangaData.slugList.length,
          lastStoredChapter: texts.at(-1) ?? null,
          currentIndex: mangaData.currentIndex,
          refreshed: Boolean(op.refreshStartedAt),
        },
      });
      await finishOp(id, {
        status: 'skipped',
        message: op.refreshStartedAt
          ? `Progress not saved: this chapter of "${op.title}" still isn't in your list after looking for new chapters.`
          : `Progress not saved: this chapter isn't in your list for "${op.title}" yet. It may be newer than the last sync.`,
      });
      return { kind: 'handled' };
    }

    // User setting: which finished chapters may replace the saved chapter
    const mode = await getProgressUpdateMode();
    if (!shouldUpdateProgress(mode, mangaData.currentIndex, newIndex)) {
      logger.info('Not updating progress for this chapter', {
        mode,
        newIndex,
        currentIndex: mangaData.currentIndex,
      });
      // Read without moving the saved chapter: still counts as interacting with the manga
      void sendMessageToBackground({
        type: 'TOUCH_MANGA',
        payload: { mangaId: mangaData.mangaId },
      });
      // Re-finishing the saved chapter changes nothing, so there's nothing to explain
      if (newIndex === mangaData.currentIndex) {
        await finishOp(id, { status: 'skipped', mangaId: mangaData.mangaId });
        return { kind: 'handled' };
      }
      reportTrackingIssue({
        ...issueBase,
        reason: 'progress_rejected',
        details: {
          mangaId: mangaData.mangaId,
          mode,
          currentIndex: mangaData.currentIndex,
          newIndex,
          savedChapter: mangaData.currentChap ?? null,
          finishedChapter: mangaData.chapterTextList?.[newIndex] ?? null,
        },
      });
      const saved = mangaData.currentChap ? `Ch. ${mangaData.currentChap}` : 'your saved chapter';
      await finishOp(id, {
        status: 'skipped',
        mangaId: mangaData.mangaId,
        message:
          mode === 'next'
            ? `Progress not updated: only the chapter right after ${saved} counts (setting in the extension popup).`
            : `Progress not updated: this chapter is before ${saved} (setting in the extension popup).`,
      });
      return { kind: 'handled' };
    }

    // Ready: from here the background owns it (and retries it while it can't reach the server)
    await updateOp(id, {
      phase: 'saving',
      mangaId: mangaData.mangaId,
      newIndex,
      currentIndex: mangaData.currentIndex,
      attempts: 0,
      retryAt: undefined,
    });
    const response = await sendMessageToBackground({ type: 'SAVE_PENDING', payload: { opId: id } });
    // No reply: the background picks it up on its next retry pass
    if (response === undefined) logger.warn('No reply to SAVE_PENDING; left queued', id);
    return { kind: 'handled' };
  } catch (error) {
    logger.error('Resolving a save failed', error);
    await updateOp(id, { retryAt: Date.now() + retryDelay(1) }).catch(() => {});
    return { kind: 'handled' };
  } finally {
    window.clearInterval(beat);
    // Let go, so any page (this one included) can pick it up when it's next due
    await removeBeat(id);
    runningSaves.delete(id);
  }
}

/** Picks up saves whose page went away, or that are due another try. */
async function resumeSaves() {
  for (const op of [...workingOps.values()]) {
    if (!isResolvable(op) || runningSaves.has(op.id)) continue;
    if (await claimSave(op.id)) {
      logger.info('Resuming a progress save', { id: op.id, phase: op.phase });
      void resolveSave(op.id);
    }
  }
}

type TrackingPromptChoice = 'track' | 'later' | 'never';

/** Wording for a "switch sites" prompt instead of the usual "track this" one */
type PromptText = {
  heading: string;
  description: string;
  confirm: string;
  /** Labels for the other two buttons (default "Not now" / "Don't ask again") */
  cancel?: string;
  never?: string;
  /** A link shown under the description */
  link?: { href: string; label: string };
};

function createTrackingPrompt(
  title: string,
  sourceId: string,
  text?: PromptText
): Promise<TrackingPromptChoice> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });

    host.style.position = 'fixed';
    host.style.top = '12px';
    host.style.right = '12px';
    host.style.zIndex = '2147483648';
    host.style.pointerEvents = 'auto';

    const style = document.createElement('style');
    style.textContent = `
      .banner {
        position: fixed;
        top: 0;
        right: 0;
        margin: 12px;
        max-width: min(360px, calc(100vw - 24px));
        background: rgba(15, 23, 42, 0.96);
        color: #f8fafc;
        border-radius: 16px;
        box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25);
        padding: 14px 16px;
        font-family: ui-sans-serif, system-ui, sans-serif;
        display: grid;
        gap: 10px;
        backdrop-filter: blur(12px);
        border: 1px solid rgba(148, 163, 184, 0.16);
      }
      .title {
        font-size: 14px;
        font-weight: 700;
        margin: 0;
      }
      .description {
        font-size: 13px;
        line-height: 1.45;
        margin: 0;
        color: #cbd5e1;
      }
      .buttons {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
      }
      button {
        border: none;
        border-radius: 999px;
        padding: 8px 14px;
        font-size: 12px;
        cursor: pointer;
      }
      .cancel {
        background: rgba(255, 255, 255, 0.08);
        color: #e2e8f0;
      }
      .confirm {
        background: #3b82f6;
        color: white;
      }
      .never {
        background: transparent;
        color: #94a3b8;
        margin-right: auto;
        padding-left: 0;
        padding-right: 0;
      }
      button:hover {
        filter: brightness(1.08);
      }
      .link {
        font-size: 13px;
        color: #93c5fd;
        text-decoration: underline;
        width: fit-content;
      }
    `;

    const banner = document.createElement('div');
    banner.className = 'banner';

    const heading = document.createElement('div');
    heading.className = 'title';
    heading.textContent = text?.heading ?? 'Track this manga?';

    const description = document.createElement('div');
    description.className = 'description';
    description.textContent =
      text?.description ?? `Would you like to start tracking “${title || sourceId}”?`;

    const buttons = document.createElement('div');
    buttons.className = 'buttons';

    const neverButton = document.createElement('button');
    neverButton.className = 'never';
    neverButton.textContent = text?.never ?? "Don't ask again";

    const cancelButton = document.createElement('button');
    cancelButton.className = 'cancel';
    cancelButton.textContent = text?.cancel ?? 'Not now';

    const confirmButton = document.createElement('button');
    confirmButton.className = 'confirm';
    confirmButton.textContent = text?.confirm ?? 'Start tracking';

    buttons.append(neverButton, cancelButton, confirmButton);
    banner.append(heading, description);
    if (text?.link) {
      const link = document.createElement('a');
      link.className = 'link';
      link.href = text.link.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = text.link.label;
      banner.append(link);
    }
    banner.append(buttons);
    shadow.append(style, banner);
    document.documentElement.appendChild(host);

    const cleanup = () => {
      host.remove();
    };

    neverButton.addEventListener('click', () => {
      cleanup();
      resolve('never');
    });

    cancelButton.addEventListener('click', () => {
      cleanup();
      resolve('later');
    });

    confirmButton.addEventListener('click', () => {
      cleanup();
      resolve('track');
    });
  });
}

// "Don't ask again" is kept per manga in chrome.storage; "Not now" lasts for this tab's session.
const MUTED_PROMPTS_KEY = 'trackingPromptMuted';
const promptKey = (siteName: string, sourceId: string) => `${siteName}:${sourceId}`;

function getMutedPrompts(): Promise<Record<string, number>> {
  return new Promise((resolve) =>
    chrome.storage.local.get(MUTED_PROMPTS_KEY, (data) => resolve(data?.[MUTED_PROMPTS_KEY] ?? {}))
  );
}

async function setPromptMuted(key: string, muted: boolean) {
  const current = await getMutedPrompts();
  if (muted) current[key] = Date.now();
  else delete current[key];
  await new Promise<void>((resolve) =>
    chrome.storage.local.set({ [MUTED_PROMPTS_KEY]: current }, () => resolve())
  );
}

function isPromptSnoozed(key: string): boolean {
  try {
    return sessionStorage.getItem(`tomari:promptSnoozed:${key}`) === '1';
  } catch {
    return false;
  }
}

function snoozePrompt(key: string) {
  try {
    sessionStorage.setItem(`tomari:promptSnoozed:${key}`, '1');
  } catch {
    // storage blocked; the prompt will just come back next chapter
  }
}

/**
 * Asks whether to track this manga and records a "Not now" / "Don't ask again" answer.
 * `force` (the popup's Start tracking button) asks even when the prompt was muted.
 */
async function askStartTracking(
  title: string,
  sourceId: string,
  siteName: string,
  force = false,
  text?: PromptText
): Promise<boolean> {
  const key = promptKey(siteName, sourceId);

  if (!force) {
    if (isPromptSnoozed(key)) {
      logger.info('Tracking prompt snoozed for this session', key);
      return false;
    }
    if ((await getMutedPrompts())[key]) {
      logger.info('Tracking prompt muted for this manga', key);
      return false;
    }
  }

  const choice = await createTrackingPrompt(title, sourceId, text);
  if (choice === 'never') {
    await setPromptMuted(key, true);
    showNotification(
      `Won't ask about "${title || sourceId}" again. Use "Start tracking" in the extension popup to add it later.`,
      'info',
      5000
    );
    return false;
  }
  if (choice === 'later') {
    snoozePrompt(key);
    return false;
  }

  await setPromptMuted(key, false);
  return true;
}

/** The manga's name from the adapter, falling back to the tab title. */
function getMangaTitle(adapter: SiteAdapter | null | undefined): string {
  try {
    return adapter?.getTitle?.() || document.title;
  } catch {
    return document.title;
  }
}

type NotificationKind = 'success' | 'error' | 'info';

function showNotification(message: string, kind: NotificationKind, durationMs = 3000) {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });

  host.style.position = 'fixed';
  host.style.bottom = '12px';
  host.style.right = '12px';
  host.style.zIndex = '2147483648';
  host.style.pointerEvents = 'none';

  const style = document.createElement('style');
  style.textContent = `
    .toast {
      position: fixed;
      bottom: 0;
      right: 0;
      margin: 12px;
      max-width: min(320px, calc(100vw - 24px));
      padding: 12px 16px;
      border-radius: 8px;
      font-family: ui-sans-serif, system-ui, sans-serif;
      font-size: 13px;
      font-weight: 500;
      backdrop-filter: blur(12px);
      border: 1px solid rgba(148, 163, 184, 0.16);
      animation: slideIn 0.3s ease-out;
    }
    .success {
      background: rgba(34, 197, 94, 0.96);
      color: #dcfce7;
    }
    .error {
      background: rgba(239, 68, 68, 0.96);
      color: #fee2e2;
    }
    .info {
      background: rgba(15, 23, 42, 0.96);
      color: #e2e8f0;
    }
    @keyframes slideIn {
      from {
        transform: translateY(100%);
        opacity: 0;
      }
      to {
        transform: translateY(0);
        opacity: 1;
      }
    }
  `;

  const toast = document.createElement('div');
  toast.className = `toast ${kind}`;
  toast.textContent = message;

  shadow.append(style, toast);
  document.documentElement.appendChild(host);

  setTimeout(() => {
    host.remove();
  }, durationMs);
}

async function handleChapterCompletion(adapter: SiteAdapter, data: any) {
  // Read everything about the finished chapter now, before the first await. Readers that change
  // chapters client-side (MangaFire, MangaDot, Atsumaru...) may already be on the next chapter by
  // the time the lookups below return, and from then on the page describes that chapter instead.
  const chapterId = adapter.getChapterId();
  const chapterNumber = adapter.getChapterNumber?.() ?? null;
  const title = getMangaTitle(adapter);
  const url = location.href;
  const siteName = adapter.getSiteName();
  const sourceIdPending = Promise.resolve(adapter.getSourceId());

  const sourceId = await sourceIdPending;
  if (!sourceId || /^unknown$/i.test(sourceId)) {
    logger.warn('Could not determine source ID');
    reportTrackingIssue({
      site: siteName,
      chapterId,
      chapterNumber,
      url,
      title,
      reason: 'no_source_id',
      sourceId: sourceId || null,
    });
    return;
  }

  const currentPage = data.currentPage ?? 0;
  const totalPages = data.totalPages ?? 0;
  const timeSpent = data.timeSpent ?? 0;

  // Stored before anything else is asked, so a full page load to the next chapter (or a closed
  // tab) doesn't lose it: the next page of any supported site finishes it
  const op: PendingOp = {
    id: newOpId('save'),
    kind: 'save',
    phase: 'resolving',
    sourceId,
    siteName,
    title,
    chapterId,
    chapterNumber,
    url,
    timeSpent,
    startedAt: Date.now(),
    status: 'working',
  };
  await putBeat(op.id, PAGE_ID);
  await putOp(op);
  noteOp(op);
  if (indicatorBase !== 'tracking' && indicatorBase !== 'read') updateTrackingIndicator('checking');

  logger.info('Chapter finished; looking it up', { sourceId, siteName, currentPage, totalPages });
  const outcome = await resolveSave(op.id);
  if (outcome.kind !== 'untracked') return;
  const { linked } = outcome;
  updateTrackingIndicator('watching');

  // Still being added (maybe from the previous chapter): don't ask again
  if (hasWorkingAdd(sourceId)) {
    showNotification(
      `"${title || sourceId}" is still being added to your list. Progress saves for chapters you finish after that.`,
      'info',
      6000
    );
    return;
  }

  try {
    // Tracked from another site: offer to move it here instead of adding a second entry
    const shouldTrack = await askStartTracking(
      title,
      sourceId,
      siteName,
      false,
      switchPromptText(linked)
    );
    if (!shouldTrack) {
      logger.info('Not tracking manga', sourceId);
      return;
    }

    logger.info('Starting tracking for manga', {
      sourceId,
      siteName,
      title,
      switchFrom: linked?.mangaId,
    });
    await startAdd(sourceId, siteName, url, title, currentPage, totalPages, linked?.mangaId);
  } catch (error) {
    logger.error('Starting tracking failed', error);
    showNotification("Couldn't reach the tracking server", 'error', 5000);
  }
}

function getNavigationPath(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);

  if (
    location.hostname.includes('mangadex.org') &&
    segments[0] === 'chapter' &&
    segments.length > 2
  ) {
    segments.pop();
  }

  return `/${segments.join('/')}`;
}

async function main() {
  let adapter = getAdapter();

  try {
    const indicatorSettings = await new Promise<any>((resolve) =>
      chrome.storage.local.get(
        ['trackingIndicatorCollapsed', 'trackingIndicatorDisabled'],
        (settings) => resolve(settings)
      )
    );
    trackingIndicatorCollapsed = indicatorSettings?.trackingIndicatorCollapsed === true;
    trackingIndicatorDisabled = indicatorSettings?.trackingIndicatorDisabled === true;

    // Pending adds/saves (possibly started on the previous chapter): listen before resuming,
    // so a result that lands while this page is still loading isn't missed
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [key, change] of Object.entries(changes)) {
        if (isOpKey(key)) handleOpChange(key.slice(key.indexOf(':') + 1), change.newValue ?? null);
      }
    });
    void syncPendingOps();
    // Saves left by a page that went away (or waiting to retry): cheap unless one is due
    window.setInterval(() => {
      for (const op of workingOps.values()) {
        if (isResolvable(op)) {
          void resumeSaves();
          return;
        }
      }
    }, 3000);

    let tracker: any = null;
    let trackerGeneration = 0;

    async function startTracker() {
      if (tracker || !adapter) return;
      const trackerAdapter = adapter;
      const generation = trackerGeneration;
      // Identify the page's manga right away (the tracker may take a while to find the end of
      // the chapter), so an add/save still running from the previous chapter shows immediately
      pageAdapter = trackerAdapter;
      void Promise.resolve(trackerAdapter.getSourceId())
        .then((sourceId) => {
          if (generation === trackerGeneration && trackerAdapter === adapter) {
            pageSourceId = sourceId;
            refreshTrackingIndicator();
          }
        })
        .catch(() => {});
      try {
        const nextTracker = await trackerAdapter.createTracker((data) => {
          logger.info('Chapter completed', data);
          handleChapterCompletion(trackerAdapter, data);
        });

        if (generation !== trackerGeneration || trackerAdapter !== adapter) {
          nextTracker.stop();
          return;
        }

        tracker = nextTracker;
        // No element to watch: the chapter can never complete on this page
        if (!nextTracker.target) {
          const issue = {
            reason: 'tracker_not_found' as const,
            site: trackerAdapter.getSiteName(),
            chapterId: trackerAdapter.getChapterId(),
            chapterNumber: trackerAdapter.getChapterNumber?.() ?? null,
            url: location.href,
            title: getMangaTitle(trackerAdapter),
          };
          void Promise.resolve(trackerAdapter.getSourceId())
            .catch(() => null)
            .then((sourceId) => reportTrackingIssue({ ...issue, sourceId }));
        }
        tracker.start();
        updateTrackingIndicator('checking');
        void Promise.resolve(trackerAdapter.getSourceId())
          .then((sourceId) => isTrackingManga(sourceId, trackerAdapter.getSiteName()))
          .then(({ isTracking, error }) => {
            if (tracker === nextTracker) {
              // No answer isn't "not tracked": don't show it as unsaved (or offer to add it)
              updateTrackingIndicator(error ? 'unknown' : isTracking ? 'tracking' : 'watching');
            }
          })
          .catch((err) => logger.warn('Unable to check tracking state', err));
        logger.info('Tracker started');
      } catch (err) {
        logger.warn('Failed to create/start tracker', err);
      }
    }

    function stopTracker() {
      trackerGeneration += 1;
      try {
        tracker?.stop?.();
      } catch (err) {
        // ignore
      }
      tracker = null;
      resetPageIndicator();
      logger.info('Tracker stopped');
    }

    async function isTrackingPaused() {
      const storage = await new Promise<any>((resolve) =>
        chrome.storage.local.get('trackingPaused', (res) => resolve(res))
      );
      return storage?.trackingPaused === true;
    }

    async function restartTrackerForNavigation() {
      stopTracker();
      adapter = getAdapter();

      if (!adapter) {
        logger.info('No adapter for new path');
        return;
      }

      void showLoginWarningIfNeeded();
      if (!(await isTrackingPaused())) await startTracker();
    }

    let previousPath = getNavigationPath(location.pathname);

    const handleNavigation = () => {
      const nextPath = getNavigationPath(location.pathname);
      if (nextPath === previousPath) return;
      previousPath = nextPath;
      void restartTrackerForNavigation();
    };

    // The site's own history.pushState / replaceState can't be hooked from this (isolated)
    // world, but the Navigation API reports them to every world: a client-side chapter change
    // is picked up at once. The 500 ms check below covers browsers without it.
    onUrlChange(handleNavigation);
    window.addEventListener('popstate', handleNavigation);
    window.setInterval(() => {
      if (getNavigationPath(location.pathname) !== previousPath) handleNavigation();
    }, 500);

    if (!adapter) {
      logger.warn('No adapter');
    } else {
      void showLoginWarningIfNeeded();
    }


    // Respect a global pause flag stored in chrome.storage.local
    if (adapter && !(await isTrackingPaused())) {
      await startTracker();
    } else if (adapter) {
      logger.info('Tracking is paused, not starting tracker');
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.trackingIndicatorDisabled) {
        trackingIndicatorDisabled = changes.trackingIndicatorDisabled.newValue === true;
        if (trackingIndicatorDisabled) hideTrackingIndicator();
        else refreshTrackingIndicator();
      }
      if (changes.trackingPaused) {
        const newVal = changes.trackingPaused.newValue === true;
        if (newVal) stopTracker();
        else if (adapter) startTracker();
      }
    });
  } catch (err) {
    logger.warn('Adapter did not provide a tracker or failed to create one', err);
  }
}

// Listen for messages from the popup (menu)
chrome.runtime.onMessage.addListener((msg: any, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'GET_PAGE_INFO') {
        const adapter = getAdapter();
        const sourceId = (await adapter?.getSourceId?.()) ?? null;
        const siteName = adapter?.getSiteName?.() ?? null;
        const title = getMangaTitle(adapter);
        const url = location.href;

        if (!sourceId) {
          sendResponse({});
          return;
        }

        const { isTracking, mangaData, error } = await isTrackingManga(
          sourceId,
          siteName || 'unknown'
        );
        // Also what the popup's "Copy debug info" shows, so a summary rather than whole lists
        const texts = mangaData?.chapterTextList ?? [];
        sendResponse({
          sourceId,
          siteName,
          title,
          url,
          isTracking,
          checkError: error ?? null,
          chapterId: adapter?.getChapterId() ?? null,
          chapterNumber: adapter?.getChapterNumber?.() ?? null,
          indicator: trackingIndicatorState,
          manga: mangaData
            ? {
                mangaId: mangaData.mangaId,
                currentIndex: mangaData.currentIndex,
                currentChap: mangaData.currentChap,
                chapters: mangaData.slugList?.length ?? 0,
                firstChapter: texts[0] ?? null,
                lastChapter: texts.at(-1) ?? null,
                chapterInList: adapter
                  ? mangaData.slugList?.includes(adapter.getChapterId()) ?? false
                  : null,
              }
            : null,
        });
        return;
      }

      if (msg.type === 'OPEN_TRACK_PROMPT') {
        const adapter = getAdapter();
        const sourceId = (await adapter?.getSourceId?.()) ?? null;
        const title = getMangaTitle(adapter);
        if (!sourceId) {
          sendResponse({ started: false });
          return;
        }

        const siteName = adapter?.getSiteName?.() ?? '';
        const { linked, isTracking, error } = await isTrackingManga(sourceId, siteName || 'unknown');
        // Can't tell whether it's tracked already: adding now could make a second entry
        if (error || isTracking) {
          showNotification(
            error
              ? "Couldn't check whether this manga is tracked. Try again in a moment."
              : 'This manga is already in your list.',
            'info',
            5000
          );
          sendResponse({ started: false, error });
          return;
        }
        // Asked for explicitly from the popup, so show it even if this manga's prompt was muted
        const should = await askStartTracking(
          title,
          sourceId,
          siteName,
          true,
          switchPromptText(linked)
        );
        if (!should) {
          sendResponse({ started: false });
          return;
        }

        // The popup closes long before an add finishes; progress shows on the page
        await startAdd(sourceId, siteName, location.href, title, 0, 0, linked?.mangaId);
        sendResponse({ started: true });
        return;
      }

      if (msg.type === 'TRACKING_PAUSED_CHANGED') {
        const paused = Boolean(msg.payload?.paused);
        chrome.storage.local.set({ trackingPaused: paused });
        sendResponse({ success: true });
        return;
      }
    } catch (err) {
      console.error(err);
      sendResponse({ error: String(err) });
    }
  })();
  return true;
});

main();
