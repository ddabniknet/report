// Operators' panel. "Оператор" manages signals; "Администратор" also manages accounts.
// Roles are set in SharePoint (list "Потребители", column "Роля") or by an administrator in the panel.
import { forgetSession, ROLE_NAME, roleOf } from './lib/accounts.js';
import { requireUser } from './lib/auth.js';
import { HttpError, ValidationError } from './lib/errors.js';
import { deleteItem, deletePhotos, downloadPhoto, getItem, getUser, listItems, listUsers, updateFields, updateUser } from './lib/graph.js';
import { statusChanged } from './lib/notify.js';
import { catalog } from './lib/validate.js';
import { clearPublicCache, toPublic } from './routes.js';

const json = (status, body) => ({ status, jsonBody: body, headers: { 'cache-control': 'no-store' } });
const RANK = { citizen: 0, operator: 1, admin: 2 };

async function requireRole(request, role) {
  const user = await requireUser(request);
  if (RANK[user.role] < RANK[role]) throw new HttpError(403, 'Нямате права за тази операция.');
  return user;
}

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}

const route = (name, path, methods, role, action) => ({
  name, route: path, methods,
  handler: async (request, context) => {
    try {
      const user = await requireRole(request, role);
      return await action(request, user, context);
    } catch (err) {
      return fail(context, err);
    }
  },
});

/** Full view for operators: includes reporter data and internal notes. */
function toAdmin(item) {
  const f = item.fields;
  return {
    ...toPublic(item),
    isPublic: f.IsPublic === true,
    showName: f.ShowReporter === true,
    reporterId: f.ReporterId || '',
    reporterName: f.ReporterName || '',
    reporterEmail: f.ReporterEmail || '',
    notes: f.InternalNotes || '',
    locationSource: f.LocationSource || '',
  };
}

const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const statusNames = new Set(catalog.statuses.map((s) => s.name));
const categoryNames = new Set(catalog.categories.map((c) => c.name));
const settlements = new Set(catalog.settlements);

/** Maps an operator's edit to SharePoint fields, validating every value. */
function editFields(b) {
  const f = {};
  if (b.status !== undefined) { if (!statusNames.has(b.status)) throw new ValidationError('Невалиден статус.'); f.Status = b.status; }
  if (b.category !== undefined) { if (!categoryNames.has(b.category)) throw new ValidationError('Невалидна категория.'); f.Category = b.category; }
  if (b.settlement !== undefined) { if (!settlements.has(b.settlement)) throw new ValidationError('Невалидно населено място.'); f.Settlement = b.settlement; }
  if (b.isPublic !== undefined) f.IsPublic = b.isPublic === true;
  if (b.showName !== undefined) f.ShowReporter = b.showName === true;
  if (b.title !== undefined) { f.Title = text(b.title, catalog.limits.maxTitle); if (f.Title.length < 3) throw new ValidationError('Заглавието е твърде кратко.'); }
  if (b.description !== undefined) f.Description = text(b.description, catalog.limits.maxDescription);
  if (b.address !== undefined) f.Address = text(b.address, 200);
  if (b.response !== undefined) f.PublicResponse = text(b.response, 4000);
  if (b.notes !== undefined) f.InternalNotes = text(b.notes, 4000);
  return f;
}

export const adminRoutes = [
  route('adminSignals', 'admin/signals', ['GET'], 'operator', async () => {
    const items = await listItems();
    return json(200, items.map(toAdmin).sort((a, b) => b.id - a.id));
  }),

  route('adminSignalUpdate', 'admin/signals/{id:int}', ['PATCH'], 'operator', async (request, user, context) => {
    const { id } = request.params;
    let body;
    try { body = await request.json(); } catch { throw new ValidationError('Невалидна заявка.'); }
    const before = await getItem(id).catch(() => null);
    if (!before) throw new HttpError(404, 'Сигналът не е намерен.');
    const fields = editFields(body || {});
    if (!Object.keys(fields).length) throw new ValidationError('Няма промени.');
    await updateFields(id, fields);
    clearPublicCache();
    const after = await getItem(id);

    const old = before.fields;
    const change = {
      status: fields.Status && fields.Status !== old.Status ? fields.Status : null,
      published: fields.IsPublic === true && old.IsPublic !== true,
    };
    if ((change.status || change.published) && body.notify !== false) {
      change.response = after.fields.PublicResponse || '';
      await statusChanged(id, after.fields, change, context);
    }
    context.log(`Signal ${id} updated by u${user.itemId}: ${Object.keys(fields).join(', ')}`);
    return json(200, toAdmin(after));
  }),

  route('adminSignalDelete', 'admin/signals/{id:int}', ['DELETE'], 'admin', async (request, user, context) => {
    const { id } = request.params;
    await deletePhotos(id);
    await deleteItem(id);
    clearPublicCache();
    context.log(`Signal ${id} deleted by u${user.itemId}`);
    return json(200, { deleted: true });
  }),

  route('adminSignalPhoto', 'admin/signals/{id:int}/photos/{n:int}', ['GET'], 'operator', async (request) => {
    const { id, n } = request.params;
    const res = await downloadPhoto(id, n).catch(() => null);
    if (!res) return { status: 404 };
    return { status: 200, body: new Uint8Array(await res.arrayBuffer()), headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600' } };
  }),

  route('adminUsers', 'admin/users', ['GET'], 'admin', async () => {
    const items = await listUsers();
    return json(200, items.map((i) => ({
      id: Number(i.id),
      name: i.fields.FullName || '',
      email: i.fields.Email || '',
      provider: i.fields.Provider || '',
      role: roleOf(i.fields),
      blocked: i.fields.Blocked === true,
      emailVerified: i.fields.EmailVerified === true,
      lastLogin: i.fields.LastLogin || '',
      created: i.fields.Created || '',
    })).sort((a, b) => b.id - a.id));
  }),

  route('adminUserUpdate', 'admin/users/{id:int}', ['PATCH'], 'admin', async (request, user) => {
    const { id } = request.params;
    let body;
    try { body = await request.json(); } catch { throw new ValidationError('Невалидна заявка.'); }
    if (String(id) === String(user.itemId)) throw new ValidationError('Не можете да променяте собствения си профил оттук.');
    const target = await getUser(id).catch(() => null);
    if (!target) throw new HttpError(404, 'Профилът не е намерен.');
    const fields = {};
    if (body.role !== undefined) {
      if (!ROLE_NAME[body.role]) throw new ValidationError('Невалидна роля.');
      fields.Role = ROLE_NAME[body.role];
    }
    if (body.blocked !== undefined) fields.Blocked = body.blocked === true;
    if (!Object.keys(fields).length) throw new ValidationError('Няма промени.');
    await updateUser(id, fields);
    forgetSession(id);
    return json(200, { updated: true });
  }),
];
