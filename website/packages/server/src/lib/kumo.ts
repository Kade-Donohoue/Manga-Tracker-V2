import type { Environment } from '@/env';

/**
 * fetch() against Kumo, the scraping server, with its auth attached:
 * - KUMO_PASSWORD as a bearer token (a header, so it never lands in URLs or access logs)
 * - when CF_ACCESS_CLIENT_ID/SECRET are set, a Cloudflare Access service token, for a server
 *   reached through a Cloudflare Tunnel behind an Access application
 *
 * `path` starts with "/", e.g. "/getManga?urls=...".
 */
export function kumoFetch(env: Environment, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${env.KUMO_PASSWORD}`);
  if (env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET) {
    headers.set('CF-Access-Client-Id', env.CF_ACCESS_CLIENT_ID);
    headers.set('CF-Access-Client-Secret', env.CF_ACCESS_CLIENT_SECRET);
  }
  return fetch(`${env.KUMO_URL.replace(/\/+$/, '')}${path}`, { ...init, headers });
}
