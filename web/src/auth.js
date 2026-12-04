// Citizen sign-in. Accounts are kept by our API in the SharePoint list "Потребители";
// the API issues a session token after any of these:
//  - email + password (registration with a code sent by email, when the API has mail configured)
//  - Google / Facebook  (the API runs the OAuth flow and returns to the site with #session=<token>)
//  - Microsoft          (MSAL here, then the Microsoft token is exchanged at POST /auth/microsoft)
import { config } from './config.js';

const SESSION_KEY = 'signals.session';
const MS_PENDING = 'signals.msLogin';
let session = null; // { token, user: { name, email, provider }, exp }
let authCfg = { email: true, google: false, facebook: false, microsoft: null, emailVerification: false };

function decode(token) {
  const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function save(token) {
  try {
    const p = decode(token);
    session = { token, exp: p.exp * 1000, user: { name: p.name, email: p.email, provider: p.prov, role: p.role || 'citizen', notify: p.notify !== false } };
    localStorage.setItem(SESSION_KEY, token);
  } catch {
    session = null;
  }
  return session?.user || null;
}

async function post(path, body) {
  const res = await fetch(`${config.apiBase}/auth/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Грешка ${res.status}`);
  if (data.token) save(data.token);
  return data;
}

let msal = null;
async function msalClient() {
  if (msal) return msal;
  const { PublicClientApplication } = await import('@azure/msal-browser');
  msal = new PublicClientApplication({
    auth: {
      clientId: authCfg.microsoft,
      authority: 'https://login.microsoftonline.com/common',
      redirectUri: window.location.origin + '/',
    },
    cache: { cacheLocation: 'sessionStorage' },
  });
  await msal.initialize();
  return msal;
}
const msScopes = () => [`api://${authCfg.microsoft}/Signals.Write`];

/**
 * Restores the session and finishes any sign-in that came back by redirect.
 * @returns {Promise<{user: object|null, error: string|null}>}
 */
export async function initAuth() {
  let error = null;

  // Back from Google / Facebook.
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has('session') || hash.has('login-error')) {
    if (hash.get('session')) save(hash.get('session'));
    error = hash.get('login-error');
    history.replaceState(null, '', location.pathname + location.search);
  } else {
    const stored = localStorage.getItem(SESSION_KEY);
    if (stored) save(stored);
  }
  if (session && session.exp < Date.now() + 60_000) logout();

  try {
    const res = await fetch(`${config.apiBase}/auth/config`);
    if (res.ok) authCfg = await res.json();
  } catch { /* API unreachable: only the stored session is used */ }

  // Refresh the stored session: the role or name may have changed since sign-in (e.g. made an operator).
  if (session) {
    try {
      const res = await fetch(`${config.apiBase}/auth/me`, { headers: { authorization: `Bearer ${session.token}` } });
      if (res.status === 401 || res.status === 403) logout();
      else if (res.ok) { const me = await res.json(); if (me.token) save(me.token); }
    } catch { /* offline: keep the stored session */ }
  }

  // Back from Microsoft.
  if (authCfg.microsoft && sessionStorage.getItem(MS_PENDING)) {
    sessionStorage.removeItem(MS_PENDING);
    try {
      const result = await (await msalClient()).handleRedirectPromise();
      if (result?.accessToken) await post('microsoft', { accessToken: result.accessToken });
    } catch (e) {
      error = e.message || 'Входът с Microsoft не беше успешен.';
    }
  }
  return { user: currentUser(), error };
}

export const currentUser = () => session?.user || null;
export const authConfig = () => authCfg;

export const emailLogin = (email, password) => post('login', { email, password });
export const register = (fields) => post('register', fields);
export const verifyEmail = (email, code) => post('verify', { email, code });
export const forgotPassword = (email) => post('forgot', { email });
export const resetPassword = (email, code, password) => post('reset', { email, code, password });

export function socialLogin(provider) {
  const back = location.origin + location.pathname;
  location.assign(`${config.apiBase}/auth/${provider}/start?return=${encodeURIComponent(back)}`);
}

export async function microsoftLogin() {
  sessionStorage.setItem(MS_PENDING, '1');
  await (await msalClient()).loginRedirect({ scopes: msScopes(), prompt: 'select_account' });
}

export function logout() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
}

export function getToken() {
  if (!session || session.exp < Date.now()) throw new Error('Сесията изтече. Моля, влезте отново.');
  return session.token;
}
