/**
 * Link between the extension and the Tomari website, so the site can tell the extension is
 * installed (and which version) and refresh its data as soon as the extension saves something.
 *
 * - background: after a save, writes SITE_CHANGE_KEY to chrome.storage.local (notifySite).
 * - contents/tomari-site.ts: runs on the website, relays storage changes to the page and
 *   answers the page's pings, all with window.postMessage.
 *
 * The page treats every message as a hint only ("you're installed", "go refetch"), never as
 * data, so a page script forging one can't do anything the user couldn't by reloading.
 * Keep the message shapes in sync with the website's src/hooks/useExtension.ts.
 */

export const EXT_SOURCE = 'tomari-ext';
export const WEB_SOURCE = 'tomari-web';

/** chrome.storage.local key the background bumps after each save */
export const SITE_CHANGE_KEY = 'siteDataChanged';

export type SiteScope = 'manga';

export type ExtToPage =
  | {
      source: typeof EXT_SOURCE;
      type: 'HELLO';
      version: string;
      browser: 'chrome' | 'firefox';
      signedIn: boolean;
    }
  | { source: typeof EXT_SOURCE; type: 'DATA_CHANGED'; scope: SiteScope };

export type PageToExt = { source: typeof WEB_SOURCE; type: 'PING' };

/** Tells content scripts on open website tabs that this scope changed on the server. */
export async function notifySite(scope: SiteScope) {
  try {
    await chrome.storage.local.set({ [SITE_CHANGE_KEY]: { scope, at: Date.now() } });
  } catch {
    // Only makes the site refresh sooner; its own poll catches the change anyway
  }
}
