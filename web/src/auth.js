// Citizen sign-in through Microsoft Entra External ID (email, Google, Facebook).
import { InteractionRequiredAuthError, PublicClientApplication } from '@azure/msal-browser';
import { config, configured } from './config.js';

const scopes = [`api://${config.clientId}/Signals.Write`];
let msal = null;

export async function initAuth() {
  if (!configured) return null;
  const host = `${config.ciamSubdomain}.ciamlogin.com`;
  msal = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://${host}/`,
      knownAuthorities: [host],
      redirectUri: window.location.origin + '/',
      postLogoutRedirectUri: window.location.origin + '/',
    },
    cache: { cacheLocation: 'localStorage' },
  });
  await msal.initialize();
  const result = await msal.handleRedirectPromise().catch((e) => {
    console.warn('Sign-in failed', e);
    return null;
  });
  const account = result?.account || msal.getActiveAccount() || msal.getAllAccounts()[0] || null;
  if (account) msal.setActiveAccount(account);
  return account;
}

export const currentAccount = () => msal?.getActiveAccount() || null;

export function login() {
  sessionStorage.setItem('afterLogin', location.hash || '');
  return msal.loginRedirect({ scopes, prompt: 'select_account' });
}

export const logout = () => msal.logoutRedirect({ account: currentAccount() });

export async function getToken() {
  const account = currentAccount();
  if (!account) throw new Error('not signed in');
  try {
    return (await msal.acquireTokenSilent({ scopes, account })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) await msal.acquireTokenRedirect({ scopes, account });
    throw e;
  }
}
