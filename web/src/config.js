import catalog from '../../shared/catalog.json';

export { catalog };
export const config = {
  msClientId: import.meta.env.VITE_MS_CLIENT_ID || '',
  ciamSubdomain: import.meta.env.VITE_CIAM_SUBDOMAIN || '',
  clientId: import.meta.env.VITE_CIAM_CLIENT_ID || '',
  apiBase: (import.meta.env.VITE_API_BASE || '').replace(/\/$/, ''),
};
const hasLogin = Boolean(config.msClientId || (config.ciamSubdomain && config.clientId));
export const loginReady = hasLogin;
export const apiReady = Boolean(config.apiBase);
export const categoryByName = Object.fromEntries(catalog.categories.map((c) => [c.name, c]));
export const statusByName = Object.fromEntries(catalog.statuses.map((s) => [s.name, s]));
