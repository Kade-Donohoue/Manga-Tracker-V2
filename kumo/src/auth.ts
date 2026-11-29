import { createHash, createPublicKey, timingSafeEqual, verify, type JsonWebKey, type KeyObject } from 'crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { settings } from './settings';
import { createLogger } from './logger';

/**
 * Auth for every request to this server, run as a fastify preHandler hook (so a new route can't
 * forget it):
 * 1. The website's token (server.password), as `Authorization: Bearer <token>`. The old `pass`
 *    query/body field is still accepted, with a warning, so the website and this server can be
 *    updated in either order.
 * 2. When server.cloudflareAccess is set, a valid Cloudflare Access JWT, which Cloudflare adds to
 *    requests that passed the Access application in front of the tunnel. This rejects anything
 *    that reached the port without going through Cloudflare.
 */

const log = createLogger('auth');

const sha256 = (value: string) => createHash('sha256').update(value).digest();
/** Hashing first makes the lengths equal, so timingSafeEqual can't throw or leak the length */
const expectedToken = settings.server.password ? sha256(settings.server.password) : null;

function tokenMatches(given: unknown): boolean {
  if (!expectedToken || typeof given !== 'string' || !given) return false;
  return timingSafeEqual(sha256(given), expectedToken);
}

function bearerToken(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim();
}

/** Legacy: the password in the query string or JSON body */
function legacyPass(req: FastifyRequest): unknown {
  return (req.query as { pass?: unknown } | undefined)?.pass ?? (req.body as { pass?: unknown } | undefined)?.pass;
}

// --- Cloudflare Access ---------------------------------------------------------------------

const access = settings.server.cloudflareAccess;
const teamDomain = access.teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
export const accessEnabled = Boolean(teamDomain && access.audience);
const issuer = `https://${teamDomain}`;

let keys = new Map<string, KeyObject>();
let keysFetchedAt = 0;
const KEY_REFRESH_MS = 60 * 60 * 1000;
/** Refetch at most this often when a token names a key we don't have (Cloudflare rotates keys) */
const UNKNOWN_KID_REFETCH_MS = 60 * 1000;

async function fetchKeys() {
  const resp = await fetch(`${issuer}/cdn-cgi/access/certs`);
  if (!resp.ok) throw new Error(`Access certs request failed: ${resp.status}`);
  const body = (await resp.json()) as { keys: (JsonWebKey & { kid: string })[] };
  keys = new Map(body.keys.map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
  keysFetchedAt = Date.now();
}

async function getKey(kid: string): Promise<KeyObject | undefined> {
  const age = Date.now() - keysFetchedAt;
  if (age > KEY_REFRESH_MS || (!keys.has(kid) && age > UNKNOWN_KID_REFETCH_MS)) {
    try {
      await fetchKeys();
    } catch (err) {
      log.error('Could not fetch Cloudflare Access signing keys:', err);
    }
  }
  return keys.get(kid);
}

const b64url = (part: string) => Buffer.from(part, 'base64url');

/** Returns why the token is invalid, or null when it is valid */
async function accessJwtError(token: string | undefined): Promise<string | null> {
  if (!token) return 'missing Cf-Access-Jwt-Assertion';
  const parts = token.split('.');
  if (parts.length !== 3) return 'malformed JWT';
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number };
  try {
    header = JSON.parse(b64url(headerB64).toString('utf8'));
    payload = JSON.parse(b64url(payloadB64).toString('utf8'));
  } catch {
    return 'malformed JWT';
  }
  if (header.alg !== 'RS256' || !header.kid) return 'unexpected JWT algorithm';

  const key = await getKey(header.kid);
  if (!key) return 'unknown signing key';
  const signedPart = Buffer.from(`${headerB64}.${payloadB64}`);
  if (!verify('RSA-SHA256', signedPart, key, b64url(sigB64))) return 'bad signature';

  const now = Math.floor(Date.now() / 1000);
  const skew = 60;
  if (typeof payload.exp !== 'number' || payload.exp + skew < now) return 'expired';
  if (typeof payload.nbf === 'number' && payload.nbf - skew > now) return 'not yet valid';
  if (payload.iss !== issuer) return 'wrong issuer';
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(access.audience)) return 'wrong audience';
  return null;
}

// --- Hook ----------------------------------------------------------------------------------

let warnedLegacy = false;

/** preHandler (not onRequest) so the JSON body is parsed for the legacy `pass` field */
export async function requireServerAuth(req: FastifyRequest, res: FastifyReply) {
  if (!expectedToken) {
    // No password configured: refuse everything rather than accept an empty one
    return res.status(503).send({ message: 'Server password is not configured' });
  }

  if (accessEnabled) {
    const header = req.headers['cf-access-jwt-assertion'];
    const reason = await accessJwtError(Array.isArray(header) ? header[0] : header);
    if (reason) {
      log.warn(`Rejected ${req.method} ${req.routeOptions.url ?? req.url.split('?')[0]}: Cloudflare Access ${reason}`);
      return res.status(401).send({ message: 'Unauthorized' });
    }
  }

  const bearer = bearerToken(req);
  if (bearer !== undefined) {
    if (tokenMatches(bearer)) return;
    return res.status(401).send({ message: 'Unauthorized' });
  }

  if (tokenMatches(legacyPass(req))) {
    if (!warnedLegacy) {
      warnedLegacy = true;
      log.warn('The website is sending the password as "pass" (in the URL or body); update it to send an Authorization header');
    }
    return;
  }
  return res.status(401).send({ message: 'Unauthorized' });
}

/** Startup check: logs the key fetch failing early instead of on the first request */
export async function initAuth() {
  if (!expectedToken) log.error('server.password is not set: every request will be refused');
  if (accessEnabled) {
    try {
      await fetchKeys();
      log.info(`Cloudflare Access JWTs required (team ${teamDomain})`);
    } catch (err) {
      log.error('Could not fetch Cloudflare Access signing keys at startup:', err);
    }
  } else if (access.teamDomain || access.audience) {
    log.warn('server.cloudflareAccess needs both teamDomain and audience; Access JWTs are not checked');
  }
}
