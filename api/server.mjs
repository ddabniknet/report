// The signals API on Node.js 20+ (local development or any Node hosting).
// In production it runs on Cloudflare Workers (src/worker.js); both use src/app.js.
// Settings come from environment variables; locally they are read from local.settings.json.
//   npm start        npm run dev   (restarts on file changes)
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const settingsUrl = new URL('./local.settings.json', import.meta.url);
if (existsSync(settingsUrl)) {
  const { Values = {} } = JSON.parse(readFileSync(settingsUrl, 'utf8'));
  for (const [k, v] of Object.entries(Values)) if (process.env[k] === undefined) process.env[k] = v;
}

const { handle } = await import('./src/app.js');
const PORT = Number(process.env.PORT || 7071);

createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `localhost:${PORT}`}${req.url}`;
    const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const request = new Request(url, {
      method: req.method,
      headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'),
      body: hasBody ? Readable.toWeb(req) : undefined,
      duplex: hasBody ? 'half' : undefined,
    });
    const response = await handle(request, { ip: req.socket.remoteAddress });
    const headers = {};
    response.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
    console.log(`${req.method} ${req.url.split('?')[0]} -> ${response.status}`);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end();
  }
}).listen(PORT, () => console.log(`API: http://localhost:${PORT}/api`));
