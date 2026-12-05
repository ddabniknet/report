// Feedback about the site itself: bug reports, suggestions and a 1–5 rating. Anyone may send it
// (signed in or not); operators read it in the panel. Stored in the list "Активност" (Kind "feedback").
import { requireUser } from './lib/auth.js';
import { HttpError, ValidationError } from './lib/errors.js';
import { activityEnabled, createActivity, deleteActivity, getActivity, listActivity, updateActivity } from './lib/graph.js';
import { clientIp, rateLimit } from './lib/security.js';

const json = (status, body) => ({ status, jsonBody: body, headers: { 'cache-control': 'no-store' } });
const TYPES = ['bug', 'idea', 'rating'];
const STAFF = ['operator', 'admin'];
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}
const route = (name, path, methods, staff, action) => ({
  name, route: path, methods,
  handler: async (request, context) => {
    try {
      if (!activityEnabled()) throw new HttpError(503, 'Тази функция още не е включена.');
      let user = null;
      if (staff) {
        user = await requireUser(request);
        if (!STAFF.includes(user.role)) throw new HttpError(403, 'Нямате права за тази операция.');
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

export const feedbackRoutes = [
  route('feedbackCreate', 'feedback', ['POST'], false, async (request, user) => {
    const b = await body(request);
    if (b.website) return json(201, { ok: true }); // honeypot: bots fill the hidden field
    rateLimit(`feedback:${user ? `u${user.itemId}` : clientIp(request)}`, 5, 3600_000);
    const type = TYPES.includes(b.type) ? b.type : null;
    if (!type) throw new ValidationError('Изберете вид: грешка, предложение или оценка.');
    const rating = b.rating == null || b.rating === '' ? null : Math.trunc(Number(b.rating));
    if (rating !== null && !(rating >= 1 && rating <= 5)) throw new ValidationError('Оценката е от 1 до 5 звезди.');
    if (type === 'rating' && rating === null) throw new ValidationError('Изберете оценка от 1 до 5 звезди.');
    const text = clean(b.text, 3000);
    if (type !== 'rating' && text.length < 5) throw new ValidationError('Опишете накратко (поне 5 знака).');
    const email = clean(b.email, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Невалиден имейл.');
    const contact = user ? [user.name, user.email].filter(Boolean).join(' · ') : email;
    const meta = [clean(b.page, 200) && `Страница: ${clean(b.page, 200)}`, clean(request.headers.get('user-agent'), 250) && `Браузър: ${clean(request.headers.get('user-agent'), 250)}`];
    await createActivity({
      Title: `feedback:${crypto.randomUUID()}`, Kind: 'feedback', Label: type,
      ...(rating !== null ? { Points: rating } : {}),
      ...(user ? { UserId: Number(user.itemId) } : {}),
      UserName: contact.slice(0, 250),
      Body: [text, type === 'bug' ? meta.filter(Boolean).join('\n') : ''].filter(Boolean).join('\n\n'),
      Hidden: false,
    });
    return json(201, { ok: true });
  }),

  route('adminFeedback', 'admin/feedback', ['GET'], true, async () => {
    const items = await listActivity("fields/Kind eq 'feedback'", 2000);
    return json(200, items.map((a) => ({
      id: Number(a.id), type: a.fields.Label, rating: a.fields.Points ?? null, text: a.fields.Body || '',
      contact: a.fields.UserName || '', userId: a.fields.UserId ?? null, done: a.fields.Hidden === true, at: a.fields.Created,
    })).sort((x, y) => Date.parse(y.at) - Date.parse(x.at)));
  }),

  route('adminFeedbackItem', 'admin/feedback/{id:int}', ['PATCH', 'DELETE'], true, async (request) => {
    const { id } = request.params;
    const a = await getActivity(id).catch(() => null);
    if (!a || a.fields.Kind !== 'feedback') throw new HttpError(404, 'Записът не е намерен.');
    if (request.method === 'DELETE') {
      await deleteActivity(id);
      return json(200, { ok: true });
    }
    const b = await body(request);
    await updateActivity(id, { Hidden: b.done === true });
    return json(200, { ok: true, done: b.done === true });
  }),
];
