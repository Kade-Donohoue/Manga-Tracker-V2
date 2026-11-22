/**
 * Sites the scraping server can add manga from (keep in sync with the enabled sites in
 * puppeteerServer/puppeteerScripts/sites.ts). `hosts` are matched against bookmark URLs.
 */
export const supportedSites = [
  { name: 'Manganato', url: 'https://www.manganato.gg/', hosts: ['manganato'] },
  { name: 'Asura Scans', url: 'https://asuracomic.net/', hosts: ['asuracomic', 'asurascans'] },
  { name: 'MangaFire', url: 'https://mangafire.to/home', hosts: ['mangafire'] },
  { name: 'Mangadex', url: 'https://mangadex.org/', hosts: ['mangadex'] },
  { name: 'Comix', url: 'https://comix.to/home', hosts: ['comix'] },
  { name: 'MangaDot', url: 'https://mangadot.net/', hosts: ['mangadot'] },
  // { name: 'MangaPark', url: 'https://mangapark.org/', hosts: ['mangapark'] },
  // { name: 'Bato', url: 'https://bato.to/', hosts: ['bato'] },
];

/** Whether a bookmark URL looks like a manga page worth importing. */
export function isMangaUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.includes('manga')) return true;

  try {
    const host = new URL(lower).hostname;
    return supportedSites.some((site) => site.hosts.some((h) => host.includes(h)));
  } catch {
    return false;
  }
}

/**
 * Display name of the site a manga URL belongs to: the supported-site name when the host
 * matches, otherwise the bare hostname (e.g. older manga from since-removed sites).
 */
export function siteNameForUrl(url: string | null | undefined): string {
  return siteForUrl(url).name;
}

/** The supported site a manga URL belongs to, with its homepage when it's a known site. */
export function siteForUrl(url: string | null | undefined): { name: string; url?: string } {
  if (!url) return { name: 'Unknown' };
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { name: 'Unknown' };
  }
  const site = supportedSites.find((s) => s.hosts.some((h) => host.includes(h)));
  return site ? { name: site.name, url: site.url } : { name: host.replace(/^www\./, '') };
}
