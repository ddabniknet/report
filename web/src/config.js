import catalog from '../../shared/catalog.json';

export { catalog };
export const config = {
  apiBase: (import.meta.env.VITE_API_BASE || '').replace(/\/$/, ''),
};
/** Without an API the site shows the map shell and a "coming soon" notice. */
export const apiReady = Boolean(config.apiBase);
export const categoryByName = Object.fromEntries(catalog.categories.map((c) => [c.name, c]));
export const statusByName = Object.fromEntries(catalog.statuses.map((s) => [s.name, s]));
