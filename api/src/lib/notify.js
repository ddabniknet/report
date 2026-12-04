// Emails to citizens from MAIL_FROM (noreply.report@ddabnik.net). Failures are logged, never fatal.
// The content and design are in emails.js and email-template.js.
import { mailEnabled } from './accounts.js';
import { followerEmail, receivedEmail, statusEmail } from './emails.js';
import { getUser, sendMail } from './graph.js';

/** Recipient for a signal, or null when the citizen has no email or turned notifications off. */
async function recipient(fields) {
  if (!mailEnabled() || !fields.ReporterEmail) return null;
  const id = String(fields.ReporterId || '').match(/^u(d+)$/)?.[1];
  if (id) {
    const u = await getUser(id).catch(() => null);
    if (!u || u.fields.NotifyByEmail === false) return null;
  }
  return fields.ReporterEmail;
}

async function send(fields, message, context) {
  try {
    const to = await recipient(fields);
    if (to) await sendMail(to, message);
  } catch (err) {
    context?.warn?.('Notification email failed', err);
  }
}

export const signalReceived = (id, fields, earned, context) => send(fields, receivedEmail(id, fields, earned), context);

/** change: { status, published, response, earned } */
export const statusChanged = (id, fields, change, context) => send(fields, statusEmail(id, fields, change, change.earned), context);

/** Status change emails to citizens who follow a public signal (at most 20 per change). */
export async function followersStatus(id, fields, change, userIds, context) {
  if (!mailEnabled() || !change.status) return;
  for (const uid of userIds.slice(0, 20)) {
    try {
      const u = await getUser(uid).catch(() => null);
      if (!u || u.fields.NotifyByEmail === false || u.fields.Blocked === true || !u.fields.Email) continue;
      await sendMail(u.fields.Email, followerEmail(id, fields, u.fields.FullName, change));
    } catch (err) {
      context?.warn?.('Follower email failed', err);
    }
  }
}
