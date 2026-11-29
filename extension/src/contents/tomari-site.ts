import type { PlasmoCSConfig } from 'plasmo';
import type { Message } from '../shared/messaging';
import {
  EXT_SOURCE,
  SITE_CHANGE_KEY,
  WEB_SOURCE,
  type ExtToPage,
  type PageToExt,
  type SiteScope,
} from '../shared/siteBridge';

// The site's own origins only. Both are already in host_permissions (the API lives there), so
// this adds no new permission prompt.
export const config: PlasmoCSConfig = {
  matches: ['https://manga.kdonohoue.com/*', 'https://devmanga.kdonohoue.com/*'],
  run_at: 'document_start',
};

const version = chrome.runtime.getManifest().version;
// Firefox has `browser`; Chrome only has `chrome`
const browserName: 'chrome' | 'firefox' =
  typeof (globalThis as { browser?: unknown }).browser !== 'undefined' ? 'firefox' : 'chrome';

function post(msg: ExtToPage) {
  window.postMessage(msg, window.location.origin);
}

async function isSignedIn() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_SESSION' } satisfies Message);
    return Boolean(res?.authenticated);
  } catch {
    return false;
  }
}

async function hello() {
  post({
    source: EXT_SOURCE,
    type: 'HELLO',
    version,
    browser: browserName,
    signedIn: await isSignedIn(),
  });
}

// Readable before any script runs, for checks that can't wait for a message
document.documentElement.dataset.tomariExtension = version;

// The page pings when its listener is ready, so a HELLO sent before React mounted isn't lost
window.addEventListener('message', (event: MessageEvent<PageToExt>) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (event.data?.source !== WEB_SOURCE) return;
  if (event.data.type === 'PING') void hello();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[SITE_CHANGE_KEY]?.newValue) return;
  const { scope } = changes[SITE_CHANGE_KEY].newValue as { scope: SiteScope };
  post({ source: EXT_SOURCE, type: 'DATA_CHANGED', scope });
});

void hello();
