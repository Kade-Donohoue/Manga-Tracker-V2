/**
 * Sites the scraping server can add manga from (keep in sync with the enabled sites in
 * kumo/src/sites/index.ts). `hosts` are matched against bookmark URLs.
 */
type SupportedSite = {
  name: string;
  url: string;
  hosts: string[];
  /** Short mark and brand-ish color for the site badge on cards */
  mark: string;
  color: string;
  /**
   * The site's favicon, bundled in public/site-icons (not loaded from the site, so readers'
   * visits aren't sent to it). Without one, or if it fails to load, the mark is shown.
   */
  icon?: string;
};

export const supportedSites: SupportedSite[] = [
  {
    name: 'Manganato',
    url: 'https://www.manganato.gg/',
    hosts: ['manganato'],
    mark: 'MN',
    color: '#2f9e44',
    icon: 'site-icons/manganato.png',
  },
  {
    name: 'Asura Scans',
    url: 'https://asuracomic.net/',
    hosts: ['asuracomic', 'asurascans'],
    mark: 'AS',
    color: '#7c3aed',
    icon: 'site-icons/asura.png',
  },
  {
    name: 'MangaFire',
    url: 'https://mangafire.to/home',
    hosts: ['mangafire'],
    mark: 'MF',
    color: '#e11d48',
    icon: 'site-icons/mangafire.png',
  },
  {
    name: 'Mangadex',
    url: 'https://mangadex.org/',
    hosts: ['mangadex'],
    mark: 'MD',
    color: '#ff6740',
    icon: 'site-icons/mangadex.png',
  },
  {
    name: 'Comix',
    url: 'https://comix.li/home',
    hosts: ['comix'],
    mark: 'CX',
    color: '#0284c7',
    icon: 'site-icons/comix.png',
  },
  {
    name: 'MangaDot',
    url: 'https://mangadot.net/',
    hosts: ['mangadot'],
    mark: 'DOT',
    color: '#a16207',
    icon: 'site-icons/mangadot.png',
  },
  {
    name: 'Atsumaru',
    url: 'https://atsu.moe/',
    hosts: ['atsu.moe'],
    mark: 'AT',
    color: '#64748b',
  },
  // { name: 'MangaPark', url: 'https://mangapark.org/', hosts: ['mangapark'], mark: 'MP', color: '#475569' },
  // { name: 'Bato', url: 'https://bato.to/', hosts: ['bato'], mark: 'BT', color: '#475569' },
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
export function siteForUrl(url: string | null | undefined): {
  name: string;
  url?: string;
  mark: string;
  color: string;
  icon?: string;
} {
  const unknown = (name: string) => ({
    name,
    // Removed sites still get a mark: the first letters of the host
    mark:
      name === 'Unknown'
        ? '?'
        : name
            .replace(/[^a-z0-9]/gi, '')
            .slice(0, 2)
            .toUpperCase(),
    color: '#64748b',
  });
  if (!url) return unknown('Unknown');
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return unknown('Unknown');
  }
  const site = supportedSites.find((s) => s.hosts.some((h) => host.includes(h)));
  return site
    ? { name: site.name, url: site.url, mark: site.mark, color: site.color, icon: site.icon }
    : unknown(host.replace(/^www\./, ''));
}
