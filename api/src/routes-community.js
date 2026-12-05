// Community and loyalty: "И аз го виждам", following a signal, comments, ranking, own profile with
// level and badges, and the operators' tools for them (hiding comments, manual points and badges,
// reply templates). Everything is stored in the SharePoint list "Активност".
import { forgetSession, roleOf } from './lib/accounts.js';
import { requireUser } from './lib/auth.js';
import { HttpError, ValidationError } from './lib/errors.js';
import {
  activityEnabled, createActivity, deleteActivity, findActivity, getActivity, getItem, getUser, listActivity,
  listItems, listUsers, updateActivity, updateFields, updateUser,
} from './lib/graph.js';
import { ANONYMOUS, award, badgesFor, BADGES, isBadge, LEVELS, levelOf, POINTS, publicNameOf, revoke, userItemId } from './lib/loyalty.js';
import { rateLimit } from './lib/security.js';
import { clearPublicCache } from './routes.js';

const json = (status, body) => ({ status, jsonBody: body, headers: { 'cache-control': 'no-store' } });
const RANK = { citizen: 0, operator: 1, admin: 2 };

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}
async function body(request) {
  try { return (await request.json()) || {}; } catch { throw new ValidationError('Невалидна заявка.'); }
}
async function optionalUser(request) {
  if (!request.headers.get('authorization')) return null;
  try { return await requireUser(request); } catch { return null; }
}
function needActivity() {
  if (!activityEnabled()) throw new HttpError(503, 'Тази функция още не е включена.');
}
async function publicSignal(id) {
  const item = await getItem(id).catch(() => null);
  if (!item || item.fields.IsPublic !== true) throw new HttpError(404, 'Сигналът не е намерен.');
  return item;
}
const route = (name, path, methods, role, action) => ({
  name, route: path, methods,
  handler: async (request, context) => {
    try {
      let user = null;
      if (role === 'optional') user = await optionalUser(request);
      else if (role) {
        user = await requireUser(request);
        if (RANK[user.role] < RANK[role]) throw new HttpError(403, 'Нямате права за тази операция.');
      }
      if (role !== 'optional' && role) rateLimit(`u:${user.itemId}`, 120, 60_000);
      return await action(request, user, context);
    } catch (err) {
      return fail(context, err);
    }
  },
});

const bySignal = (id, kind) => listActivity(`fields/SignalId eq ${Number(id)} and fields/Kind eq '${kind}'`);
const byUser = (id, kind) => listActivity(`fields/UserId eq ${Number(id)} and fields/Kind eq '${kind}'`);

/** User ids following a signal (used for status emails). */
export async function followersOf(signalId) {
  if (!activityEnabled()) return [];
  return (await bySignal(signalId, 'follow')).map((a) => Number(a.fields.UserId)).filter(Boolean);
}

function toComment(a) {
  return {
    id: Number(a.id),
    name: a.fields.UserName || ANONYMOUS,
    // Link to the author's profile only for signed comments (an anonymous one must stay unlinkable).
    userId: !a.fields.UserName || [ANONYMOUS, 'Редакция'].includes(a.fields.UserName) ? null : Number(a.fields.UserId) || null,
    level: Number(a.fields.UserLevel || 1),
    badge: a.fields.Label || '',
    text: a.fields.Body || '',
    created: a.fields.Created,
    hidden: a.fields.Hidden === true,
  };
}

/* ---------- Ranking (cached) ---------- */

const STAFF_LABEL = { operator: 'Редакция', admin: 'Редакция' };
/** Citizens always take part; operators and administrators only when they publish their profile. */
const listed = (f) => roleOf(f) === 'citizen' || f.PublicName === true;

const rankCache = new Map();
const RANK_TTL = 5 * 60_000;

const PERIODS = ['week', 'month', 'year', 'all'];
function periodStart(period) {
  const now = new Date();
  if (period === 'week') { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
  return period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), 0, 1);
}
/** Per citizen: public signals, resolved ones and the settlement they report from most. */
async function signalStats() {
  const hit = rankCache.get('signals');
  if (hit && Date.now() - hit.at < RANK_TTL) return hit.rows;
  const stats = new Map();
  for (const i of await listItems()) {
    const uid = userItemId(i.fields.ReporterId);
    if (!uid) continue;
    const s = stats.get(uid) || { signals: 0, published: 0, resolved: 0, places: {} };
    s.signals++;
    if (i.fields.IsPublic === true) s.published++;
    if (i.fields.Status === 'Решен') s.resolved++;
    if (i.fields.Settlement) s.places[i.fields.Settlement] = (s.places[i.fields.Settlement] || 0) + 1;
    stats.set(uid, s);
  }
  for (const s of stats.values()) s.settlement = Object.entries(s.places).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  rankCache.set('signals', { at: Date.now(), rows: stats });
  return stats;
}

async function ranking(period) {
  const hit = rankCache.get(period);
  if (hit && Date.now() - hit.at < RANK_TTL) return hit.rows;
  const [users, stats] = await Promise.all([listUsers(), signalStats()]);
  const byId = new Map(users.map((u) => [Number(u.id), u.fields]));
  let totals;
  if (period === 'all') {
    totals = users.map((u) => [Number(u.id), Number(u.fields.Points || 0)]);
  } else {
    const start = periodStart(period);
    const sums = new Map();
    for (const a of await listActivity("fields/Kind eq 'points'", 20000)) {
      if (Date.parse(a.fields.Created) < start.getTime()) continue;
      const uid = Number(a.fields.UserId);
      sums.set(uid, (sums.get(uid) || 0) + Number(a.fields.Points || 0));
    }
    totals = [...sums];
  }
  const rows = totals
    .filter(([id, pts]) => pts > 0 && byId.has(id) && byId.get(id).Blocked !== true && listed(byId.get(id)))
    .sort((a, b) => b[1] - a[1])
    .map(([id, pts], i) => {
      const f = byId.get(id);
      const s = stats.get(id) || {};
      return {
        rank: i + 1, userId: id, name: publicNameOf(f), anonymous: f.PublicName !== true, staff: STAFF_LABEL[roleOf(f)] || null, level: levelOf(f.Points).level, points: pts,
        signals: s.published || 0, resolved: s.resolved || 0, settlement: s.settlement || '',
        badges: String(f.Badges || '').split(',').filter(Boolean).length,
      };
    });
  rankCache.set(period, { at: Date.now(), rows });
  return rows;
}

/* ---------- Templates ---------- */

const DEFAULT_TEMPLATES = [
  { label: 'Приет', body: 'Благодарим! Проверихме сигнала и го публикувахме на картата.' },
  { label: 'Към общината', body: 'Изпратихме сигнала до Община Долни Дъбник. Ще следим и ще пишем тук при промяна.' },
  { label: 'В процес', body: 'Общината потвърди, че работи по проблема.' },
  { label: 'Решен', body: 'Проблемът е отстранен. Благодарим, че помогнахте!' },
  { label: 'Дубъл', body: 'Вече има сигнал за това място – обединихме вашия с него. Благодарим!' },
  { label: 'Отхвърлен', body: 'Сигналът не е в обхвата на общината или не съдържа достатъчно данни.' },
];
const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);

export const communityRoutes = [
  route('signalActivity', 'signals/{id:int}/activity', ['GET'], 'optional', async (request, user) => {
    needActivity();
    const { id } = request.params;
    const operator = user && RANK[user.role] >= 1;
    const item = await getItem(id).catch(() => null);
    if (!item || (item.fields.IsPublic !== true && !operator)) throw new HttpError(404, 'Сигналът не е намерен.');
    const all = await listActivity(`fields/SignalId eq ${Number(id)}`);
    const kind = (k) => all.filter((a) => a.fields.Kind === k);
    const mine = (k) => Boolean(user && kind(k).some((a) => Number(a.fields.UserId) === Number(user.itemId)));
    return json(200, {
      confirmations: kind('confirm').length,
      followers: kind('follow').length,
      comments: kind('comment').filter((a) => operator || a.fields.Hidden !== true).map(toComment).sort((a, b) => a.id - b.id),
      mine: { confirmed: mine('confirm'), following: mine('follow'), own: Boolean(user && item.fields.ReporterId === user.id) },
    });
  }),

  route('signalConfirm', 'signals/{id:int}/confirm', ['POST'], 'citizen', async (request, user) => {
    needActivity();
    const { id } = request.params;
    const item = await publicSignal(id);
    if (item.fields.ReporterId === user.id) throw new ValidationError('Това е ваш сигнал.');
    const key = `confirm:${id}:${user.itemId}`;
    const existing = await findActivity(key);
    if (existing) {
      await deleteActivity(existing.id);
      await revoke(user.itemId, key);
    } else {
      await createActivity({ Title: key, Kind: 'confirm', SignalId: Number(id), UserId: Number(user.itemId) });
      await award(user.itemId, POINTS.confirm, `„И аз го виждам“ на сигнал № ${id}`, { key, signalId: id });
    }
    const count = (await bySignal(id, 'confirm')).length;
    await updateFields(id, { Confirmations: count });
    clearPublicCache();
    return json(200, { confirmed: !existing, confirmations: count });
  }),

  route('signalFollow', 'signals/{id:int}/follow', ['POST'], 'citizen', async (request, user) => {
    needActivity();
    const { id } = request.params;
    await publicSignal(id);
    const key = `follow:${id}:${user.itemId}`;
    const existing = await findActivity(key);
    if (existing) await deleteActivity(existing.id);
    else await createActivity({ Title: key, Kind: 'follow', SignalId: Number(id), UserId: Number(user.itemId) });
    return json(200, { following: !existing });
  }),

  route('signalComment', 'signals/{id:int}/comments', ['POST'], 'citizen', async (request, user) => {
    needActivity();
    const { id } = request.params;
    rateLimit(`comment:${user.itemId}`, 10, 3600_000);
    const text = cleanText((await body(request)).text, 1000);
    if (text.length < 2) throw new ValidationError('Напишете коментар.');
    await publicSignal(id);
    const me = await getUser(user.itemId);
    const staff = RANK[user.role] >= 1;
    const created = await createActivity({
      Title: `comment:${id}:${crypto.randomUUID()}`, Kind: 'comment', SignalId: Number(id), UserId: Number(user.itemId),
      Body: text, UserName: staff ? 'Редакция' : publicNameOf(me.fields), UserLevel: levelOf(me.fields.Points).level,
      Label: staff ? 'Оператор' : '',
    });
    const count = (await bySignal(id, 'comment')).filter((a) => a.fields.Hidden !== true).length;
    await updateFields(id, { CommentCount: count });
    clearPublicCache();
    return json(201, toComment(await getActivity(created.id)));
  }),

  route('ranking', 'ranking', ['GET'], 'optional', async (request, user) => {
    needActivity();
    const period = PERIODS.includes(request.query.get('period')) ? request.query.get('period') : 'month';
    const all = await ranking(period);
    const place = request.query.get('settlement') || '';
    const rows = place ? all.filter((r) => r.settlement === place).map((r, i) => ({ ...r, rank: i + 1 })) : all;
    const mark = (r) => ({ ...r, me: Boolean(user && r.userId === Number(user.itemId)) });
    const me = user ? rows.find((r) => r.userId === Number(user.itemId)) || null : null;
    return json(200, { period, settlement: place, total: rows.length, top: rows.slice(0, 50).map(mark), me: me && mark(me), levels: LEVELS });
  }),

  route('publicProfile', 'users/{id:int}', ['GET'], 'optional', async (request, user) => {
    needActivity();
    const id = Number(request.params.id);
    const hit = rankCache.get(`u${id}`);
    let out = hit && Date.now() - hit.at < RANK_TTL ? hit.rows : null;
    if (!out) {
      const target = await getUser(id).catch(() => null);
      const f = target?.fields;
      if (!f || f.Blocked === true || !listed(f)) throw new HttpError(404, 'Профилът не е намерен.');
      const [signals, confirms, rows] = await Promise.all([
        listItems(`fields/ReporterId eq 'u${id}'`).then((x) => x.map((i) => ({ id: Number(i.id), ...i.fields }))),
        byUser(id, 'confirm').then((x) => x.length),
        ranking('all'),
      ]);
      const anonymous = f.PublicName !== true;
      const created = new Date(f.Created);
      out = {
        id, name: publicNameOf(f), anonymous, staff: STAFF_LABEL[roleOf(f)] || null,
        level: levelOf(f.Points), levels: LEVELS,
        rank: rows.find((r) => r.userId === id)?.rank || null, ranked: rows.length,
        since: created.toLocaleDateString('bg-BG', { month: 'long', year: 'numeric', timeZone: 'Europe/Sofia' }),
        badges: badgesFor(f, signals, confirms).map(({ id: b, name, desc, earned }) => ({ id: b, name, desc, earned })),
        stats: {
          signals: signals.filter((s) => s.IsPublic === true).length,
          resolved: signals.filter((s) => s.IsPublic === true && s.Status === 'Решен').length,
          confirmations: confirms,
          settlements: new Set(signals.map((s) => s.Settlement).filter(Boolean)).size,
        },
        // Only signals the citizen chose to sign with their name, and only when the profile is public.
        signals: anonymous ? [] : signals.filter((s) => s.IsPublic === true && s.ShowReporter === true)
          .sort((a, b) => b.id - a.id).slice(0, 20)
          .map((s) => ({ id: s.id, title: s.Title, category: s.Category, settlement: s.Settlement, status: s.Status, created: s.Created })),
      };
      rankCache.set(`u${id}`, { at: Date.now(), rows: out });
    }
    return json(200, { ...out, me: Boolean(user && Number(user.itemId) === id) });
  }),

  route('profile', 'auth/profile', ['GET'], 'citizen', async (request, user) => {
    const me = await getUser(user.itemId);
    const f = me.fields;
    const signals = (await listItems(`fields/ReporterId eq '${user.id}'`)).map((i) => i.fields);
    const confirms = activityEnabled() ? (await byUser(user.itemId, 'confirm')).length : 0;
    const history = activityEnabled()
      ? (await byUser(user.itemId, 'points')).sort((a, b) => Date.parse(b.fields.Created) - Date.parse(a.fields.Created)).slice(0, 15)
        .map((a) => ({ points: Number(a.fields.Points || 0), reason: a.fields.Body || '', at: a.fields.Created }))
      : [];
    return json(200, {
      id: Number(user.itemId),
      level: levelOf(f.Points),
      levels: LEVELS,
      rules: POINTS,
      publicName: f.PublicName === true,
      shownAs: publicNameOf(f),
      badges: badgesFor(f, signals, confirms),
      stats: {
        signals: signals.length,
        published: signals.filter((s) => s.IsPublic === true).length,
        resolved: signals.filter((s) => s.Status === 'Решен').length,
        confirmations: confirms,
      },
      history,
    });
  }),

  /* ----- operators ----- */

  route('adminComment', 'admin/comments/{id:int}', ['PATCH'], 'operator', async (request) => {
    needActivity();
    const { id } = request.params;
    const a = await getActivity(id).catch(() => null);
    if (!a || a.fields.Kind !== 'comment') throw new HttpError(404, 'Коментарът не е намерен.');
    const hidden = (await body(request)).hidden === true;
    await updateActivity(id, { Hidden: hidden });
    const sid = Number(a.fields.SignalId);
    const count = (await bySignal(sid, 'comment'))
      .filter((c) => (Number(c.id) === Number(id) ? !hidden : c.fields.Hidden !== true)).length;
    await updateFields(sid, { CommentCount: count }).catch(() => {});
    clearPublicCache();
    return json(200, { updated: true });
  }),

  route('adminTemplates', 'admin/templates', ['GET'], 'operator', async () => {
    if (!activityEnabled()) return json(200, DEFAULT_TEMPLATES.map((t, i) => ({ id: null, key: i, ...t })));
    const items = await listActivity("fields/Kind eq 'template'");
    if (!items.length) return json(200, DEFAULT_TEMPLATES.map((t) => ({ id: null, ...t })));
    return json(200, items.map((a) => ({ id: Number(a.id), label: a.fields.Label || '', body: a.fields.Body || '' })).sort((a, b) => a.id - b.id));
  }),

  route('adminTemplateSave', 'admin/templates', ['POST'], 'operator', async (request) => {
    needActivity();
    const b = await body(request);
    const label = cleanText(b.label, 60);
    const text = cleanText(b.body, 2000);
    if (!label || text.length < 3) throw new ValidationError('Попълнете име и текст на шаблона.');
    // First save: store the defaults too, so the list stays complete.
    if (!(await listActivity("fields/Kind eq 'template'", 1)).length) {
      for (const t of DEFAULT_TEMPLATES) await createActivity({ Title: `template:${crypto.randomUUID()}`, Kind: 'template', Label: t.label, Body: t.body });
    }
    if (b.id) await updateActivity(b.id, { Label: label, Body: text });
    else await createActivity({ Title: `template:${crypto.randomUUID()}`, Kind: 'template', Label: label, Body: text });
    return json(200, { saved: true });
  }),

  route('adminTemplateDelete', 'admin/templates/{id:int}', ['DELETE'], 'operator', async (request) => {
    needActivity();
    const a = await getActivity(request.params.id).catch(() => null);
    if (!a || a.fields.Kind !== 'template') throw new HttpError(404, 'Шаблонът не е намерен.');
    await deleteActivity(a.id);
    return json(200, { deleted: true });
  }),

  route('adminUserPoints', 'admin/users/{id:int}/points', ['POST'], 'admin', async (request, user) => {
    needActivity();
    const { id } = request.params;
    const b = await body(request);
    const delta = Math.trunc(Number(b.points));
    const reason = cleanText(b.reason, 200);
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 1000) throw new ValidationError('Точките трябва да са между -1000 и 1000.');
    if (reason.length < 3) throw new ValidationError('Напишете причина.');
    const total = await award(id, delta, `${reason} (от редакцията)`);
    if (total === null) throw new HttpError(404, 'Профилът не е намерен.');
    forgetSession(id);
    return json(200, { points: total, level: levelOf(total) });
  }),

  route('adminUserBadge', 'admin/users/{id:int}/badges', ['POST'], 'admin', async (request) => {
    const { id } = request.params;
    const b = await body(request);
    if (!isBadge(b.badge)) throw new ValidationError('Непозната значка.');
    const target = await getUser(id).catch(() => null);
    if (!target) throw new HttpError(404, 'Профилът не е намерен.');
    const set = new Set(String(target.fields.Badges || '').split(',').map((s) => s.trim()).filter(Boolean));
    if (b.on === false) set.delete(b.badge); else set.add(b.badge);
    await updateUser(id, { Badges: [...set].join(',') });
    return json(200, { badges: [...set] });
  }),

  route('adminUserHistory', 'admin/users/{id:int}/history', ['GET'], 'admin', async (request) => {
    const { id } = request.params;
    const target = await getUser(id).catch(() => null);
    if (!target) throw new HttpError(404, 'Профилът не е намерен.');
    const history = activityEnabled()
      ? (await byUser(id, 'points')).sort((a, b) => Date.parse(b.fields.Created) - Date.parse(a.fields.Created)).slice(0, 20)
        .map((a) => ({ points: Number(a.fields.Points || 0), reason: a.fields.Body || '', at: a.fields.Created }))
      : [];
    const manual = String(target.fields.Badges || '').split(',').map((s) => s.trim()).filter(Boolean);
    return json(200, { history, badges: BADGES.map((b) => ({ id: b.id, name: b.name, manual: b.manual === true, given: manual.includes(b.id) })) });
  }),
];
