// Citizen accounts stored in the SharePoint list "Потребители".
// Each sign-in method is its own account, keyed by Title: "email:<address>", "google:<sub>",
// "facebook:<id>", "microsoft:<tid>:<oid>". Accounts are never merged by email, so nobody can take
// over someone else's account by registering their address with another method.
import { activityEnabled, createUser, deleteUser, findUserByKey, getUser, listActivity, listItems, sendMail, deleteActivities, updateActivity, updateFields, updateUser } from './graph.js';
import { AuthError, HttpError, ValidationError } from './errors.js';
import { CODE_TTL_MS, codeHash, codeMatches, hashPassword, issueSession, newCode, readSession, verifyPassword } from './security.js';

const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

export const mailEnabled = () => Boolean(process.env.MAIL_FROM);

/** "Роля" in SharePoint -> role in code. Operators manage signals; administrators also manage accounts. */
export const ROLE_OF = { 'Оператор': 'operator', 'Администратор': 'admin' };
export const ROLE_NAME = { citizen: 'Гражданин', operator: 'Оператор', admin: 'Администратор' };
export const roleOf = (f) => ROLE_OF[f?.Role] || 'citizen';
const odata = (v) => `'${String(v).replace(/'/g, "''")}'`;

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
export function normalizeEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (e.length > 200 || !EMAIL_RE.test(e)) throw new ValidationError('Въведете валиден имейл адрес.');
  return e;
}
function checkPassword(password) {
  const p = String(password || '');
  if (p.length < 8) throw new ValidationError('Паролата трябва да е поне 8 знака.');
  if (p.length > 200) throw new ValidationError('Паролата е твърде дълга.');
  if (!/[a-zа-я]/i.test(p) || !/\d/.test(p)) throw new ValidationError('Паролата трябва да съдържа поне една буква и една цифра.');
  return p;
}
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const now = () => new Date().toISOString();

/** Public profile + session token. */
async function signedIn(item) {
  await updateUser(item.id, { LastLogin: now(), FailedLogins: 0, LockedUntil: '' });
  const f = item.fields;
  return { token: await issueSession(item), user: { name: f.FullName || '', email: f.Email || '', provider: f.Provider, role: roleOf(f) } };
}

function assertActive(item) {
  if (item.fields.Blocked === true) throw new HttpError(403, 'Профилът е блокиран. Свържете се с редакцията на Д.Дъбник.НЕТ.');
}

async function sendCode(item, purpose) {
  const code = newCode();
  await updateUser(item.id, {
    CodeHash: codeHash(item.fields.Title, code),
    CodeExpires: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    CodeAttempts: 0,
  });
  const intro = purpose === 'reset'
    ? 'Получихме заявка за нова парола за профила Ви в системата за сигнали на Д.Дъбник.НЕТ.'
    : 'Благодарим за регистрацията в системата за сигнали на Д.Дъбник.НЕТ.';
  await sendMail(item.fields.Email, `Код за потвърждение: ${code}`,
    `${intro}\n\nВашият код е: ${code}\n\nКодът е валиден 15 минути. Ако не сте поискали това, игнорирайте писмото.\n\nД.Дъбник.НЕТ\nhttps://report.ddabnik.net`);
}

/** Checks a one-time code; on success clears it. */
async function useCode(item, code) {
  const f = item.fields;
  const fresh = f.CodeHash && Date.parse(f.CodeExpires) > Date.now() && Number(f.CodeAttempts || 0) < MAX_CODE_ATTEMPTS;
  if (!fresh) throw new ValidationError('Кодът е изтекъл. Поискайте нов.');
  if (!codeMatches(f.Title, code, f.CodeHash)) {
    await updateUser(item.id, { CodeAttempts: Number(f.CodeAttempts || 0) + 1 });
    throw new ValidationError('Грешен код.');
  }
  await updateUser(item.id, { CodeHash: '', CodeExpires: '', CodeAttempts: 0 });
}

/* ---------- Email + password ---------- */

export async function register({ email, password, name, consent }) {
  const mail = normalizeEmail(email);
  const pwd = checkPassword(password);
  const displayName = cleanName(name);
  if (displayName.length < 2) throw new ValidationError('Въведете име (поне 2 знака).');
  if (consent !== true) throw new ValidationError('Необходимо е съгласие с правилата и политиката за поверителност.');

  const key = `email:${mail}`;
  let item = await findUserByKey(key);
  if (item && (item.fields.EmailVerified === true || !mailEnabled())) {
    throw new HttpError(409, 'Вече има профил с този имейл. Влезте или използвайте „Забравена парола“.');
  }
  const fields = { FullName: displayName, PasswordHash: await hashPassword(pwd), TokenVersion: 0 };
  if (item) {
    // Unconfirmed registration: whoever proves the mailbox owns it.
    await updateUser(item.id, fields);
    item = await getUser(item.id);
  } else {
    item = await createUser({ Title: key, Email: mail, Provider: 'email', EmailVerified: false, Blocked: false, FailedLogins: 0, Role: ROLE_NAME.citizen, NotifyByEmail: true, Points: 0, PublicName: false, ...fields });
  }
  if (mailEnabled()) {
    await sendCode(item, 'verify');
    return { verify: true, email: mail };
  }
  return signedIn(item);
}

export async function login({ email, password }) {
  const mail = normalizeEmail(email);
  const item = await findUserByKey(`email:${mail}`);
  const f = item?.fields;
  if (f && Date.parse(f.LockedUntil) > Date.now()) {
    throw new HttpError(429, 'Профилът е временно заключен след няколко грешни опита. Опитайте след 15 минути.');
  }
  const ok = await verifyPassword(String(password || ''), f?.PasswordHash);
  if (!item || !ok) {
    if (item) {
      const failed = Number(f.FailedLogins || 0) + 1;
      await updateUser(item.id, failed >= MAX_FAILED
        ? { FailedLogins: 0, LockedUntil: new Date(Date.now() + LOCK_MS).toISOString() }
        : { FailedLogins: failed });
    }
    throw new AuthError('Грешен имейл или парола.');
  }
  assertActive(item);
  if (mailEnabled() && f.EmailVerified !== true) {
    await sendCode(item, 'verify');
    return { verify: true, email: mail };
  }
  return signedIn(item);
}

export async function verifyEmail({ email, code }) {
  const item = await findUserByKey(`email:${normalizeEmail(email)}`);
  if (!item) throw new ValidationError('Грешен код.');
  await useCode(item, code);
  await updateUser(item.id, { EmailVerified: true });
  assertActive(item);
  return signedIn(item);
}

export async function forgotPassword({ email }) {
  if (!mailEnabled()) throw new HttpError(503, 'Възстановяването на парола още не е включено. Пишете на редакцията.');
  const item = await findUserByKey(`email:${normalizeEmail(email)}`);
  if (item && item.fields.Blocked !== true) await sendCode(item, 'reset');
  return { sent: true }; // same answer whether or not the account exists
}

export async function resetPassword({ email, code, password }) {
  const pwd = checkPassword(password);
  const item = await findUserByKey(`email:${normalizeEmail(email)}`);
  if (!item) throw new ValidationError('Грешен код.');
  await useCode(item, code);
  assertActive(item);
  await updateUser(item.id, {
    PasswordHash: await hashPassword(pwd),
    EmailVerified: true,
    TokenVersion: Number(item.fields.TokenVersion || 0) + 1, // signs out all other devices
  });
  return signedIn(await getUser(item.id));
}

/* ---------- Google / Facebook / Microsoft ---------- */

export async function externalSignIn({ provider, subject, email, name, emailVerified }) {
  const key = `${provider}:${subject}`;
  let item = await findUserByKey(key);
  if (!item) {
    item = await createUser({
      Title: key, Provider: provider, Email: String(email || '').toLowerCase().slice(0, 200),
      FullName: cleanName(name) || 'Гражданин', EmailVerified: Boolean(emailVerified),
      Blocked: false, FailedLogins: 0, TokenVersion: 0, Role: ROLE_NAME.citizen, NotifyByEmail: true, Points: 0, PublicName: false,
    });
  } else if (cleanName(name) && cleanName(name) !== item.fields.FullName) {
    await updateUser(item.id, { FullName: cleanName(name) });
    item = await getUser(item.id);
  }
  assertActive(item);
  return signedIn(item);
}

/* ---------- Session check ---------- */

const sessionCache = new Map();
const SESSION_CACHE_MS = 60_000;

/** The signed-in citizen for a session token: checks the signature, that the account still exists,
 * is not blocked and that the session was not revoked. */
export async function userFromSession(token) {
  let payload;
  try { payload = await readSession(token); } catch { throw new AuthError('Сесията е изтекла. Моля, влезте отново.'); }

  let entry = sessionCache.get(payload.sub);
  if (!entry || Date.now() - entry.at > SESSION_CACHE_MS) {
    const item = await getUser(payload.sub).catch(() => null);
    entry = { at: Date.now(), item };
    sessionCache.set(payload.sub, entry);
    if (sessionCache.size > 10_000) sessionCache.clear();
  }
  const f = entry.item?.fields;
  if (!f || Number(f.TokenVersion || 0) !== Number(payload.v || 0)) throw new AuthError('Сесията е изтекла. Моля, влезте отново.');
  if (f.Blocked === true) throw new HttpError(403, 'Профилът е блокиран. Свържете се с редакцията на Д.Дъбник.НЕТ.');
  return {
    id: `u${entry.item.id}`, itemId: entry.item.id, provider: f.Provider, name: f.FullName || '', email: f.Email || '',
    role: roleOf(f), notify: f.NotifyByEmail !== false, emailVerified: f.EmailVerified === true,
  };
}

export const forgetSession = (itemId) => sessionCache.delete(String(itemId));

/* ---------- Own profile ---------- */

export async function updateProfile(user, { name, notifyByEmail, publicName }) {
  const fields = {};
  if (name !== undefined) {
    const n = cleanName(name);
    if (n.length < 2) throw new ValidationError('Въведете име (поне 2 знака).');
    fields.FullName = n;
  }
  if (notifyByEmail !== undefined) fields.NotifyByEmail = notifyByEmail === true;
  if (publicName !== undefined) fields.PublicName = publicName === true;
  if (Object.keys(fields).length) await updateUser(user.itemId, fields);
  forgetSession(user.itemId);
  return signedIn(await getUser(user.itemId));
}

/** Deletes the account; the citizen's signals stay but lose the name and email. */
export async function deleteAccount(user) {
  const mine = await listItems(`fields/ReporterId eq ${odata(user.id)}`);
  for (const s of mine) await updateFields(s.id, { ReporterName: '', ReporterEmail: '', ShowReporter: false, ReporterId: 'изтрит' });
  if (activityEnabled()) {
    // Comments stay, anonymised; points history, confirmations and follows are deleted.
    const rows = await listActivity(`fields/UserId eq ${Number(user.itemId)}`, 400).catch(() => []);
    for (const c of rows.filter((r) => r.fields.Kind === 'comment').slice(0, 30)) await updateActivity(c.id, { UserName: 'Изтрит профил', UserId: null }).catch(() => {});
    await deleteActivities(rows.filter((r) => r.fields.Kind !== 'comment').map((r) => r.id)).catch(() => {});
  }
  await deleteUser(user.itemId);
  forgetSession(user.itemId);
  return { deleted: true };
}

/** A new session token with the profile's current name, role and settings (the old token may carry an outdated role). */
export async function refreshSession(itemId) {
  forgetSession(itemId);
  const item = await getUser(itemId);
  return { token: await issueSession(item), role: roleOf(item.fields) };
}
