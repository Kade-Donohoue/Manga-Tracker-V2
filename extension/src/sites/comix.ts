import { SiteAdapter } from '../core/types';
import { titleBefore } from '../core/pageTitle';
import { selectorEndTracker } from '../core/trackers/endMarkerTracker';

export const comixAdapter: SiteAdapter = {
  matches: (url) => url.hostname.includes('comix') && url.pathname.includes('-chapter-'),

  getSourceId: () => {
    const match = location.pathname.match(/^\/title\/([a-zA-Z0-9]+)-/);

    const id = match?.[1];

    return id ?? location.pathname;
  },
  getSiteName: () => 'comix',
  // "Revolutionary Princess Eve · Ch.132"
  getTitle: () => titleBefore(/\s+·\s+Ch\./),
  getChapterId: () => location.pathname.split('/').at(-1) ?? location.pathname,

  // Slugs are "{uploadId}-chapter-{number}". The server keeps one upload per chapter number
  // (official group, then votes), so a different group's upload of the same chapter won't be in
  // the list by id; fall back to matching the chapter number.
  findChapterIndex: (slugList, chapterId) => {
    const exact = slugList.indexOf(chapterId);
    if (exact !== -1) return exact;

    const numberOf = (slug: string) => {
      const n = /-chapter-(\d+(?:\.\d+)?)/.exec(slug)?.[1];
      return n === undefined ? NaN : Number(n);
    };
    const current = numberOf(chapterId);
    if (Number.isNaN(current)) return -1;
    return slugList.findIndex((slug) => numberOf(slug) === current);
  },

  // .rpage-strip-comments wraps the end-of-chapter block (.rpage-chap-ending). The inner block
  // isn't always rendered (seen on chapters whose Next button is disabled), so prefer the wrapper;
  // querySelector returns it first since it comes first in the document.
  createTracker: selectorEndTracker('.rpage-strip-comments, div.rpage-chap-ending', {
    site: 'comix',
  }),
};
