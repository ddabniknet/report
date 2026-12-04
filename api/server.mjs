// The signals API: a plain Node.js HTTP server (no framework, no cloud vendor runtime).
// Serves the route table in src/routes.js under /api. Settings come from environment variables;
// for local work they are read from local.settings.json when it exists.
//   npm start        (production)     npm run dev   (restarts on file changes)
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const settingsUrl = new URL('./local.settings.json', import.meta.url);
if (existsSync(settingsUrl)) {
  const { Values = {} } = JSON.parse(readFileSync(settingsUrl, 'utf8'));
  for (const [k, v] of Object.entries(Values)) if (process.env[k] === undefined) process.env[k] = v;
}

const { routes } = await import('./src/routes.js');
const { siteOrigins } = await import('./src/lib/oauth.js');

const PORT = Number(process.env.PORT || 7071);
const ORIGINS = new Set([...siteOrigins(), 'http://127.0.0.1:5173']);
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

createServer(async (req, res) => {
  const origin = req.headers.origin;
  const cors = ORIGINS.has(origin)
    ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', vary: 'Origin' }
    : {};
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();

  const url = new URL(req.url, `http://localhost:${PORT}`);
  let route = null;
  let params = {};
  for (const r of compiled) {
    const m = r.methods.includes(req.method) && url.pathname.match(r.regex);
    if (m) { route = r; params = { ...m.groups }; break; }
  }
  if (!route) return res.writeHead(404, cors).end();

  try {
    const body = await readBody(req);
    const request = {
      method: req.method,
      url: url.href,
      ip: req.socket.remoteAddress,
      params,
      query: url.searchParams,
      headers: new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string')),
      json: async () => JSON.parse(body.toString('utf8')),
      text: async () => body.toString('utf8'),
    };
    const out = (await route.handler(request, context)) || {};
    const headers = { ...cors, ...(out.headers || {}) };
    let payload = out.body;
    if (out.jsonBody !== undefined) {
      payload = JSON.stringify(out.jsonBody);
      headers['content-type'] = 'application/json; charset=utf-8';
    }
    res.writeHead(out.status || 200, headers).end(payload);
    console.log(`${req.method} ${url.pathname} -> ${out.status || 200}`);
  } catch (err) {
    console.error(err);
    res.writeHead(500, cors).end();
  }
}).listen(PORT, () => console.log(`API: http://localhost:${PORT}/api  (${compiled.map((r) => r.name).join(', ')})`));
