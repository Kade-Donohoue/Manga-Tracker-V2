import { SiteAdapter } from '../core/types';
import { titleBefore } from '../core/pageTitle';
import { selectorEndTracker } from '../core/trackers/endMarkerTracker';

export const asuraAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('asurascans') && url.pathname.includes('/chapter/'),
  getSourceId: () => {
    const comicSlug = location.pathname.split('/').filter(Boolean)[1] ?? '';
    return comicSlug.slice(0, comicSlug.lastIndexOf('-')) || 'Unknown';
  },
  getSiteName: () => 'asura',
  // "Logging Out Is Too Hard Chapter 19 - Read Online | Asura Scans"
  getTitle: () => titleBefore(/\s+Chapter\s+[\d.]+/i),
  getChapterId: () => location.pathname.split('/').at(-1) ?? location.pathname,

  // The Prev/Next chapter buttons under the last page
  createTracker: selectorEndTracker('a[href*="/chapter/"] > span.leading-none', {
    site: 'asura',
  }),
};
