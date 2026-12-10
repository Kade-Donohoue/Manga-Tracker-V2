import { logger } from '../shared/logger';
import type { Message } from '../shared/messaging';
import { authClient } from '../auth/auth-client';
import { updateOp } from '../shared/pendingOps';
import { notifySite } from '../shared/siteBridge';

const BACKEND_URL = process.env.PLASMO_PUBLIC_BACKEND_URL ?? 'https://manga.kdonohoue.com';

// const session = getSession();

// async function getSession() {
//   const response = await fetch(extensionApiPath('/api/auth/session'), {
//     method: 'GET',
//     credentials: 'include',
//   });

//   if (!response.ok) {
//     logger.error('Failed to fetch session:', response.status, response.statusText);
//     return null;
//   }

//   const data = await response.json().catch(() => ({}));
//   return data?.session ?? null;
// }

function extensionApiPath(path: string) {
  return `${BACKEND_URL}${path}`;
}

async function sendPost(path: string, body: unknown) {
  const session = await authClient.getSession();
  if (!session.data) {
    return { ok: false, status: 401, data: { message: 'You must be signed in.' } };
  }

  const response = await fetch(extensionApiPath(path), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify(body),
  });

  const json = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data: json };
}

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
        return;
      }

      if (msg.type === 'OPEN_SIGN_IN') {
        chrome.tabs.create({ url: `${BACKEND_URL}/sign-in` });
        sendResponse({ success: true });
        return;
      }

      // msg.mangaData =  {mangaId: string, currentIndex: number, currentChap:string, slugList: string[]}
      // The outcome is also written to the pending op, since the page that asked may have
      // navigated away (e.g. to the next chapter) before this finishes.
      if (msg.type === 'CHAPTER_REACHED') {
        const { opId } = msg.payload;
        const response = await sendPost('/api/data/update/updateCurrentIndex', {
          mangaId: msg.payload.mangaData.mangaId,
          newIndex: msg.payload.newIndex,
          // Raw time on the chapter (ms); the server filters outliers when computing stats.
          // Omitted when unknown so it isn't recorded as a zero-length read.
          ...(msg.payload.timeSpent > 0 && { timeSpent: Math.round(msg.payload.timeSpent) }),
        });

        if (!response.ok || response.data?.message !== 'Success') {
          const error = response.data?.message || response.data?.error || `HTTP ${response.status}`;
          if (opId) await updateOp(opId, { status: 'failed', error, finishedAt: Date.now() });
          sendResponse({ success: false, error });
          return;
        }

        if (opId) await updateOp(opId, { status: 'saved', finishedAt: Date.now() });
        await notifySite('manga');
        sendResponse({ success: true, message: response.data?.message });
        return;
      }

      if (msg.type === 'CHECK_TRACKING') {
        const response = await sendPost('/api/data/pull/isTracking', {
          sourceId: msg.payload.sourceId,
        });

        sendResponse({
          isTracking: response.ok && response.data?.tracking === true,
          mangaData: response.data?.tracked,
          // The same series tracked from another site (missing from older backends)
          linked: response.data?.linked ?? null,
        });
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
      if (opId && (msg.type === 'ADD_TRACKING' || msg.type === 'CHAPTER_REACHED')) {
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
