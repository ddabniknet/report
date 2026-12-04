// Emails to citizens from MAIL_FROM (noreply.report@ddabnik.net). Failures are logged, never fatal.
import { mailEnabled } from './accounts.js';
import { getUser, sendMail } from './graph.js';

const SITE = () => (process.env.SITE_ORIGINS || 'https://report.ddabnik.net').split(',')[0].trim();
const FOOTER = '\n\n—\nД.Дъбник.НЕТ · Сигнали от граждани на Община Долни Дъбник\nТова е автоматично писмо, не отговаряйте на него. Известията се изключват от „Профил“ на сайта.';

/** Recipient for a signal, or null when the citizen has no email or turned notifications off. */
async function recipient(fields) {
  if (!mailEnabled() || !fields.ReporterEmail) return null;
  const id = String(fields.ReporterId || '').match(/^u(\d+)$/)?.[1];
  if (id) {
    const u = await getUser(id).catch(() => null);
    if (!u || u.fields.NotifyByEmail === false) return null;
  }
  return fields.ReporterEmail;
}

async function send(fields, subject, text, context) {
  try {
    const to = await recipient(fields);
    if (to) await sendMail(to, subject, text + FOOTER);
  } catch (err) {
    context?.warn?.('Notification email failed', err);
  }
}

export const signalReceived = (id, fields, context) => send(fields, `Сигнал № ${id} е приет`,
  `Здравейте${fields.ReporterName ? `, ${fields.ReporterName}` : ''}!\n\nПолучихме Вашия сигнал № ${id} „${fields.Title}“.\n` +
  'Редакцията ще го прегледа и ще го публикува на картата. Ще Ви пишем при всяка промяна в статуса.\n\n' +
  `Вашите сигнали: ${SITE()}/#/me`, context);

export function statusChanged(id, fields, { status, published, response }, context) {
  const lines = [`Здравейте${fields.ReporterName ? `, ${fields.ReporterName}` : ''}!`, ''];
  if (status) lines.push(`Сигнал № ${id} „${fields.Title}“ е с нов статус: ${status}.`);
  if (published) lines.push(`Сигнал № ${id} „${fields.Title}“ е публикуван на картата: ${SITE()}/#/s/${id}`);
  if (response) lines.push('', 'Отговор от редакцията:', response);
  return send(fields, `Сигнал № ${id}: ${status || 'публикуван'}`, lines.join('\n'), context);
}

/** Status change emails to citizens who follow a public signal (at most 20 per change). */
export async function followersStatus(id, fields, { status, response }, userIds, context) {
  if (!mailEnabled() || !status) return;
  for (const uid of userIds.slice(0, 20)) {
    try {
      const u = await getUser(uid).catch(() => null);
      if (!u || u.fields.NotifyByEmail === false || u.fields.Blocked === true || !u.fields.Email) continue;
      const lines = [`Здравейте${u.fields.FullName ? `, ${u.fields.FullName}` : ''}!`, '',
        `Сигнал № ${id} „${fields.Title}“, който следите, е с нов статус: ${status}.`];
      if (response) lines.push('', 'Отговор от редакцията:', response);
      lines.push('', `${SITE()}/#/s/${id}`);
      await sendMail(u.fields.Email, `Сигнал № ${id}: ${status}`, lines.join('\n') + FOOTER);
    } catch (err) {
      context?.warn?.('Follower email failed', err);
    }
  }
}
