// Validates citizens' access tokens. Two sign-in providers are accepted:
//  - "microsoft": Microsoft identity platform, personal + work/school accounts (MS_CLIENT_ID)
//  - "external":  Microsoft Entra External ID - email, Google, Facebook (CIAM_* settings)
// A provider is active only when its settings are present.
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';

const SCOPE = 'Signals.Write';
const jwksCache = new Map();
const jwks = (url) => {
  if (!jwksCache.has(url)) jwksCache.set(url, createRemoteJWKSet(new URL(url)));
  return jwksCache.get(url);
};

function providers() {
  const list = [];
  const ms = process.env.MS_CLIENT_ID;
  if (ms) {
    list.push({
      name: 'microsoft',
      audience: [ms, `api://${ms}`],
      // Multi-tenant: issuer carries the account's tenant id (consumers tenant for personal accounts).
      issuerOf: (p) => /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/.test(p.iss) &&
        p.tid && p.iss === `https://login.microsoftonline.com/${p.tid}/v2.0` ? p.iss : null,
      jwks: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
    });
  }
  const { CIAM_TENANT_ID: tid, CIAM_TENANT_SUBDOMAIN: sub, CIAM_CLIENT_ID: cid } = process.env;
  if (tid && sub && cid) {
    const iss = `https://${tid}.ciamlogin.com/${tid}/v2.0`;
    list.push({
      name: 'external',
      audience: [cid, `api://${cid}`],
      issuerOf: (p) => (p.iss === iss ? iss : null),
      jwks: `https://${sub}.ciamlogin.com/${tid}/discovery/v2.0/keys`,
    });
  }
  if (!list.length) throw new Error('No sign-in provider configured (MS_CLIENT_ID or CIAM_*)');
  return list;
}

export class AuthError extends Error {}

/**
 * Returns the signed-in citizen, or throws AuthError.
 * The id is prefixed with the provider so ids from different providers never collide.
 * @returns {Promise<{id: string, name: string, email: string, provider: string}>}
 */
export async function requireUser(request) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AuthError('Липсва вход.');
  const token = match[1];

  let unverified;
  try { unverified = decodeJwt(token); } catch { throw new AuthError('Невалиден вход.'); }

  for (const p of providers()) {
    const issuer = p.issuerOf(unverified);
    if (!issuer) continue;
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks(p.jwks), { issuer, audience: p.audience, clockTolerance: 60 }));
    } catch {
      throw new AuthError('Невалиден или изтекъл вход. Моля, влезте отново.');
    }
    if (!String(payload.scp || '').split(' ').includes(SCOPE)) {
      throw new AuthError('Липсва разрешение за подаване на сигнали.');
    }
    const subject = payload.oid ? `${payload.tid || ''}:${payload.oid}` : String(payload.sub);
    return {
      id: `${p.name}:${subject}`,
      provider: p.name,
      name: String(payload.name || '').slice(0, 120),
      email: String(payload.email || payload.preferred_username || '').slice(0, 200),
    };
  }
  throw new AuthError('Входът е от непознат доставчик.');
}
