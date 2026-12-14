import type { Message } from '../shared/messaging';
import { authClient } from '../auth/auth-client';
import { updateOp } from '../shared/pendingOps';
import { notifySite } from '../shared/siteBridge';
import { BACKEND_URL, reportIssue, sendPost } from './api';
import { drainSaves, sendPendingSave, setUpSaveRetries } from './saves';

setUpSaveRetries();

async function fetchUserCategories() {
  return sendPost('/api/data/pull/pullUserCategories', {});
}

async function addManga(url: string, userCat: string, switchFrom?: string) {
  return sendPost('/api/data/add/addManga', {
    urls: [url],
    userCat,
    ...(switchFrom && { switchFrom }),
  });
}

async function checkAddStatus(batchId: string, fetchIds: string[]) {
  return sendPost('/api/data/add/checkStatus', { batchId, fetchIds });
}

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  const handle = async () => {
    try {
      if (msg.type === 'GET_SESSION') {
        const session = await authClient.getSession();
        sendResponse({ authenticated: Boolean(session.data) });
        // Pages ask on every load: a good moment for saves that are due a retry
        if (session.data) void drainSaves();
        return;
      }

      if (msg.type === 'OPEN_SIGN_IN') {
        chrome.tabs.create({ url: `${BACKEND_URL}/sign-in` });
        sendResponse({ success: true });
        return;
      }

      // The save's details are on its pending op, which also gets the outcome, since the page
      // that asked may have navigated away (e.g. to the next chapter) before this finishes.
      if (msg.type === 'SAVE_PENDING') {
        sendResponse(await sendPendingSave(msg.payload.opId));
        return;
      }

      // No sync bump on the server (like the website's own detail-view close), so open site
      // tabs pick the new "last interacted" order up on their next load
      if (msg.type === 'TOUCH_MANGA') {
        const response = await sendPost('/api/data/update/updateInteractTime', {
          mangaId: msg.payload.mangaId,
          newTime: Date.now(),
        });
        sendResponse({ ok: response.ok });
        return;
      }

      // started: false when the manga was refreshed recently (startedAt says when)
      if (msg.type === 'REFRESH_CHAPTERS') {
        const response = await sendPost('/api/data/update/refreshChapters', {
          mangaId: msg.payload.mangaId,
        });
        sendResponse({
          ok: response.ok,
          started: response.data?.started === true,
          startedAt: typeof response.data?.startedAt === 'number' ? response.data.startedAt : null,
          error: response.ok ? undefined : response.data?.message || `HTTP ${response.status}`,
        });
        return;
      }

      if (msg.type === 'CHECK_TRACKING') {
        let response: Awaited<ReturnType<typeof sendPost>>;
        try {
          response = await sendPost('/api/data/pull/isTracking', {
            sourceId: msg.payload.sourceId,
          });
        } catch (error) {
          // Unreachable: "not tracked" would be a guess, so say the check failed instead
          sendResponse({ isTracking: false, error: 'unreachable', linked: null });
          return;
        }
        // Signed out is expected (the content script asks to sign in); anything else means
        // there's no answer, and the page must not treat a tracked manga as untracked
        const failed = !response.ok && response.status !== 401;
        if (failed) {
          void reportIssue({
            reason: 'tracking_check_failed',
            site: msg.payload.siteName,
            sourceId: msg.payload.sourceId,
            url: sender.tab?.url ?? null,
            details: {
              status: response.status,
              error: String(response.data?.message ?? response.data?.error ?? '').slice(0, 300),
            },
          });
        }

        sendResponse({
          isTracking: response.ok && response.data?.tracking === true,
          ...(failed && { error: `HTTP ${response.status}` }),
          mangaData: response.data?.tracked,
          // The same series tracked from another site (missing from older backends)
          linked: response.data?.linked ?? null,
        });
        return;
      }

      if (msg.type === 'REPORT_TRACKING_ISSUE') {
        await reportIssue(msg.payload);
        sendResponse({ success: true });
        return;
      }

      if (msg.type === 'FETCH_CATEGORIES') {
        const response = await fetchUserCategories();
        if (!response.ok) {
          sendResponse({
            success: false,
            error: response.data?.message || `HTTP ${response.status}`,
          });
          return;
        }

        sendResponse({ success: true, cats: response.data?.cats ?? [] });
        return;
      }

      // Queues the add and answers right away with the fetch ids. Fetching a manga can take
      // minutes (long chapter lists), so the content script polls CHECK_ADD_STATUS for the
      // outcome; short messages also keep this service worker alive, where one long wait wouldn't.
      if (msg.type === 'ADD_TRACKING') {
        const { opId } = msg.payload;
        const userCat = msg.payload.userCat ?? 'reading';
        const addResponse = await addManga(msg.payload.url, userCat, msg.payload.switchFrom);

        if (!addResponse.ok) {
          const error = addResponse.data?.message || `HTTP ${addResponse.status}`;
          if (opId) await updateOp(opId, { status: 'failed', error, finishedAt: Date.now() });
          sendResponse({ success: false, error });
          return;
        }

        const batchId: string | undefined = addResponse.data?.batchId;
        const fetchIds: string[] = Array.isArray(addResponse.data?.enqueued)
          ? addResponse.data.enqueued.map((item: any) => item.fetchId)
          : [];
        // Kumo reports refused URLs as `rejected` (with a reason)
        const rejected: { url: string; reason: string }[] = addResponse.data?.rejected ?? [];

        if (!batchId || batchId === '-1' || fetchIds.length === 0) {
          const error = rejected[0]?.reason || 'the server did not accept this manga';
          if (opId) await updateOp(opId, { status: 'failed', error, finishedAt: Date.now() });
          sendResponse({ success: false, error });
          return;
        }

        // Pages waiting on this add (including ones loaded after it started) poll with these
        if (opId) await updateOp(opId, { batchId, fetchIds });
        sendResponse({ success: true, batchId, fetchIds });
        return;
      }

      if (msg.type === 'RESOLVE_DUPLICATE') {
        const response = await sendPost('/api/data/update/resolveDuplicate', msg.payload);
        if (response.ok) await notifySite('manga');
        sendResponse({
          ok: response.ok,
          error: response.ok ? undefined : response.data?.message || `HTTP ${response.status}`,
        });
        return;
      }

      // statuses: 'processing' until the fetch finishes, then 'Success' or 'failed';
      // 'unknown' when the status record is missing or expired
      if (msg.type === 'CHECK_ADD_STATUS') {
        const result = await checkAddStatus(msg.payload.batchId, msg.payload.fetchIds);
        if (!result.ok) {
          sendResponse({
            ok: false,
            error: result.data?.message || `Status request failed: ${result.status}`,
          });
          return;
        }
        const statuses: { status?: string }[] = result.data?.status ?? [];
        // The manga is in the library now; open site tabs can show it
        if (statuses.some((s) => s.status === 'Success')) await notifySite('manga');
        sendResponse({ ok: true, status: statuses });
        return;
      }
    } catch (error) {
      console.error(error);
      const opId = (msg as any)?.payload?.opId;
      if (opId && msg.type === 'ADD_TRACKING') {
        await updateOp(opId, {
          status: 'failed',
          error: "couldn't reach the tracking server",
          finishedAt: Date.now(),
        }).catch(() => {});
      }
      sendResponse({ success: false, error: String(error) });
    }
  };

  handle();
  return true;
});
