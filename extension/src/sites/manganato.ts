import { SiteAdapter } from '../core/types';
import { titleBefore } from '../core/pageTitle';
import { selectorEndTracker } from '../core/trackers/endMarkerTracker';

export const manganatoAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('manganato') && url.pathname.includes('/chapter-'),

  getSourceId: () => location.pathname.split('/')[2],
  getSiteName: () => 'manganato',
  // "The Dark Mage’s Return to Enlistment Chapter 113 - Read Online Free | MangaNato"
  getTitle: () => titleBefore(/\s+Chapter\s+[\d.]+/i),
  getChapterId: () => location.pathname.split('-').at(-1) ?? location.pathname,

  createTracker: selectorEndTracker('div#btn-navigation-bottom', { site: 'manganato' }),
};
