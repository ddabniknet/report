// Passwords (scrypt), sessions (HS256 JWT), signed OAuth state, one-time codes and rate limits.
import { createHmac, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { jwtVerify, SignJWT } from 'jose';
import { HttpError } from './errors.js';

const scrypt = promisify(scryptCb);
const ISSUER = 'report.ddabnik.net';
const SCRYPT = { N: 16384, r: 8, p: 1 };

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  return s;
}
const key = () => new TextEncoder().encode(secret());

/* ---------- Passwords ---------- */

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFC'), salt, 64, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !hash) {
    await scrypt('dummy', 'dummy-salt', 64, SCRYPT); // same timing for unknown accounts
    return false;
  }
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password.normalize('NFC'), Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return timingSafeEqual(actual, expected);
}

/* ---------- Sessions ---------- */

/** Session token for a "Потребители" item; `v` lets us revoke all sessions (password reset). */
export function issueSession(item) {
  const f = item.fields;
  return new SignJWT({ name: f.FullName || '', email: f.Email || '', prov: f.Provider, v: Number(f.TokenVersion || 0) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(item.id))
    .setIssuer(ISSUER)
    .setAudience('signals')
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(key());
}

export async function readSession(token) {
  const { payload } = await jwtVerify(token, key(), { issuer: ISSUER, audience: 'signals', algorithms: ['HS256'] });
  return payload;
}

/** Short-lived signed value for the OAuth `state` parameter. */
export const signState = (data) => new SignJWT(data).setProtectedHeader({ alg: 'HS256' })
  .setIssuer(ISSUER).setAudience('oauth-state').setIssuedAt().setExpirationTime('10m').sign(key());

export async function readState(state) {
  const { payload } = await jwtVerify(state, key(), { issuer: ISSUER, audience: 'oauth-state', algorithms: ['HS256'] });
  return payload;
}

/* ---------- One-time codes (email verification, password reset) ---------- */

export const CODE_TTL_MS = 15 * 60 * 1000;
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const codeHash = (loginKey, code) => createHmac('sha256', secret()).update(`${loginKey}:${code}`).digest('base64');
export function codeMatches(loginKey, code, stored) {
  const a = Buffer.from(codeHash(loginKey, String(code).trim()));
  const b = Buffer.from(String(stored || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ---------- Rate limits (per server instance, in memory) ---------- */

const hits = new Map();
export function rateLimit(bucket, limit, windowMs) {
  const now = Date.now();
  const list = (hits.get(bucket) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) throw new HttpError(429, 'Твърде много опити. Опитайте отново след малко.');
  list.push(now);
  hits.set(bucket, list);
  if (hits.size > 50_000) hits.clear();
}

export const clientIp = (request) =>
  (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || request.ip || '').split(',')[0].trim();
