const { createPublicKey, verify } = require('crypto');

/**
 * Optional Cloudflare Access check (same as Kumo's): when the board is reached through a
 * Cloudflare Tunnel behind an Access application, every request carries a signed JWT in
 * Cf-Access-Jwt-Assertion. Verifying it means nothing that skips Cloudflare gets in.
 */
function createAccessCheck({ teamDomain, audience }, log) {
  const domain = (teamDomain || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!domain || !audience) return null;
  const issuer = `https://${domain}`;

  let keys = new Map();
  let fetchedAt = 0;

  async function fetchKeys() {
    const resp = await fetch(`${issuer}/cdn-cgi/access/certs`);
    if (!resp.ok) throw new Error(`Access certs request failed: ${resp.status}`);
    const body = await resp.json();
    keys = new Map(body.keys.map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
    fetchedAt = Date.now();
  }

  async function getKey(kid) {
    const age = Date.now() - fetchedAt;
    if (age > 60 * 60 * 1000 || (!keys.has(kid) && age > 60 * 1000)) {
      await fetchKeys().catch((err) => log('Could not fetch Cloudflare Access keys:', err.message));
    }
    return keys.get(kid);
  }

  const b64url = (part) => Buffer.from(part, 'base64url');

  async function check(token) {
    if (!token) return 'missing Cf-Access-Jwt-Assertion';
    const parts = token.split('.');
    if (parts.length !== 3) return 'malformed JWT';
    let header, payload;
    try {
      header = JSON.parse(b64url(parts[0]).toString('utf8'));
      payload = JSON.parse(b64url(parts[1]).toString('utf8'));
    } catch {
      return 'malformed JWT';
    }
    if (header.alg !== 'RS256' || !header.kid) return 'unexpected JWT algorithm';
    const key = await getKey(header.kid);
    if (!key) return 'unknown signing key';
    if (!verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]))) return 'bad signature';
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp + 60 < now) return 'expired';
    if (typeof payload.nbf === 'number' && payload.nbf - 60 > now) return 'not yet valid';
    if (payload.iss !== issuer) return 'wrong issuer';
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) return 'wrong audience';
    return null;
  }

  /** Express middleware */
  const middleware = async (req, res, next) => {
    const reason = await check(req.get('cf-access-jwt-assertion'));
    if (!reason) return next();
    log(`Rejected ${req.method} ${req.path}: Cloudflare Access ${reason}`);
    res.status(401).send('Unauthorized');
  };

  return { middleware, fetchKeys, domain };
}

module.exports = { createAccessCheck };
