import '../content/index';

export const config = {
  matches: [
    '*://*.mangafire.to/*',
    '*://*.manganato.gg/*',
    '*://*.asurascans.com/*',
    '*://*.mangadex.org/*',
    '*://*.comix.to/*',
    '*://*.mangadot.net/*',
  ],
  run_at: 'document_idle',
};
