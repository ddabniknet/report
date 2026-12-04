// Sign-in with Google and Facebook (OAuth 2.0 authorization code flow, run by this server).
//   GET /auth/{provider}/start?return=<site url>  -> redirect to Google / Facebook
//   GET /auth/{provider}/callback                 -> back to the site with #session=<token>
import { createHmac, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { readState, signState } from './security.js';

const FB = 'https://graph.facebook.com/v21.0';
const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export const PROVIDERS = {
  google: {
    enabled: () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    authorizeUrl: (redirectUri, state) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
    }),
    async profile(code, redirectUri) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          code, redirect_uri: redirectUri, grant_type: 'authorization_code',
          client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
        }),
      });
      if (!res.ok) throw new Error(`Google token: ${res.status} ${await res.text()}`);
      const { id_token: idToken } = await res.json();
      const { payload } = await jwtVerify(idToken, googleJwks, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: process.env.GOOGLE_CLIENT_ID,
      });
      return { subject: payload.sub, email: payload.email, emailVerified: payload.email_verified === true, name: payload.name };
    },
  },
  facebook: {
    enabled: () => Boolean(process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET),
    authorizeUrl: (redirectUri, state) => 'https://www.facebook.com/v21.0/dialog/oauth?' + new URLSearchParams({
      client_id: process.env.FACEBOOK_APP_ID, redirect_uri: redirectUri, state, scope: 'public_profile,email', response_type: 'code',
    }),
    async profile(code, redirectUri) {
      const tokenRes = await fetch(`${FB}/oauth/access_token?` + new URLSearchParams({
        client_id: process.env.FACEBOOK_APP_ID, client_secret: process.env.FACEBOOK_APP_SECRET, redirect_uri: redirectUri, code,
      }));
      if (!tokenRes.ok) throw new Error(`Facebook token: ${tokenRes.status} ${await tokenRes.text()}`);
      const { access_token: accessToken } = await tokenRes.json();
      const proof = createHmac('sha256', process.env.FACEBOOK_APP_SECRET).update(accessToken).digest('hex');
      const me = await fetch(`${FB}/me?` + new URLSearchParams({ fields: 'id,name,email', access_token: accessToken, appsecret_proof: proof }));
      if (!me.ok) throw new Error(`Facebook profile: ${me.status} ${await me.text()}`);
      const p = await me.json();
      return { subject: p.id, email: p.email, emailVerified: Boolean(p.email), name: p.name };
    },
  },
};

/** Base URL of this API as the outside world sees it, e.g. https://api.example.org/api. */
export const apiPublicUrl = () => (process.env.API_PUBLIC_URL || 'http://localhost:7071/api').replace(/\/$/, '');
export const redirectUriFor = (provider) => `${apiPublicUrl()}/auth/${provider}/callback`;

/** Site origins allowed to receive a session (also used for CORS). */
export const siteOrigins = () => (process.env.SITE_ORIGINS || 'https://report.ddabnik.net,http://localhost:5173')
  .split(',').map((s) => s.trim()).filter(Boolean);

export function safeReturnUrl(value) {
  try {
    const u = new URL(String(value || ''));
    if (siteOrigins().includes(u.origin)) return u.origin + u.pathname;
  } catch { /* fall through */ }
  return siteOrigins()[0] + '/';
}

const COOKIE = 'signals_oauth';
const cookieAttrs = () => {
  const u = new URL(apiPublicUrl());
  return `Path=${u.pathname.replace(/\/$/, '')}/auth; HttpOnly; SameSite=Lax${u.protocol === 'https:' ? '; Secure' : ''}`;
};

/** Starts sign-in: binds a random nonce to this browser (cookie) and to the signed state. */
export async function startUrl(provider, returnUrl) {
  const nonce = randomBytes(16).toString('base64url');
  const state = await signState({ p: provider, r: safeReturnUrl(returnUrl), n: nonce });
  return {
    location: PROVIDERS[provider].authorizeUrl(redirectUriFor(provider), state),
    cookie: `${COOKIE}=${nonce}; Max-Age=600; ${cookieAttrs()}`,
  };
}

/** Finishes sign-in: checks state + cookie, returns the provider profile and where to go back. */
export async function finish(provider, request) {
  const q = request.query;
  const state = await readState(q.get('state') || '').catch(() => null);
  const returnUrl = state?.r ? safeReturnUrl(state.r) : siteOrigins()[0] + '/';
  const cookie = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!state || state.p !== provider || !cookie || cookie !== state.n) return { returnUrl, error: 'Входът изтече. Опитайте отново.' };
  if (q.get('error') || !q.get('code')) return { returnUrl, error: 'Входът беше отказан.' };
  const profile = await PROVIDERS[provider].profile(q.get('code'), redirectUriFor(provider));
  return { returnUrl, profile };
}

export const clearCookie = () => `${COOKIE}=; Max-Age=0; ${cookieAttrs()}`;
