/**
 * Comix's API signing and response decryption, ported from the keiyoushi extension
 * (src/en/comix SiteKey.kt, as of keiyoushi/extensions-source#21703).
 *
 * The site's own script holds a key object { kid, material() } where material is 1088 bytes:
 * the inner and outer SHA-256 states of an HMAC (32 bytes each) followed by a 1024-byte XOR mask.
 * Every /api/v1 request carries `_=<kid>~<sig>`, the first 12 bytes of that HMAC over
 * "z|" + the canonical path and query. Responses marked `x-enc: 3` are XOR'd with the mask
 * (from a rotation given by their first two bytes) and then raw-deflated.
 *
 * Comix changes these details every week or two. When it does, the API path fails and the
 * scraper falls back to clicking through the chapter list; update the constants here to match
 * the extension.
 */
import { inflateRawSync } from 'node:zlib';

/** Bytes of a key's material: inner state, outer state, mask */
export const KEY_MATERIAL_LENGTH = 1088;
const MASK_SIZE = 1024;
/** Prefixed to the canonical request before signing */
const SIGNED_PREFIX = 'z|';
/** Between the key id and the signature in the `_` parameter */
const SIGNATURE_SEPARATOR = '~';
/** The `x-enc` header value this code can decrypt */
export const ENCRYPTED_BODY_VERSION = '3';

export interface ComixKey {
  id: string;
  inner: Uint32Array;
  outer: Uint32Array;
  mask: Uint8Array;
}

/** The key from the id and material read off the page; null if the material isn't the expected shape */
export function keyFrom(id: string, material: ArrayLike<number>): ComixKey | null {
  if (!id || material.length !== KEY_MATERIAL_LENGTH) return null;
  const bytes = Uint8Array.from(material);
  const words = (from: number) => {
    const out = new Uint32Array(8);
    for (let i = 0; i < 8; i++) out[i] = readUint32(bytes, from + i * 4);
    return out;
  };
  return { id, inner: words(0), outer: words(32), mask: bytes.slice(64, 64 + MASK_SIZE) };
}

/** The value of the `_` parameter for an API URL (any `_` already on it is ignored) */
export function sign(key: ComixKey, url: URL): string {
  const message = new TextEncoder().encode(SIGNED_PREFIX + canonical(url));
  const digest = compress(key.outer, compress(key.inner, message));
  return key.id + SIGNATURE_SEPARATOR + Buffer.from(digest.subarray(0, 12)).toString('base64url');
}

/** The URL with its `_` signature set */
export function signedUrl(key: ComixKey, url: URL): URL {
  const out = new URL(url);
  out.searchParams.delete('_');
  out.searchParams.append('_', sign(key, out));
  return out;
}

/** The JSON text of an `x-enc: 3` response body */
export function decrypt(key: ComixKey, data: Uint8Array): string {
  if (data.length < 2) throw new Error('Encrypted response is too short');
  const rotation = ((data[0] << 8) | data[1]) % MASK_SIZE;
  const deflated = new Uint8Array(data.length - 2);
  for (let i = 0; i < deflated.length; i++) {
    deflated[i] = data[i + 2] ^ key.mask[(rotation + i) % MASK_SIZE];
  }
  return inflateRawSync(deflated).toString('utf8');
}

/**
 * Path without "/api/v1", then the query sorted by name: "a[]" entries become "a[0]", "a[1]"...
 * and "order[number]" sorts under "order". Values are decoded, as the site's client signs them.
 */
function canonical(url: URL): string {
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const indexes = new Map<string, number>();
  const params: { base: string; nested: string; index: number; text: string }[] = [];
  for (const [name, value] of url.searchParams) {
    if (name === '_') continue;
    const bracket = name.indexOf('[');
    const base = bracket === -1 ? name : name.slice(0, bracket);
    if (name.endsWith('[]')) {
      const index = indexes.get(base) ?? 0;
      indexes.set(base, index + 1);
      params.push({ base, nested: '', index, text: `${base}[${index}]=${value}` });
    } else {
      params.push({ base, nested: name.slice(base.length), index: 0, text: `${name}=${value}` });
    }
  }
  if (!params.length) return path;
  params.sort((a, b) => cmp(a.base, b.base) || cmp(a.nested, b.nested) || a.index - b.index);
  return path + '?' + params.map((p) => p.text).join('&');
}

/** Ordinal string order, like Kotlin's compareBy on strings */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readUint32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/**
 * SHA-256 over message starting from the state iv, with the length padding counting one extra
 * 64-byte block already absorbed (the HMAC key block the precomputed state stands for).
 */
function compress(iv: Uint32Array, message: Uint8Array): Uint8Array {
  const blocks = Math.floor((message.length + 8) / 64) + 1;
  const padded = new Uint8Array(blocks * 64);
  padded.set(message);
  padded[message.length] = 0x80;
  let bitLength = BigInt(message.length + 64) * 8n;
  for (let i = 0; i < 8; i++) {
    padded[padded.length - 1 - i] = Number(bitLength & 0xffn);
    bitLength >>= 8n;
  }

  const h = Uint32Array.from(iv);
  const w = new Uint32Array(64);
  for (let block = 0; block < blocks; block++) {
    const offset = block * 64;
    for (let i = 0; i < 16; i++) w[i] = readUint32(padded, offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (hh + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = (h[i >> 2] >>> (24 - 8 * (i % 4))) & 0xff;
  return out;
}

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
