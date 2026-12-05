// "Вашите лични данни": a data-protection (GDPR) request to the data controller.
import { sendGdpr } from './api.js';
import { currentUser } from './auth.js';
import { $, el, fill } from './ui.js';

const TYPES = [
  ['access', 'Какви данни имате за мен и как ги обработвате', 'Ще получите справка: данните, целите, основанията, сроковете и получателите.'],
  ['portability', 'Копие на данните ми във файл', 'Ще получите данните си в текстов и машинночетим (JSON) файл.'],
  ['rectify', 'Поправка на неточни данни', 'Напишете в „Подробности“ кое е неточно и как да бъде.'],
  ['erase', 'Изтриване на данните ми', 'Изтриваме профила и активността ви. Сигналите остават без име и имейл.'],
  ['restrict', 'Ограничаване на обработването', 'Напишете в „Подробности“ какво да спрем да обработваме и защо.'],
  ['object', 'Възражение срещу обработването', 'Напишете в „Подробности“ срещу какво възразявате.'],
  ['withdraw', 'Оттегляне на съгласие', 'Напр. за публичното име, известията или участието в класацията.'],
];
const NEED_DETAILS = new Set(['rectify', 'restrict', 'object']);

const form = $('#form-gdpr');

function syncType() {
  const t = TYPES.find((x) => x[0] === form.elements.type.value);
  $('#g-type-hint').textContent = t?.[2] || '';
  $('#g-details-opt').textContent = NEED_DETAILS.has(t?.[0]) ? '(задължително)' : '(по желание)';
}

export function initGdpr() {
  fill(form.elements.type, TYPES.map(([v, label]) => el('option', { value: v }, label)));
  form.elements.type.addEventListener('change', syncType);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const err = $('#g-error');
    err.textContent = '';
    const user = currentUser();
    if (!user && f.name.value.trim().length < 3) { err.textContent = 'Напишете име и фамилия.'; return f.name.focus(); }
    if (!user && !f.email.checkValidity()) { err.textContent = 'Напишете валиден имейл.'; return f.email.focus(); }
    if (!user && !f.email.value.trim()) { err.textContent = 'Напишете имейл – на него ще получите отговора.'; return f.email.focus(); }
    if (NEED_DETAILS.has(f.type.value) && f.details.value.trim().length < 10) { err.textContent = 'Опишете накратко какво искате.'; return f.details.focus(); }
    if (!f.confirm.checked) { err.textContent = 'Потвърдете, че заявката е за ваши лични данни.'; return; }
    const btn = $('#g-submit');
    btn.disabled = true;
    btn.textContent = 'Изпращане…';
    try {
      const res = await sendGdpr({
        type: f.type.value, name: f.name.value.trim(), email: f.email.value.trim(), details: f.details.value.trim(),
        confirm: true, website: f.website.value,
      });
      form.hidden = true;
      $('#g-done').hidden = false;
      const due = res.due ? new Date(res.due).toLocaleDateString('bg-BG', { day: 'numeric', month: 'long' }) : '';
      $('#g-done-text').textContent = `Номер на заявката: ${res.id}. Изпратихме потвърждение на имейла ви. Ще отговорим до ${due || '30 дни'}.`;
      window.scrollTo(0, 0);
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Изпрати заявката';
    }
  });
}

export function showGdpr() {
  const user = currentUser();
  if (form.hidden) { form.reset(); form.hidden = false; $('#g-done').hidden = true; }
  $('#g-name-wrap').hidden = Boolean(user);
  $('#g-email-wrap').hidden = Boolean(user);
  const acc = $('#g-account');
  acc.hidden = !user;
  acc.textContent = user ? `Заявката се подава от профила ви – ${user.name || ''}${user.email ? `, ${user.email}` : ''}. Отговорът идва на този имейл.` : '';
  syncType();
}
