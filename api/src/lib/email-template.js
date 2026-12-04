// HTML emails in the site's look, built for mail clients: tables and inline styles only,
// no web fonts or SVG, 600px wide, readable without images. Every email also has a plain-text part.

const SITE = () => (process.env.SITE_ORIGINS || 'https://report.ddabnik.net').split(',')[0].trim();

const C = { ink: '#13221B', green: '#17744A', ground: '#F5F7F4', line: '#E2E8E4', muted: '#5E6B64', gold: '#B8862B' };
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

export const STATUS_STYLE = {
  'Нов': ['#E3EAF9', '#1F4BB8'],
  'Проверен': ['#E1F0F7', '#155E80'],
  'Изпратен към институция': ['#F3E6F7', '#6E2A85'],
  'В процес': ['#FCEBD3', '#8A4B00'],
  'Решен': ['#E3F1E9', '#17643F'],
  'Отхвърлен': ['#FDE2DD', '#9C2A16'],
};

const SOCIAL = [
  ['Facebook', '#0866FF', 'https://www.facebook.com/ddabnikNET'],
  ['Viber', '#665CAC', 'https://invite.viber.com/?g2=AQB2r6vdFlONUlLbU5VflRVEBX0HNzLTSdsA%2Bg53l8SkbKM8Dxf6%2FyULId2OVQoR'],
  ['WhatsApp', '#0B7A55', 'https://whatsapp.com/channel/0029VavQ4i3Bqbr3Dsfw0w3o'],
];
const CONTROLLER = 'Медийна група Плевен ЕООД, ЕИК 208458185, гр. Долни Дъбник, ул. „Генерал Скобелев“ № 29';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const para = (s) => esc(s).replace(/\n/g, '<br>');

/* ---------- Blocks: each returns [html, text] ---------- */

export const p = (text) => [`<p style="margin:0 0 16px;${FONT}font-size:16px;line-height:1.55;color:${C.ink};">${para(text)}</p>`, text];

export const status = (name) => {
  const [bg, fg] = STATUS_STYLE[name] || ['#EEF2EF', '#3E4E46'];
  return [`<p style="margin:0 0 16px;"><span style="display:inline-block;padding:6px 14px;border-radius:999px;background:${bg};color:${fg};${FONT}font-size:14px;font-weight:700;">${esc(name)}</span></p>`, `Статус: ${name}`];
};

/** The signal as a card: number, title, place. */
export const signal = (id, title, place) => [
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid ${C.line};border-radius:14px;background:${C.ground};"><tr><td style="padding:14px 16px;${FONT}">
    <div style="font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${C.muted};">Сигнал № ${esc(id)}</div>
    <div style="font-size:17px;font-weight:700;line-height:1.35;color:${C.ink};margin-top:4px;">${esc(title)}</div>
    ${place ? `<div style="font-size:14px;color:${C.muted};margin-top:4px;">${esc(place)}</div>` : ''}
  </td></tr></table>`,
  `Сигнал № ${id}: ${title}${place ? ` (${place})` : ''}`];

/** The editors' reply, as a quote with a green bar. */
export const reply = (text) => [
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;"><tr>
    <td width="4" style="background:${C.green};border-radius:2px;"></td>
    <td style="padding:2px 0 2px 14px;${FONT}">
      <div style="font-size:13px;font-weight:700;color:${C.green};margin-bottom:4px;">Отговор от редакцията</div>
      <div style="font-size:16px;line-height:1.55;color:${C.ink};">${para(text)}</div>
    </td></tr></table>`,
  `Отговор от редакцията:\n${text}`];

/** A one-time code in large spaced digits. */
export const code = (value, note) => [
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;"><tr><td align="center" style="padding:18px;border-radius:14px;background:${C.ground};border:1px dashed #B9C6BE;">
    <div style="${FONT}font-size:34px;font-weight:800;letter-spacing:10px;color:${C.ink};font-family:Consolas,'Courier New',monospace;">${esc(value)}</div>
    ${note ? `<div style="${FONT}font-size:13px;color:${C.muted};margin-top:6px;">${esc(note)}</div>` : ''}
  </td></tr></table>`,
  `Код: ${value}${note ? ` (${note})` : ''}`];

/** A large green button (bulletproof: a padded link inside a table cell). */
export const button = (label, href) => [
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;"><tr><td style="border-radius:12px;background:${C.green};">
    <a href="${esc(href)}" style="display:inline-block;padding:14px 26px;${FONT}font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;">${esc(label)}</a>
  </td></tr></table>`,
  `${label}: ${href}`];

/** Points earned, in gold. */
export const points = (n, why) => [
  `<p style="margin:0 0 18px;${FONT}font-size:15px;color:${C.ink};"><span style="display:inline-block;padding:4px 10px;border-radius:8px;background:#FBF1DC;color:#7A5410;font-weight:800;">+${esc(n)} XP</span>&nbsp; ${esc(why)}</p>`,
  `+${n} XP – ${why}`];

export const small = (text) => [`<p style="margin:0 0 12px;${FONT}font-size:13px;line-height:1.5;color:${C.muted};">${para(text)}</p>`, text];

/* ---------- The whole email ---------- */

/**
 * @param {object} o
 * @param {string} o.preheader  the grey line mail apps show next to the subject
 * @param {string} o.heading
 * @param {Array<[string,string]>} o.blocks
 * @param {boolean} [o.notifications]  add "turn notifications off" to the footer
 * @param {boolean} [o.cta]  the "report another problem" line (off for code emails)
 * @returns {{ html: string, text: string }}
 */
export function renderEmail({ preheader = '', heading, blocks, notifications = false, cta = true }) {
  const site = SITE();
  const body = blocks.filter(Boolean);
  const social = SOCIAL.map(([name, color, href]) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:0 4px 6px;padding:7px 14px;border-radius:999px;background:${color};color:#ffffff;${FONT}font-size:13px;font-weight:700;text-decoration:none;">${name}</a>`).join('');

  const html = `<!DOCTYPE html>
<html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:${C.ground};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.ground};"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="background:${C.ink};border-radius:20px 20px 0 0;padding:18px 24px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="padding-right:12px;"><img src="${site}/img/logo-192.png" width="44" height="44" alt="Д.Дъбник.НЕТ" style="display:block;border-radius:10px;border:0;"></td>
        <td style="${FONT}"><div style="font-size:18px;font-weight:800;color:#ffffff;">Сигнали <span style="color:#7FD1A4;">Д.Дъбник</span></div>
          <div style="font-size:13px;color:#A9BDB2;">Община Долни Дъбник · Д.Дъбник.НЕТ</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;padding:28px 24px 12px;border-left:1px solid ${C.line};border-right:1px solid ${C.line};">
      <h1 style="margin:0 0 16px;${FONT}font-size:24px;line-height:1.3;color:${C.ink};">${esc(heading)}</h1>
      ${body.map((b) => b[0]).join('\n')}
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:0 0 20px 20px;border:1px solid ${C.line};border-top:0;padding:0 24px ${cta ? 22 : 10}px;">
      ${cta ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid ${C.line};padding-top:16px;${FONT}font-size:13px;color:${C.muted};">
        Видяхте друг проблем? <a href="${site}/#/new" style="color:${C.green};font-weight:700;">Подайте сигнал</a>
      </td></tr></table>` : ''}
    </td></tr>
    <tr><td align="center" style="padding:20px 12px 8px;">${social}</td></tr>
    <tr><td align="center" style="padding:0 16px 24px;${FONT}font-size:12px;line-height:1.55;color:${C.muted};">
      Автоматично писмо от <a href="${site}" style="color:${C.muted};">report.ddabnik.net</a> – моля, не отговаряйте.${notifications ? `<br>Известията се изключват от <a href="${site}/#/me" style="color:${C.muted};">„Профил“</a>.` : ''}<br>
      Администратор на лични данни: ${esc(CONTROLLER)} · <a href="${site}/poveritelnost.html" style="color:${C.muted};">Поверителност</a>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const text = [heading, '', ...body.map((b) => b[1]).flatMap((t) => [t, '']),
    '—', `Д.Дъбник.НЕТ · ${site}`, 'Автоматично писмо, моля, не отговаряйте.',
    notifications ? `Известията се изключват от „Профил“: ${site}/#/me` : null,
    `Администратор на лични данни: ${CONTROLLER}`].filter((x) => x !== null).join('\n');

  return { html, text };
}
