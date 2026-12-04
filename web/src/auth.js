// Citizen sign-in. Two providers, one active at a time (remembered in localStorage):
//  - "microsoft": personal Microsoft accounts (Outlook, Hotmail, Xbox) and work/school accounts
//  - "external":  Microsoft Entra External ID - email + password, Google, Facebook
import { InteractionRequiredAuthError, PublicClientApplication } from '@azure/msal-browser';
import { config } from './config.js';

const PROVIDER_KEY = 'signals.authProvider';
const redirectUri = window.location.origin + '/';

const providerConfigs = {
  microsoft: config.msClientId && {
    clientId: config.msClientId,
    authority: 'https://login.microsoftonline.com/common',
    scopes: [`api://${config.msClientId}/Signals.Write`],
  },
  external: config.ciamSubdomain && config.clientId && {
    clientId: config.clientId,
    authority: `https://${config.ciamSubdomain}.ciamlogin.com/`,
    knownAuthorities: [`${config.ciamSubdomain}.ciamlogin.com`],
    scopes: [`api://${config.clientId}/Signals.Write`],
  },
};

/** Providers that are configured, in display order. */
export const availableProviders = Object.keys(providerConfigs).filter((k) => providerConfigs[k]);

let msal = null;
let active = null;

async function client(name) {
  if (active === name && msal) return msal;
  const c = providerConfigs[name];
  msal = new PublicClientApplication({
    auth: {
      clientId: c.clientId,
      authority: c.authority,
      knownAuthorities: c.knownAuthorities,
      redirectUri,
      postLogoutRedirectUri: redirectUri,
    },
    cache: { cacheLocation: 'localStorage' },
  });
  await msal.initialize();
  active = name;
  return msal;
}

export async function initAuth() {
  if (!availableProviders.length) return null;
  const stored = localStorage.getItem(PROVIDER_KEY);
  const name = availableProviders.includes(stored) ? stored : availableProviders[0];
  const app = await client(name);
  const result = await app.handleRedirectPromise().catch((e) => {
    console.warn('Sign-in failed', e);
    return null;
  });
  const account = result?.account || app.getActiveAccount() || app.getAllAccounts()[0] || null;
  if (account) app.setActiveAccount(account);
  return account;
}

export const currentAccount = () => msal?.getActiveAccount() || null;
export const currentProvider = () => (currentAccount() ? active : null);

export async function login(name) {
  localStorage.setItem(PROVIDER_KEY, name);
  sessionStorage.setItem('afterLogin', location.hash || '');
  const app = await client(name);
  return app.loginRedirect({ scopes: providerConfigs[name].scopes, prompt: 'select_account' });
}

export const logout = () => msal.logoutRedirect({ account: currentAccount() });

export async function getToken() {
  const account = currentAccount();
  if (!account) throw new Error('not signed in');
  const { scopes } = providerConfigs[active];
  try {
    return (await msal.acquireTokenSilent({ scopes, account })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) await msal.acquireTokenRedirect({ scopes, account });
    throw e;
  }
}
