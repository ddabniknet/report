// Cloudflare Workers entry. Settings are Worker variables/secrets, exposed as process.env
// (nodejs_compat with compatibility date >= 2025-04-01), so the code is the same as on Node.
import { handle } from './app.js';

export default {
  fetch(request) {
    const url = new URL(request.url);
    // Only /api/* lives here; anything else goes to the website.
    if (!url.pathname.startsWith('/api/')) return Response.redirect((process.env.SITE_ORIGINS || 'https://report.ddabnik.net').split(',')[0], 302);
    return handle(request);
  },
};
