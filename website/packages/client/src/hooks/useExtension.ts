import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isChrome, isChromium, isEdge, isFirefox, isMobile, isOpera } from 'react-device-detect';
import { queryClient } from '../queryClient';
import { EXTENSION_LINKS, fetchPath } from '../vars';
import { SYNC_QUERY_KEY } from './useSyncPoll';

/*
 * Talks to the extension's content script on this site (extension/src/contents/tomari-site.ts;
 * the message shapes are in extension/src/shared/siteBridge.ts). Messages are only hints, never
 * data: "the extension is installed" and "something changed, check the server", so a forged one
 * can't do more than show a wrong badge or trigger a refetch.
 */

const EXT_SOURCE = 'tomari-ext';
const WEB_SOURCE = 'tomari-web';
/** No HELLO within this long after our PING: treat the extension as not installed */
const DETECT_TIMEOUT_MS = 1500;

export type ExtensionBrowser = 'chrome' | 'firefox';

export type ExtensionState =
  | { status: 'detecting' }
  | { status: 'missing' }
  | { status: 'installed'; version: string; browser: ExtensionBrowser; signedIn: boolean };

let state: ExtensionState = { status: 'detecting' };
const listeners = new Set<() => void>();
let started = false;

function setState(next: ExtensionState) {
  state = next;
  listeners.forEach((l) => l());
}

function onMessage(event: MessageEvent) {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || data.source !== EXT_SOURCE) return;

  if (data.type === 'HELLO' && typeof data.version === 'string') {
    setState({
      status: 'installed',
      version: data.version,
      // This page runs in the same browser as the extension, so trust our own check first:
      // extensions up to 1.3.0 call themselves Firefox in newer Chrome (it defines `browser`)
      browser: detectExtensionBrowser() ?? (data.browser === 'firefox' ? 'firefox' : 'chrome'),
      signedIn: Boolean(data.signedIn),
    });
  } else if (data.type === 'DATA_CHANGED') {
    // Ask the server what changed now instead of waiting for the next poll; the sync poll then
    // refetches exactly the affected queries.
    queryClient.invalidateQueries({ queryKey: SYNC_QUERY_KEY });
  }
}

/** Starts listening for the extension. Safe to call more than once. */
export function startExtensionBridge() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('message', onMessage);
  pingExtension();
}

/** Asks the extension to (re)announce itself, e.g. to pick up a sign-in made in its popup. */
export function pingExtension() {
  window.postMessage({ source: WEB_SOURCE, type: 'PING' }, window.location.origin);
  setTimeout(() => {
    if (state.status === 'detecting') setState({ status: 'missing' });
  }, DETECT_TIMEOUT_MS);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the extension is installed in this browser, and its version. */
export function useExtension(): ExtensionState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Which install the current browser should get, or null when the extension can't run here. */
export function detectExtensionBrowser(): ExtensionBrowser | null {
  if (isMobile) return null;
  if (isFirefox) return 'firefox';
  // Brave and Vivaldi report as Chrome
  if (isChrome || isChromium || isEdge || isOpera) return 'chrome';
  return null;
}

export type ExtensionLatest = {
  chrome: string | null;
  firefox: string | null;
  firefoxUrl: string | null;
};

export function useExtensionLatest() {
  return useQuery<ExtensionLatest>({
    queryKey: ['extensionLatest'],
    queryFn: async () => {
      const resp = await fetch(`${fetchPath}/api/extension/latest`);
      if (!resp.ok) throw new Error('Unable to check the latest extension version');
      return resp.json();
    },
    staleTime: 60 * 60 * 1000,
    retry: 1,
    meta: { disableToast: true },
  });
}

/** Install link for a browser; null when there's nothing to install yet. */
export function extensionInstallUrl(
  browser: ExtensionBrowser,
  latest: ExtensionLatest | undefined
): string | null {
  return browser === 'chrome' ? EXTENSION_LINKS.chrome : (latest?.firefoxUrl ?? null);
}

/** -1 / 0 / 1, comparing dotted numeric versions ("1.10.0" > "1.9.2"). */
export function compareVersions(a: string, b: string) {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** The newer version available for the installed extension, or null if it's current. */
export function useExtensionUpdate(): string | null {
  const ext = useExtension();
  const { data: latest } = useExtensionLatest();
  if (ext.status !== 'installed' || !latest) return null;
  const newest = latest[ext.browser];
  return newest && compareVersions(newest, ext.version) > 0 ? newest : null;
}
