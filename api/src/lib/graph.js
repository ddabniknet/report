// Minimal Microsoft Graph client (app-only, client credentials) for the SharePoint
// list "Сигнали" and the photo library. The app has Sites.Selected, so it can only
// reach the one site it was granted in provisioning/02-graph-app.ps1.

const GRAPH = 'https://graph.microsoft.com/v1.0';
let cached = { token: null, expires: 0 };

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

async function token() {
  if (cached.token && Date.now() < cached.expires - 120_000) return cached.token;
  const body = new URLSearchParams({
    client_id: env('GRAPH_CLIENT_ID'),
    client_secret: env('GRAPH_CLIENT_SECRET'),
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  const res = await fetch(
    `https://login.microsoftonline.com/${env('GRAPH_TENANT_ID')}/oauth2/v2.0/token`,
    { method: 'POST', body }
  );
  if (!res.ok) throw new Error(`Graph token request failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  cached = { token: json.access_token, expires: Date.now() + json.expires_in * 1000 };
  return cached.token;
}

/** Calls Graph, retrying on throttling (429) and transient errors (503/504). */
export async function graph(method, path, { json, body, headers = {}, raw = false } = {}) {
  const url = path.startsWith('https://') ? path : GRAPH + path;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${await token()}`,
        ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: json !== undefined ? JSON.stringify(json) : body,
    });
    if ([429, 503, 504].includes(res.status) && attempt < 4) {
      const wait = Number(res.headers.get('retry-after')) || 2 ** attempt;
      await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
      continue;
    }
    if (!res.ok) {
      throw new Error(`Graph ${method} ${path} failed: ${res.status} ${await res.text()}`);
    }
    if (raw) return res;
    return res.status === 204 ? null : res.json();
  }
}

const site = () => env('SP_SITE_ID');
const list = () => env('SP_LIST_ID');
const drive = () => env('SP_DRIVE_ID');

export const FIELDS = [
  'Title', 'Description', 'Category', 'Settlement', 'Address', 'Latitude', 'Longitude',
  'Status', 'IsPublic', 'PublicResponse', 'PhotoCount', 'ReporterId', 'Created', 'Modified',
];

/** Reads list items, following paging. `filter` is an OData filter on fields. */
export async function listItems(filter) {
  const params = new URLSearchParams({
    $expand: `fields($select=${FIELDS.join(',')})`,
    $top: '999',
  });
  if (filter) params.set('$filter', filter);
  let next = `/sites/${site()}/lists/${list()}/items?${params}`;
  const items = [];
  while (next && items.length < 20000) {
    const page = await graph('GET', next, {
      headers: { prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' },
    });
    items.push(...page.value);
    next = page['@odata.nextLink'];
  }
  return items;
}

export async function getItem(id) {
  return graph('GET', `/sites/${site()}/lists/${list()}/items/${encodeURIComponent(id)}?$expand=fields`);
}

export async function createItem(fields) {
  return graph('POST', `/sites/${site()}/lists/${list()}/items`, { json: { fields } });
}

export async function updateFields(id, fields) {
  return graph('PATCH', `/sites/${site()}/lists/${list()}/items/${encodeURIComponent(id)}/fields`, { json: fields });
}

export async function deleteItem(id) {
  return graph('DELETE', `/sites/${site()}/lists/${list()}/items/${encodeURIComponent(id)}`);
}

/** Uploads one photo (< 4 MB) to "<signal id>/<n>.jpg" in the photo library. */
export async function uploadPhoto(signalId, n, bytes, contentType) {
  return graph('PUT', `/drives/${drive()}/root:/${signalId}/${n}.jpg:/content`, {
    body: bytes,
    headers: { 'content-type': contentType },
  });
}

/** Downloads a photo; Graph answers with a redirect that fetch follows. */
export async function downloadPhoto(signalId, n) {
  return graph('GET', `/drives/${drive()}/root:/${signalId}/${n}.jpg:/content`, { raw: true });
}
