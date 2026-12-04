// The content of every email the system sends. Each builder returns { subject, html, text }.
import { button, code, p, points, renderEmail, reply, signal, small, status } from './email-template.js';

const SITE = () => (process.env.SITE_ORIGINS || 'https://report.ddabnik.net').split(',')[0].trim();
const hello = (name) => `Здравейте${name ? `, ${name}` : ''}!`;
const place = (f) => [f.Settlement, f.Address].filter(Boolean).join(', ');

/** Registration or password-reset code. */
export function codeEmail(value, purpose) {
  const reset = purpose === 'reset';
  const subject = `${value} е вашият код${reset ? ' за нова парола' : ''}`;
  return { subject, ...renderEmail({
    preheader: 'Кодът е валиден 15 минути.',
    heading: reset ? 'Нова парола' : 'Потвърдете имейла си',
    cta: false,
    blocks: [
      p(reset ? 'Получихме заявка за нова парола за профила ви в „Сигнали Д.Дъбник“. Въведете този код на сайта:'
        : 'Благодарим, че се регистрирахте в „Сигнали Д.Дъбник“! Въведете този код на сайта, за да потвърдите имейла си:'),
      code(value, 'валиден 15 минути'),
      small('Ако не сте поискали това, просто игнорирайте писмото – профилът ви остава непроменен.'),
    ],
  }) };
}

/** Sent to the reporter right after a signal is submitted. */
export function receivedEmail(id, f, earned) {
  return { subject: `Получихме сигнал № ${id}`, ...renderEmail({
    preheader: 'Редакцията ще го прегледа и ще ви пише при всяка промяна.',
    heading: 'Сигналът ви е приет',
    notifications: true,
    blocks: [
      p(`${hello(f.ReporterName)}\nБлагодарим, че помагате общината да е по-добро място.`),
      signal(id, f.Title, place(f)),
      status('Нов'),
      p('Редакцията ще провери сигнала и ще го публикува на картата. Ще ви пишем при всяка промяна в статуса.'),
      earned ? points(earned, 'за подадения сигнал') : null,
      button('Моите сигнали', `${SITE()}/#/me`),
    ],
  }) };
}

/** Status change, publication and/or reply, sent to the reporter. */
export function statusEmail(id, f, { status: st, published, response }, earned) {
  const heading = st === 'Решен' ? 'Сигналът ви е решен!'
    : published && !st ? 'Сигналът ви е на картата'
    : st === 'Отхвърлен' ? 'Сигналът ви не е приет'
    : 'Нов статус на сигнала ви';
  const lead = st === 'Решен' ? 'Проблемът, който подадохте, е отстранен. Благодарим ви!'
    : st === 'Отхвърлен' ? 'Редакцията прегледа сигнала и не може да го публикува. Причината е по-долу.'
    : published ? 'Сигналът е проверен и вече се вижда на публичната карта.'
    : 'Има промяна по сигнала, който подадохте.';
  return { subject: `Сигнал № ${id}: ${st || 'публикуван на картата'}`, ...renderEmail({
    preheader: response ? response.slice(0, 120) : lead,
    heading,
    notifications: true,
    blocks: [
      p(`${hello(f.ReporterName)}\n${lead}`),
      signal(id, f.Title, place(f)),
      st ? status(st) : null,
      response ? reply(response) : null,
      earned ? points(earned, st === 'Решен' ? 'за решен сигнал' : 'за публикуван сигнал') : null,
      f.IsPublic === true || published ? button('Виж сигнала', `${SITE()}/#/s/${id}`) : button('Моите сигнали', `${SITE()}/#/me`),
    ],
  }) };
}

/** Status change of a public signal, sent to the citizens who follow it. */
export function followerEmail(id, f, name, { status: st, response }) {
  return { subject: `Сигнал № ${id}: ${st}`, ...renderEmail({
    preheader: `Сигнал, който следите, е с нов статус: ${st}.`,
    heading: st === 'Решен' ? 'Решено!' : 'Новина по сигнал, който следите',
    notifications: true,
    blocks: [
      p(`${hello(name)}\nСигнал, който следите, е с нов статус.`),
      signal(id, f.Title, place(f)),
      status(st),
      response ? reply(response) : null,
      button('Виж сигнала', `${SITE()}/#/s/${id}`),
      small('Получавате това писмо, защото натиснахте „Следвай“ на сигнала. Спрете следването от страницата на сигнала.'),
    ],
  }) };
}
