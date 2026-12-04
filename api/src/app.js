// HTTP layer shared by Cloudflare Workers (worker.js) and Node.js (server.mjs):
// a standard Request in, a standard Response out. Routes live in routes.js.
import { siteOrigins } from './lib/oauth.js';
import { routes } from './routes.js';

const MAX_BODY = 12 * 1024 * 1024;

const compiled = routes.map((r) => ({
  ...r,
  regex: new RegExp('^/api/' + r.route.replace(/\{(\w+)(:int)?\}/g, (_, name, int) => `(?<${name}>${int ? '\\d+' : '[a-z]+'})`) + '/?$'),
}));

const context = {
  log: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};

function corsHeaders(origin) {
  const allowed = new Set([...siteOrigins(), 'http://127.0.0.1:5173']);
  return allowed.has(origin)
    ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' }
    : {};
}

/** @param {Request} req  @param {{ip?: string}} info */
export async function handle(req, info = {}) {
  const cors = corsHeaders(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const url = new URL(req.url);
  let route = null;
  let params = {};
  for (const r of compiled) {
    const m = r.methods.includes(req.method) && url.pathname.match(r.regex);
    if (m) { route = r; params = { ...m.groups }; break; }
  }
  if (!route) return new Response(JSON.stringify({ error: 'Няма такъв адрес.' }), { status: 404, headers: { ...cors, 'content-type': 'application/json; charset=utf-8' } });

  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return new Response(null, { status: 413, headers: cors });
  let body;
  const read = async () => (body ??= req.method === 'GET' ? '' : await req.text());
  const request = {
    method: req.method,
    url: url.href,
    params,
    query: url.searchParams,
    headers: req.headers,
    ip: info.ip || req.headers.get('cf-connecting-ip') || '',
    json: async () => JSON.parse(await read()),
    text: read,
  };

  try {
    const out = (await route.handler(request, context)) || {};
    const headers = new Headers({ ...cors, ...(out.headers || {}) });
    let payload = out.body ?? null;
    if (out.jsonBody !== undefined) {
      payload = JSON.stringify(out.jsonBody);
      headers.set('content-type', 'application/json; charset=utf-8');
    }
    return new Response(payload, { status: out.status || 200, headers });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Възникна грешка.' }), { status: 500, headers: { ...cors, 'content-type': 'application/json; charset=utf-8' } });
  }
}
