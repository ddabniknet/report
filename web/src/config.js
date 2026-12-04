import catalog from '../../shared/catalog.json';

export { catalog };
export const config = {
  ciamSubdomain: import.meta.env.VITE_CIAM_SUBDOMAIN || '',
  clientId: import.meta.env.VITE_CIAM_CLIENT_ID || '',
  apiBase: (import.meta.env.VITE_API_BASE || '').replace(/\/$/, ''),
};
export const configured = Boolean(config.ciamSubdomain && config.clientId && config.apiBase);
export const categoryByName = Object.fromEntries(catalog.categories.map((c) => [c.name, c]));
export const statusByName = Object.fromEntries(catalog.statuses.map((s) => [s.name, s]));
