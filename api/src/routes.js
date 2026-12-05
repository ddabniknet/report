// Route table of the API (served by server.mjs).
import { requireUser } from './lib/auth.js';
import { HttpError } from './lib/errors.js';
import { authRoutes } from './routes-auth.js';
import { adminRoutes } from './routes-admin.js';
import { communityRoutes } from './routes-community.js';
import { feedbackRoutes } from './routes-feedback.js';
import { gdprRoutes } from './routes-gdpr.js';
import { award, levelOf, POINTS, shortName, userItemId } from './lib/loyalty.js';
import { signalReceived } from './lib/notify.js';
import { createItem, downloadPhoto, getItem, listItems, listUsers, updateFields, uploadPhoto } from './lib/graph.js';
import { catalog, parseNewSignal, ValidationError } from './lib/validate.js';

export const routes = [...authRoutes, ...adminRoutes, ...communityRoutes, ...feedbackRoutes, ...gdprRoutes];

const json = (status, body, extra = {}) => ({ status, jsonBody: body, headers: extra });

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}

/** Status history: [{ s: status, at: ISO date }], oldest first. */
export function parseLog(f) {
  try {
    const log = JSON.parse(f.StatusLog || '[]');
    if (Array.isArray(log) && log.length) return log;
  } catch { /* fall through */ }
  return [{ s: catalog.statuses[0].name, at: f.Created }];
}
export const appendLog = (f, status) => JSON.stringify([...parseLog(f), { s: status, at: new Date().toISOString() }]);

/** Public view of a signal: reporter data only when the citizen chose to show their name. */
export function toPublic(item, users) {
  const f = item.fields;
  const reporter = users?.get(userItemId(f.ReporterId));
  return {
    id: Number(item.id),
    title: f.Title,
    description: f.Description,
    category: f.Category,
    subcategory: f.Subcategory || '',
    settlement: f.Settlement,
    address: f.Address || '',
    lat: f.Latitude,
    lng: f.Longitude,
    status: f.Status,
    response: f.PublicResponse || '',
    photos: Number(f.PhotoCount || 0),
    reporter: f.ShowReporter === true && f.ReporterName ? shortName(f.ReporterName) : '',
    reporterLevel: f.ShowReporter === true && reporter ? levelOf(reporter.Points).level : null,
    reporterId: f.ShowReporter === true && reporter?.PublicName === true ? userItemId(f.ReporterId) : null,
    confirmations: Number(f.Confirmations || 0),
    comments: Number(f.CommentCount || 0),
    urgent: f.Urgent === true,
    log: parseLog(f),
    accuracy: f.GpsAccuracy ?? null,
    created: f.Created,
    modified: f.Modified,
  };
}

const odata = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Public list is cached briefly so the map does not hit SharePoint on every visit.
let publicCache = { at: 0, data: null };
export const clearPublicCache = () => { publicCache = { at: 0, data: null }; };
const PUBLIC_TTL = 60_000;

routes.push({
  name: 'signalsPublic',
  route: 'signals',
  methods: ['GET'],
  handler: async (request, context) => {
    try {
      if (!publicCache.data || Date.now() - publicCache.at > PUBLIC_TTL) {
        const [items, users] = await Promise.all([listItems(), listUsers().catch(() => [])]);
        const byId = new Map(users.map((u) => [Number(u.id), u.fields]));
        publicCache = {
          at: Date.now(),
          data: items.filter((i) => i.fields.IsPublic === true).map((i) => toPublic(i, byId))
            .sort((a, b) => b.id - a.id),
        };
      }
      return json(200, publicCache.data, { 'cache-control': 'public, max-age=60' });
    } catch (err) {
      return fail(context, err);
    }
  },
});

routes.push({
  name: 'signalsMine',
  route: 'signals/mine',
  methods: ['GET'],
  handler: async (request, context) => {
    try {
      const user = await requireUser(request);
      const items = await listItems(`fields/ReporterId eq ${odata(user.id)}`);
      return json(200, items.map((i) => ({ ...toPublic(i), isPublic: i.fields.IsPublic === true, showName: i.fields.ShowReporter === true }))
        .sort((a, b) => b.id - a.id), { 'cache-control': 'no-store' });
    } catch (err) {
      return fail(context, err);
    }
  },
});

routes.push({
  name: 'signalsCreate',
  route: 'signals',
  methods: ['POST'],
  handler: async (request, context) => {
    try {
      const user = await requireUser(request);

      let body;
      try { body = await request.json(); } catch { throw new ValidationError('Невалидна заявка.'); }
      const { fields, photos } = parseNewSignal(body);

      const dayAgo = Date.now() - 24 * 3600 * 1000;
      const mine = await listItems(`fields/ReporterId eq ${odata(user.id)}`);
      if (mine.filter((i) => Date.parse(i.fields.Created) > dayAgo).length >= catalog.limits.maxPerUserPerDay) {
        throw new ValidationError('Достигнахте дневния лимит на сигнали. Опитайте утре.');
      }

      const item = await createItem({
        ...fields,
        Status: catalog.statuses[0].name,
        IsPublic: false,
        PhotoCount: 0,
        ReporterId: user.id,
        ReporterName: user.name,
        ReporterEmail: user.email,
        Confirmations: 0,
        CommentCount: 0,
        StatusLog: JSON.stringify([{ s: catalog.statuses[0].name, at: new Date().toISOString() }]),
      });

      let uploaded = 0;
      for (const photo of photos) {
        try {
          await uploadPhoto(item.id, uploaded + 1, photo.bytes, photo.type);
          uploaded++;
        } catch (err) {
          context.warn(`Photo upload failed for signal ${item.id}`, err);
        }
      }
      if (uploaded) await updateFields(item.id, { PhotoCount: uploaded });

      let points = 0;
      try {
        if (await award(user.itemId, POINTS.create, `Подаден сигнал № ${item.id}`, { key: `create:${item.id}`, signalId: item.id }) !== null) points += POINTS.create;
        if (uploaded && await award(user.itemId, POINTS.photo, `Снимка към сигнал № ${item.id}`, { key: `photo:${item.id}`, signalId: item.id }) !== null) points += POINTS.photo;
      } catch (err) { context.warn('Points not awarded', err); }

      context.log(`Signal ${item.id} created`);
      await signalReceived(item.id, { ...fields, ReporterId: user.id, ReporterName: user.name, ReporterEmail: user.email }, points, context);
      return json(201, { id: Number(item.id), photos: uploaded, photosFailed: photos.length - uploaded, points });
    } catch (err) {
      return fail(context, err);
    }
  },
});

routes.push({
  name: 'signalPhoto',
  route: 'signals/{id:int}/photos/{n:int}',
  methods: ['GET'],
  handler: async (request, context) => {
    try {
      const { id, n } = request.params;
      const item = await getItem(id).catch(() => null);
      const count = Number(item?.fields?.PhotoCount || 0);
      if (!item || item.fields.IsPublic !== true || Number(n) < 1 || Number(n) > count) {
        return { status: 404 };
      }
      const res = await downloadPhoto(id, n);
      return {
        status: 200,
        body: Buffer.from(await res.arrayBuffer()),
        headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' },
      };
    } catch (err) {
      return fail(context, err);
    }
  },
});

routes.push({
  name: 'catalog',
  route: 'catalog',
  methods: ['GET'],
  handler: async () => json(200, catalog, { 'cache-control': 'public, max-age=3600' }),
});
