// Minimal Microsoft Graph client (app-only, client credentials) for the SharePoint lists
// "Сигнали" and "Потребители" and the photo library. The app has Sites.Selected, so it can
// only reach the one site it was granted in provisioning/02-graph-app.ps1.
import { randomUUID } from 'node:crypto';
import { importPKCS8, SignJWT } from 'jose';

const GRAPH = 'https://graph.microsoft.com/v1.0';
let cached = { token: null, expires: 0 };

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

let signingKey;

/** Private key PEM from GRAPH_CERT_PRIVATE_KEY (hosting setting, "\n" allowed) or a file path (local dev). */
function privateKeyPem() {
  if (process.env.GRAPH_CERT_PRIVATE_KEY) return process.env.GRAPH_CERT_PRIVATE_KEY.replace(/\\n/g, '\n');
  return process.getBuiltinModule('node:fs').readFileSync(env('GRAPH_CERT_PRIVATE_KEY_PATH'), 'utf8');
}

/**
 * Certificate-based client assertion (RFC 7523). The tenant's app policy blocks
 * client secrets, so the app proves its identity with a certificate instead.
 */
async function clientAssertion(tokenUrl) {
  signingKey ??= await importPKCS8(privateKeyPem(), 'RS256');
  const x5t = Buffer.from(env('GRAPH_CERT_THUMBPRINT').replace(/[^0-9a-f]/gi, ''), 'hex').toString('base64url');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', x5t })
    .setIssuer(env('GRAPH_CLIENT_ID'))
    .setSubject(env('GRAPH_CLIENT_ID'))
    .setAudience(tokenUrl)
    .setJti(randomUUID())
    .setNotBefore('0s')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(signingKey);
}

async function token() {
  if (cached.token && Date.now() < cached.expires - 120_000) return cached.token;
  const tokenUrl = `https://login.microsoftonline.com/${env('GRAPH_TENANT_ID')}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: env('GRAPH_CLIENT_ID'),
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  if (process.env.GRAPH_CLIENT_SECRET) {
    body.set('client_secret', process.env.GRAPH_CLIENT_SECRET);
  } else {
    body.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
    body.set('client_assertion', await clientAssertion(tokenUrl));
  }
  const res = await fetch(tokenUrl, { method: 'POST', body });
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
    // 202 (sendMail) and 204 come with an empty body.
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
}

const site = () => env('SP_SITE_ID');
const list = () => env('SP_LIST_ID');
const drive = () => env('SP_DRIVE_ID');

export const FIELDS = [
  'Title', 'Description', 'Category', 'Subcategory', 'Settlement', 'Address', 'Latitude', 'Longitude',
  'Status', 'IsPublic', 'PublicResponse', 'PhotoCount', 'ReporterId', 'Created', 'Modified',
  'ShowReporter', 'ReporterName', 'ReporterEmail', 'InternalNotes', 'GpsAccuracy', 'LocationSource',
  'Confirmations', 'CommentCount', 'Urgent', 'DuplicateOf', 'StatusLog',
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
  try {
    return await graph('POST', `/sites/${site()}/lists/${list()}/items`, { json: { fields } });
  } catch (err) {
    // Until provisioning/08-categories.ps1 has added the column, store the signal without it.
    if (fields.Subcategory === undefined || !/Subcategory' is not recognized/.test(err.message)) throw err;
    const { Subcategory, ...rest } = fields;
    return graph('POST', `/sites/${site()}/lists/${list()}/items`, { json: { fields: rest } });
  }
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

/** Deletes the photo folder of a signal (ignores a missing folder). */
export async function deletePhotos(signalId) {
  try {
    await graph('DELETE', `/drives/${drive()}/root:/${signalId}`);
  } catch (err) {
    if (!String(err.message).includes(' 404 ')) throw err;
  }
}

/** Downloads a photo; Graph answers with a redirect that fetch follows. */
export async function downloadPhoto(signalId, n) {
  return graph('GET', `/drives/${drive()}/root:/${signalId}/${n}.jpg:/content`, { raw: true });
}

/* ---------- "Потребители" (citizen accounts) ---------- */

const usersList = () => env('SP_USERS_LIST_ID');
const usersPath = () => `/sites/${site()}/lists/${usersList()}/items`;

export const USER_FIELDS = [
  'Title', 'FullName', 'Email', 'Provider', 'EmailVerified', 'Blocked', 'PasswordHash', 'CodeHash',
  'CodeExpires', 'CodeAttempts', 'FailedLogins', 'LockedUntil', 'TokenVersion', 'LastLogin',
  'Role', 'NotifyByEmail', 'Created', 'Points', 'Badges', 'ApprovedCount', 'RejectedCount', 'PublicName',
];
const userSelect = `fields($select=${USER_FIELDS.join(',')})`;

/** Finds an account by its unique login key (Title), e.g. "email:ivan@abv.bg" or "google:1234". */
export async function findUserByKey(key) {
  const params = new URLSearchParams({
    $expand: userSelect,
    $filter: `fields/Title eq '${String(key).replace(/'/g, "''")}'`,
    $top: '2',
  });
  const page = await graph('GET', `${usersPath()}?${params}`, {
    headers: { prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' },
  });
  return page.value[0] || null;
}

/** All accounts (for the operators' panel). */
export async function listUsers() {
  let next = `${usersPath()}?${new URLSearchParams({ $expand: userSelect, $top: '999' })}`;
  const items = [];
  while (next && items.length < 50000) {
    const page = await graph('GET', next);
    items.push(...page.value);
    next = page['@odata.nextLink'];
  }
  return items;
}

export const deleteUser = (id) => graph('DELETE', `${usersPath()}/${encodeURIComponent(id)}`);

export const getUser = (id) => graph('GET', `${usersPath()}/${encodeURIComponent(id)}?$expand=${userSelect}`);
export const createUser = (fields) => graph('POST', usersPath(), { json: { fields } });
export const updateUser = (id, fields) => graph('PATCH', `${usersPath()}/${encodeURIComponent(id)}/fields`, { json: fields });

/** Sends a plain-text email from MAIL_FROM (needs the Exchange "Application Mail.Send" role for that mailbox). */
/** Sends { subject, html } (or { subject, text }) from MAIL_FROM. */
/** attachments: [{ name, contentType, content (string) }] */
export async function sendMail(to, { subject, html, text, attachments = [] }) {
  return graph('POST', `/users/${encodeURIComponent(env('MAIL_FROM'))}/sendMail`, {
    json: {
      message: { subject, body: html ? { contentType: 'HTML', content: html } : { contentType: 'Text', content: text }, toRecipients: [{ emailAddress: { address: to } }],
        ...(attachments.length ? { attachments: attachments.map((a) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.name, contentType: a.contentType, contentBytes: Buffer.from(a.content, 'utf8').toString('base64') })) } : {}) },
      saveToSentItems: false,
    },
  });
}

/* ---------- "Активност" (confirmations, comments, follows, points history, reply templates) ---------- */

const activityPath = () => `/sites/${site()}/lists/${env('SP_ACTIVITY_LIST_ID')}/items`;
export const activityEnabled = () => Boolean(process.env.SP_ACTIVITY_LIST_ID);
const ACTIVITY_FIELDS = ['Title', 'Kind', 'SignalId', 'UserId', 'Body', 'Points', 'UserName', 'UserLevel', 'Hidden', 'Label', 'Created'];
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** Activity items matching an OData filter on fields (e.g. "fields/SignalId eq 12"), following paging. */
export async function listActivity(filter, max = 5000) {
  const params = new URLSearchParams({ $expand: `fields($select=${ACTIVITY_FIELDS.join(',')})`, $top: '999' });
  if (filter) params.set('$filter', filter);
  let next = `${activityPath()}?${params}`;
  const items = [];
  while (next && items.length < max) {
    const page = await graph('GET', next, { headers: { prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } });
    items.push(...page.value);
    next = page['@odata.nextLink'];
  }
  return items;
}

/** The activity item with this unique key (Title), or null. */
export async function findActivity(key) {
  return (await listActivity(`fields/Title eq ${q(key)}`, 1))[0] || null;
}
export const createActivity = (fields) => graph('POST', activityPath(), { json: { fields } });
export const updateActivity = (id, fields) => graph('PATCH', `${activityPath()}/${encodeURIComponent(id)}/fields`, { json: fields });
export const deleteActivity = (id) => graph('DELETE', `${activityPath()}/${encodeURIComponent(id)}`);
/** Deletes many Activity items, 20 per Graph $batch call (one subrequest each). */
export async function deleteActivities(ids) {
  for (let i = 0; i < ids.length; i += 20) {
    const requests = ids.slice(i, i + 20).map((id, n) => ({ id: String(n), method: 'DELETE', url: `${activityPath()}/${encodeURIComponent(id)}` }));
    await graph('POST', '/$batch', { json: { requests } });
  }
}
export const getActivity = (id) => graph('GET', `${activityPath()}/${encodeURIComponent(id)}?$expand=fields`);
