import { logger } from '../shared/logger';
import { authClient } from '../auth/auth-client';
import { addLocalIssue, type TrackingIssue } from '../shared/trackingIssues';

export const BACKEND_URL = process.env.PLASMO_PUBLIC_BACKEND_URL ?? 'https://manga.kdonohoue.com';

export function extensionApiPath(path: string) {
  return `${BACKEND_URL}${path}`;
}

export type PostResult = { ok: boolean; status: number; data: any };

/** POST as the signed-in user. 401 without a request when signed out; throws if unreachable. */
export async function sendPost(path: string, body: unknown): Promise<PostResult> {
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

/** Worth trying again later: the server (or the network) failed, not the request */
export const isTransient = (status: number) => status === 0 || status === 429 || status >= 500;

/**
 * Record a tracking failure: always locally (the popup's "Recent problems"), and on the website
 * when signed in (its admin page). Never throws: reporting must not get in the way of tracking.
 */
export async function reportIssue(issue: Omit<TrackingIssue, 'at' | 'version'>) {
  const full: TrackingIssue = {
    ...issue,
    at: Date.now(),
    version: chrome.runtime.getManifest().version,
  };
  try {
    await addLocalIssue(full);
  } catch (err) {
    logger.warn('Could not store tracking issue', err);
  }
  try {
    const session = await authClient.getSession();
    if (!session.data) return;
    const { title: _title, ...report } = full;
    await fetch(extensionApiPath('/api/extension/report'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(report),
    });
  } catch (err) {
    logger.warn('Could not report tracking issue', err);
  }
}
