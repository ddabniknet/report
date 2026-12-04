// Route table of the API (served by server.mjs).
import { requireUser } from './lib/auth.js';
import { HttpError } from './lib/errors.js';
import { authRoutes } from './routes-auth.js';
import { adminRoutes } from './routes-admin.js';
import { signalReceived } from './lib/notify.js';
import { createItem, downloadPhoto, getItem, listItems, updateFields, uploadPhoto } from './lib/graph.js';
import { catalog, parseNewSignal, ValidationError } from './lib/validate.js';

export const routes = [...authRoutes, ...adminRoutes];

const json = (status, body, extra = {}) => ({ status, jsonBody: body, headers: extra });

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}

/** Public view of a signal: reporter data only when the citizen chose to show their name. */
export function toPublic(item) {
  const f = item.fields;
  return {
    id: Number(item.id),
    title: f.Title,
    description: f.Description,
    category: f.Category,
    settlement: f.Settlement,
    address: f.Address || '',
    lat: f.Latitude,
    lng: f.Longitude,
    status: f.Status,
    response: f.PublicResponse || '',
    photos: Number(f.PhotoCount || 0),
    reporter: f.ShowReporter === true && f.ReporterName ? f.ReporterName : '',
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
        const items = await listItems();
        publicCache = {
          at: Date.now(),
          data: items.filter((i) => i.fields.IsPublic === true).map(toPublic)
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

      context.log(`Signal ${item.id} created`);
      await signalReceived(item.id, { ...fields, ReporterId: user.id, ReporterName: user.name, ReporterEmail: user.email }, context);
      return json(201, { id: Number(item.id), photos: uploaded, photosFailed: photos.length - uploaded });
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
