// Who is calling: our own session token (issued after sign-in, see accounts.js), plus the check of
// Microsoft access tokens that the website exchanges for a session (POST /auth/microsoft).
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { userFromSession } from './accounts.js';
import { AuthError } from './errors.js';

export { AuthError };

/**
 * Returns the signed-in citizen, or throws AuthError.
 * @returns {Promise<{id: string, name: string, email: string, provider: string}>}
 */
export async function requireUser(request) {
  const match = (request.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AuthError('Липсва вход.');
  return userFromSession(match[1]);
}

const msJwks = createRemoteJWKSet(new URL('https://login.microsoftonline.com/common/discovery/v2.0/keys'));

/** Verifies an access token for our "Сигнали Д.Дъбник – вход" app (personal and work/school accounts). */
export async function verifyMicrosoftToken(token) {
  const ms = process.env.MS_CLIENT_ID;
  if (!ms) throw new AuthError('Входът с Microsoft не е включен.');
  let payload;
  try {
    ({ payload } = await jwtVerify(String(token || ''), msJwks, { audience: [ms, `api://${ms}`], clockTolerance: 60 }));
  } catch {
    throw new AuthError('Входът с Microsoft не беше успешен. Опитайте отново.');
  }
  // Multi-tenant: the issuer must be the account's own tenant.
  if (!payload.tid || payload.iss !== `https://login.microsoftonline.com/${payload.tid}/v2.0`) {
    throw new AuthError('Входът с Microsoft не беше успешен. Опитайте отново.');
  }
  if (!String(payload.scp || '').split(' ').includes('Signals.Write')) throw new AuthError('Липсва разрешение.');
  return {
    provider: 'microsoft',
    subject: `${payload.tid}:${payload.oid}`,
    name: payload.name,
    email: payload.email || payload.preferred_username,
    emailVerified: false,
  };
}
