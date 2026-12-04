// Validates access tokens issued by Microsoft Entra External ID (the tenant where
// citizens sign in with email, Google or Facebook).
import { createRemoteJWKSet, jwtVerify } from 'jose';

const SCOPE = 'Signals.Write';
let jwks;

function settings() {
  const tenantId = process.env.CIAM_TENANT_ID;
  const subdomain = process.env.CIAM_TENANT_SUBDOMAIN;
  const clientId = process.env.CIAM_CLIENT_ID;
  if (!tenantId || !subdomain || !clientId) {
    throw new Error('CIAM_TENANT_ID, CIAM_TENANT_SUBDOMAIN and CIAM_CLIENT_ID must be set');
  }
  return { tenantId, subdomain, clientId };
}

export class AuthError extends Error {}

/**
 * Returns the signed-in citizen, or throws AuthError.
 * @returns {Promise<{id: string, name: string, email: string}>}
 */
export async function requireUser(request) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AuthError('Липсва вход.');

  const { tenantId, subdomain, clientId } = settings();
  jwks ??= createRemoteJWKSet(
    new URL(`https://${subdomain}.ciamlogin.com/${tenantId}/discovery/v2.0/keys`)
  );

  let payload;
  try {
    ({ payload } = await jwtVerify(match[1], jwks, {
      issuer: `https://${tenantId}.ciamlogin.com/${tenantId}/v2.0`,
      audience: [clientId, `api://${clientId}`],
      clockTolerance: 60,
    }));
  } catch {
    throw new AuthError('Невалиден или изтекъл вход. Моля, влезте отново.');
  }

  const scopes = String(payload.scp || '').split(' ');
  if (!scopes.includes(SCOPE)) throw new AuthError('Липсва разрешение за подаване на сигнали.');

  return {
    id: String(payload.oid || payload.sub),
    name: String(payload.name || '').slice(0, 120),
    email: String(payload.email || payload.preferred_username || '').slice(0, 200),
  };
}
