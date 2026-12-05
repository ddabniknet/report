// Data-protection (GDPR) requests: anyone can file one from the site; administrators handle them in
// the panel, build a report of the personal data held about the person and send the answer.
// Stored in "Активност" (Kind "gdpr"): Label = type, Hidden = closed, Body = JSON with the details.
import { requireUser } from './lib/auth.js';
import { renderEmail, p, small, reply, button } from './lib/email-template.js';
import { HttpError, ValidationError } from './lib/errors.js';
import {
  activityEnabled, createActivity, getActivity, listActivity, listItems, listUsers, sendMail, updateActivity,
} from './lib/graph.js';
import { levelOf } from './lib/loyalty.js';
import { clientIp, rateLimit } from './lib/security.js';

const json = (status, body) => ({ status, jsonBody: body, headers: { 'cache-control': 'no-store' } });
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);
const SITE = () => (process.env.SITE_ORIGINS || 'https://report.ddabnik.net').split(',')[0].trim();

export const GDPR_TYPES = {
  access: 'Достъп до данните ми (какви данни имате и как ги обработвате)',
  portability: 'Копие на данните ми във файл (преносимост)',
  rectify: 'Поправка на неточни данни',
  erase: 'Изтриване на данните ми',
  restrict: 'Ограничаване на обработването',
  object: 'Възражение срещу обработването',
  withdraw: 'Оттегляне на съгласие',
};
export const GDPR_STATUS = { new: 'Нова', progress: 'В процес', done: 'Изпълнена', rejected: 'Отказана' };
const DAYS = 30; // Art. 12(3): answer within one month

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}
const route = (name, path, methods, admin, action) => ({
  name, route: path, methods,
  handler: async (request, context) => {
    try {
      if (!activityEnabled()) throw new HttpError(503, 'Тази функция още не е включена.');
      let user = null;
      if (admin) {
        user = await requireUser(request);
        if (user.role !== 'admin') throw new HttpError(403, 'Само администратор може да разглежда заявките.');
      } else if (request.headers.get('authorization')) {
        user = await requireUser(request).catch(() => null);
      }
      return await action(request, user, context);
    } catch (err) {
      return fail(context, err);
    }
  },
});
async function body(request) {
  try { return (await request.json()) || {}; } catch { throw new ValidationError('Невалидна заявка.'); }
}
const parse = (a) => { try { return JSON.parse(a.fields.Body || '{}'); } catch { return {}; } };
const due = (created) => new Date(Date.parse(created) + DAYS * 864e5).toISOString();

function toRequest(a) {
  const d = parse(a);
  return {
    id: Number(a.id), type: a.fields.Label, typeLabel: GDPR_TYPES[a.fields.Label] || a.fields.Label,
    name: d.name || '', email: d.email || '', details: d.details || '', verified: d.verified === true,
    userId: a.fields.UserId ?? null, status: d.status || 'new', response: d.response || '', log: d.log || [],
    created: a.fields.Created, due: due(a.fields.Created), closed: a.fields.Hidden === true,
  };
}

/* ---------- The data report ---------- */

const PROCESSING = [
  ['Профил (име, имейл, начин на вход, роля)', 'Вход в системата и връзка с вас по подадените сигнали', 'Договор / правила за ползване – чл. 6, ал. 1, б. „б“ ОРЗД', 'Докато профилът съществува'],
  ['Сигнали (текст, снимки, място, статус)', 'Публикуване на проблема и проследяване до решаването му', 'Съгласие и обществен интерес – чл. 6, ал. 1, б. „а“ и „д“', 'Докато сигналът е полезен; при изтриване на профила остава без име и имейл'],
  ['Коментари, потвърждения, следвания', 'Обсъждане на сигналите и известия', 'Съгласие – чл. 6, ал. 1, б. „а“', 'Докато профилът съществува'],
  ['Точки, нива, значки', 'Програмата за лоялност и класацията', 'Съгласие – чл. 6, ал. 1, б. „а“', 'Докато профилът съществува'],
  ['Технически данни (IP адрес за защита от злоупотреби)', 'Сигурност и ограничаване на спам', 'Легитимен интерес – чл. 6, ал. 1, б. „е“', 'Само в паметта на сървъра, до 1 час'],
];
const RECIPIENTS = 'Microsoft (SharePoint, Exchange – съхранение и имейли), Cloudflare (сървър на API-то), GitHub (хостинг на сайта), Google и Facebook (само ако сте влезли с тях). Данни не се продават и не се дават на трети лица за реклама.';

/** Everything held about the account with this email (or user id). */
async function buildReport(email, userId) {
  const users = await listUsers();
  const mail = String(email || '').toLowerCase();
  const u = users.find((x) => (userId && Number(x.id) === Number(userId)) || (mail && String(x.fields.Email || '').toLowerCase() === mail));
  const report = { generated: new Date().toISOString(), controller: 'Медийна група Плевен ЕООД, ЕИК 208458185', account: null, signals: [], comments: [], confirmations: 0, follows: 0, points: [], feedback: [], processing: PROCESSING.map(([data, purpose, basis, retention]) => ({ data, purpose, basis, retention })), recipients: RECIPIENTS };
  if (!u) return report;
  const f = u.fields;
  report.account = {
    id: Number(u.id), name: f.FullName || '', email: f.Email || '', provider: f.Provider || '', role: f.Role || 'Гражданин',
    emailVerified: f.EmailVerified === true, publicName: f.PublicName === true, notifications: f.NotifyByEmail !== false,
    points: Number(f.Points || 0), level: levelOf(f.Points).name, badges: f.Badges || '', created: f.Created, lastLogin: f.LastLogin || '',
  };
  const [signals, activity] = await Promise.all([listItems(`fields/ReporterId eq 'u${u.id}'`), listActivity(`fields/UserId eq ${Number(u.id)}`, 5000)]);
  report.signals = signals.map((i) => ({
    id: Number(i.id), title: i.fields.Title, description: i.fields.Description, category: i.fields.Category, settlement: i.fields.Settlement,
    address: i.fields.Address || '', lat: i.fields.Latitude, lng: i.fields.Longitude, status: i.fields.Status, public: i.fields.IsPublic === true,
    nameShown: i.fields.ShowReporter === true, photos: Number(i.fields.PhotoCount || 0), created: i.fields.Created,
  }));
  const kind = (k) => activity.filter((a) => a.fields.Kind === k);
  report.comments = kind('comment').map((a) => ({ signal: a.fields.SignalId, text: a.fields.Body, shownAs: a.fields.UserName, created: a.fields.Created }));
  report.confirmations = kind('confirm').length;
  report.follows = kind('follow').length;
  report.points = kind('points').map((a) => ({ points: a.fields.Points, reason: a.fields.Body, at: a.fields.Created }));
  report.feedback = kind('feedback').map((a) => ({ type: a.fields.Label, text: a.fields.Body, at: a.fields.Created }));
  return report;
}

/** The report as readable plain text (for the email body and the .txt attachment). */
function reportText(r) {
  const L = [];
  L.push('СПРАВКА ЗА ЛИЧНИТЕ ДАННИ – Сигнали Д.Дъбник', `Изготвена: ${new Date(r.generated).toLocaleString('bg-BG', { timeZone: 'Europe/Sofia' })}`, `Администратор: ${r.controller}`, '');
  if (!r.account) { L.push('Не открихме профил с този имейл. Не обработваме други лични данни за вас.'); return L.join('\n'); }
  const a = r.account;
  L.push('1. ПРОФИЛ', `Име: ${a.name}`, `Имейл: ${a.email}`, `Вход чрез: ${a.provider}`, `Роля: ${a.role}`, `Имейлът е потвърден: ${a.emailVerified ? 'да' : 'не'}`,
    `Публично име: ${a.publicName ? 'да' : 'не (показвате се като „Анонимен съсед“)'}`, `Известия по имейл: ${a.notifications ? 'да' : 'не'}`,
    `Точки: ${a.points} (${a.level})`, `Профил от: ${a.created}`, `Последен вход: ${a.lastLogin || '—'}`, '');
  L.push(`2. СИГНАЛИ (${r.signals.length})`);
  for (const s of r.signals) L.push(`№ ${s.id} · ${s.created} · ${s.category} · ${s.settlement}${s.address ? `, ${s.address}` : ''} · ${s.status}${s.public ? ' · публикуван' : ''}${s.nameShown ? ' · с вашето име' : ''}`, `   ${s.title}`, `   ${s.description}`, `   Място: ${s.lat}, ${s.lng} · снимки: ${s.photos}`);
  L.push('', `3. КОМЕНТАРИ (${r.comments.length})`);
  for (const c of r.comments) L.push(`Сигнал № ${c.signal} · ${c.created} · като „${c.shownAs}“: ${c.text}`);
  L.push('', `4. ДРУГА АКТИВНОСТ`, `„И аз го виждам“: ${r.confirmations}`, `Следвани сигнали: ${r.follows}`, `Записи за точки: ${r.points.length}`, `Обратна връзка за сайта: ${r.feedback.length}`, '');
  L.push('5. КАК ОБРАБОТВАМЕ ДАННИТЕ');
  for (const x of r.processing) L.push(`• ${x.data}`, `  Цел: ${x.purpose}`, `  Основание: ${x.basis}`, `  Срок: ${x.retention}`);
  L.push('', `Получатели: ${r.recipients}`, '', 'Имате право на поправка, изтриване, ограничаване, възражение и преносимост, както и на жалба до Комисията за защита на личните данни (www.cpdp.bg).');
  return L.join('\n');
}

export const gdprRoutes = [
  route('gdprCreate', 'gdpr', ['POST'], false, async (request, user, context) => {
    const b = await body(request);
    if (b.website) return json(201, { ok: true });
    rateLimit(`gdpr:${user ? `u${user.itemId}` : clientIp(request)}`, 3, 3600_000);
    const type = clean(b.type, 20);
    if (!GDPR_TYPES[type]) throw new ValidationError('Изберете вид на заявката.');
    const name = user ? user.name || clean(b.name, 120) : clean(b.name, 120);
    const email = (user?.email || clean(b.email, 200)).toLowerCase();
    const details = clean(b.details, 3000);
    if (name.length < 3) throw new ValidationError('Напишете име и фамилия.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Напишете валиден имейл – на него ще получите отговора.');
    if (['rectify', 'object', 'restrict'].includes(type) && details.length < 10) throw new ValidationError('Опишете накратко какво искате да променим.');
    if (b.confirm !== true) throw new ValidationError('Потвърдете, че заявката е за ваши лични данни.');
    const verified = Boolean(user?.email);
    const now = new Date().toISOString();
    const item = await createActivity({
      Title: `gdpr:${crypto.randomUUID()}`, Kind: 'gdpr', Label: type, Hidden: false,
      ...(user ? { UserId: Number(user.itemId) } : {}),
      UserName: `${name} · ${email}`.slice(0, 250),
      Body: JSON.stringify({ name, email, details, verified, status: 'new', response: '', log: [{ at: now, s: 'new', by: 'гражданин' }] }),
    });
    try {
      await sendMail(email, {
        subject: `Заявка по GDPR № ${item.id} е получена`,
        ...renderEmail({
          preheader: `Ще отговорим до ${DAYS} дни.`, heading: 'Получихме заявката ви', cta: false,
          blocks: [
            p(`Здравейте, ${name}!\nПолучихме заявката ви „${GDPR_TYPES[type]}“ с № ${item.id}.`),
            p(`Ще я разгледаме и ще ви отговорим на този имейл до ${DAYS} дни.`),
            small(verified ? 'Заявката е подадена от вашия профил.' : 'Ако не сте подавали тази заявка, просто игнорирайте писмото. За да защитим данните ви, справка изпращаме само на имейла на профила.'),
          ],
        }),
      });
    } catch (err) { context.warn('GDPR confirmation not sent', err); }
    return json(201, { ok: true, id: Number(item.id), due: due(now) });
  }),

  route('adminGdpr', 'admin/gdpr', ['GET'], true, async () => {
    const items = await listActivity("fields/Kind eq 'gdpr'", 2000);
    return json(200, { types: GDPR_TYPES, statuses: GDPR_STATUS, requests: items.map(toRequest).sort((a, b) => b.id - a.id) });
  }),

  route('adminGdprReport', 'admin/gdpr/{id:int}/report', ['GET'], true, async (request) => {
    const a = await getActivity(request.params.id).catch(() => null);
    if (!a || a.fields.Kind !== 'gdpr') throw new HttpError(404, 'Заявката не е намерена.');
    const r = toRequest(a);
    const report = await buildReport(r.email, r.userId);
    return json(200, { report, text: reportText(report) });
  }),

  route('adminGdprUpdate', 'admin/gdpr/{id:int}', ['PATCH'], true, async (request, user, context) => {
    const a = await getActivity(request.params.id).catch(() => null);
    if (!a || a.fields.Kind !== 'gdpr') throw new HttpError(404, 'Заявката не е намерена.');
    const b = await body(request);
    const d = parse(a);
    const status = b.status !== undefined ? clean(b.status, 20) : d.status || 'new';
    if (!GDPR_STATUS[status]) throw new ValidationError('Невалиден статус.');
    const response = b.response !== undefined ? clean(b.response, 5000) : d.response || '';
    const note = clean(b.note, 500);
    const log = [...(d.log || []), { at: new Date().toISOString(), s: status, by: user.name || user.email, ...(note ? { note } : {}) }];
    let sent = false;
    if (b.send === true) {
      if (response.length < 10) throw new ValidationError('Напишете отговор, преди да го изпратите.');
      const attachments = [];
      let attached = false;
      if (b.attachReport === true) {
        const report = await buildReport(d.email, a.fields.UserId);
        // The data goes only to the email of the account it belongs to.
        if (report.account && report.account.email.toLowerCase() === String(d.email).toLowerCase()) {
          attachments.push({ name: `lichni-danni-${report.account.id}.txt`, contentType: 'text/plain; charset=utf-8', content: reportText(report) });
          attachments.push({ name: `lichni-danni-${report.account.id}.json`, contentType: 'application/json', content: JSON.stringify(report, null, 2) });
          attached = true;
        } else if (report.account) {
          throw new ValidationError('Имейлът на заявката не съвпада с имейла на профила – справката не може да се изпрати на него.');
        }
      }
      await sendMail(d.email, {
        subject: `Отговор на заявка по GDPR № ${a.id}`,
        attachments,
        ...renderEmail({
          preheader: GDPR_STATUS[status], heading: 'Отговор на вашата заявка', cta: false,
          blocks: [
            p(`Здравейте, ${d.name || ''}!\nОтносно заявка № ${a.id} „${GDPR_TYPES[a.fields.Label] || ''}“:`),
            reply(response),
            attached ? small('Прикачихме справка с данните, които обработваме за вас: четим текстов файл и машинночетим JSON файл.') : null,
            button('Политика за поверителност', `${SITE()}/poveritelnost.html`),
            small('Ако не сте доволни от отговора, имате право на жалба до Комисията за защита на личните данни (www.cpdp.bg).'),
          ],
        }),
      });
      log.push({ at: new Date().toISOString(), s: status, by: user.name || user.email, note: attached ? 'Изпратен отговор със справка' : 'Изпратен отговор' });
      sent = true;
    }
    await updateActivity(a.id, {
      Body: JSON.stringify({ ...d, status, response, log }),
      Hidden: status === 'done' || status === 'rejected',
    });
    context.log(`GDPR ${a.id} → ${status}${sent ? ' (sent)' : ''}`);
    return json(200, { ok: true, sent, request: toRequest({ ...a, fields: { ...a.fields, Body: JSON.stringify({ ...d, status, response, log }), Hidden: status === 'done' || status === 'rejected' } }) });
  }),
];
