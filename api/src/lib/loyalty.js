// Loyalty: points (XP) for useful actions, 10 levels and badges.
// Every award is an item in "Активност" with a unique key, so the same event never pays twice;
// the running total is kept in "Потребители" → Точки.
import { randomUUID } from 'node:crypto';
import { activityEnabled, createActivity, deleteActivity, findActivity, getUser, updateUser } from './graph.js';
import { catalog } from './validate.js';

export const LEVELS = [
  { level: 1, name: 'Наблюдател', min: 0 },
  { level: 2, name: 'Съсед', min: 50 },
  { level: 3, name: 'Помощник', min: 120 },
  { level: 4, name: 'Активист', min: 250 },
  { level: 5, name: 'Доброволец', min: 400 },
  { level: 6, name: 'Пазител', min: 600, perk: 'Сигналите ви се преглеждат с предимство.' },
  { level: 7, name: 'Застъпник', min: 900 },
  { level: 8, name: 'Посланик', min: 1300, perk: 'Покана за среща с редакцията.' },
  { level: 9, name: 'Шампион', min: 2000 },
  { level: 10, name: 'Легенда', min: 3000, perk: 'Благодарствено интервю в Д.Дъбник.НЕТ.' },
];
export const AMBASSADOR_LEVEL = 8;

export const POINTS = { create: 10, photo: 5, publish: 20, resolve: 50, confirm: 2, reject: -20 };

export function levelOf(points) {
  const p = Math.max(0, Number(points) || 0);
  const cur = [...LEVELS].reverse().find((l) => p >= l.min);
  const next = LEVELS.find((l) => l.min > p) || null;
  return { ...cur, points: p, next: next ? { level: next.level, name: next.name, min: next.min } : null };
}

export const BADGES = [
  { id: 'first', name: 'Първи сигнал', desc: 'Подадохте първия си сигнал.' },
  { id: 'photo', name: 'Фотограф', desc: '5 сигнала със снимки.' },
  { id: 'resolved10', name: '10 решени', desc: '10 ваши сигнала са решени.' },
  { id: 'night', name: 'Нощен патрул', desc: 'Сигнал между 22:00 и 05:00.' },
  { id: 'villages', name: 'Всички села', desc: `Сигнали от всички ${catalog.settlements.length} населени места.` },
  { id: 'confirm50', name: '50 потвърждения', desc: '„И аз го виждам“ на 50 чужди сигнала.' },
  { id: 'year', name: 'Година с нас', desc: 'Профил на повече от година.' },
  { id: 'ambassador', name: 'Посланик', desc: 'Достигнахте ниво 8 „Посланик“.' },
  { id: 'helper', name: 'Помощник', desc: 'Награда от редакцията.', manual: true },
  { id: 'hero', name: 'Герой на общината', desc: 'Награда от редакцията.', manual: true },
];
const BADGE_IDS = new Set(BADGES.map((b) => b.id));

/** Badges earned from the user's signals and activity, plus those given by the editors. */
export function badgesFor(userFields, signals, confirmationsGiven) {
  const hour = (iso) => Number(new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Sofia', hour: '2-digit', hour12: false }));
  const earned = new Set(String(userFields.Badges || '').split(',').map((s) => s.trim()).filter((b) => BADGE_IDS.has(b)));
  if (signals.length >= 1) earned.add('first');
  if (signals.filter((s) => Number(s.PhotoCount) > 0).length >= 5) earned.add('photo');
  if (signals.filter((s) => s.Status === 'Решен').length >= 10) earned.add('resolved10');
  if (signals.some((s) => { const h = hour(s.Created); return h >= 22 || h < 5; })) earned.add('night');
  if (new Set(signals.map((s) => s.Settlement)).size >= catalog.settlements.length) earned.add('villages');
  if (confirmationsGiven >= 50) earned.add('confirm50');
  if (Date.now() - Date.parse(userFields.Created) > 365 * 864e5) earned.add('year');
  if (levelOf(userFields.Points).level >= AMBASSADOR_LEVEL) earned.add('ambassador');
  return BADGES.map((b) => ({ ...b, earned: earned.has(b.id) }));
}

export const isBadge = (id) => BADGE_IDS.has(id);

/** "Филип Цветков" → "Филип Ц." – what others see when the citizen chose a public name. */
export function shortName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0]}.`;
}
export const ANONYMOUS = 'Анонимен съсед';
export const publicNameOf = (f) => (f?.PublicName === true && f.FullName ? shortName(f.FullName) : ANONYMOUS);

/** "u12" → 12 (the "Потребители" item id), or null. */
export const userItemId = (reporterId) => {
  const m = String(reporterId || '').match(/^u(\d+)$/);
  return m ? Number(m[1]) : null;
};

/**
 * Gives (or takes) points once per key. Returns the new total, or null if the key was already paid
 * or loyalty is not set up. `counter` also bumps ApprovedCount / RejectedCount.
 */
export async function award(userId, delta, reason, { key, signalId, counter } = {}) {
  if (!activityEnabled() || !userId) return null;
  const k = `points:${key || randomUUID()}`;
  if (key && await findActivity(k)) return null;
  const user = await getUser(userId).catch(() => null);
  if (!user) return null;
  await createActivity({ Title: k, Kind: 'points', UserId: Number(userId), SignalId: signalId ? Number(signalId) : null, Points: delta, Body: String(reason).slice(0, 500) });
  const total = Math.max(0, Number(user.fields.Points || 0) + delta);
  const fields = { Points: total };
  if (counter) fields[counter] = Number(user.fields[counter] || 0) + 1;
  await updateUser(userId, fields);
  return total;
}

/** Undoes an award made with this key (e.g. a withdrawn confirmation). */
export async function revoke(userId, key) {
  if (!activityEnabled() || !userId) return;
  const item = await findActivity(`points:${key}`);
  if (!item) return;
  await deleteActivity(item.id);
  const user = await getUser(userId).catch(() => null);
  if (user) await updateUser(userId, { Points: Math.max(0, Number(user.fields.Points || 0) - Number(item.fields.Points || 0)) });
}
