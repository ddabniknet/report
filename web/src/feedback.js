// "Обратна връзка": a bug in the site, a suggestion or a 1–5 star rating. Works without a profile.
import { sendFeedback } from './api.js';
import { currentUser } from './auth.js';
import { $, $$, el, fill, icon } from './ui.js';

const TYPES = {
  bug: { label: 'Какво не работи?', hint: 'Опишете какво направихте и какво се случи. Ако можете – на коя страница и от какво устройство.', stars: false },
  idea: { label: 'Вашето предложение', hint: 'Какво да добавим или променим, за да ви е по-удобно?', stars: false },
  rating: { label: 'Какво да подобрим? (по желание)', hint: 'Една дума или цял абзац – всичко ни помага.', stars: true },
};
const STAR_TEXT = ['', 'Много слабо', 'Слабо', 'Добре', 'Много добре', 'Отлично!'];

const form = $('#form-feedback');
let type = 'bug';
let rating = 0;

function setType(next) {
  type = next;
  for (const b of $$('.fb-types [data-type]')) b.setAttribute('aria-checked', String(b.dataset.type === type));
  const t = TYPES[type];
  $('#fb-text-label').textContent = t.label;
  $('#fb-text-hint').textContent = t.hint;
  $('.fb-stars-wrap').hidden = !t.stars;
  $('#fb-error').textContent = '';
}

function setRating(n) {
  rating = n;
  for (const b of $$('#fb-stars button')) {
    const on = Number(b.dataset.n) <= n;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(Number(b.dataset.n) === n));
  }
  $('#fb-stars-text').textContent = STAR_TEXT[n] || 'Натиснете звезда';
}

export function initFeedback() {
  fill($('#fb-stars'), [1, 2, 3, 4, 5].map((n) => el('button', {
    type: 'button', role: 'radio', 'data-n': String(n), 'aria-checked': 'false', 'aria-label': `${n} от 5 – ${STAR_TEXT[n]}`,
    onclick: () => setRating(n),
  }, icon('star', { size: 34 }))));
  for (const b of $$('.fb-types [data-type]')) b.addEventListener('click', () => setType(b.dataset.type));
  $('#fb-again').addEventListener('click', () => showFeedback(true));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#fb-error');
    const text = form.elements.text.value.trim();
    err.textContent = '';
    if (type === 'rating' && !rating) { err.textContent = 'Изберете от 1 до 5 звезди.'; return; }
    if (type !== 'rating' && text.length < 5) { err.textContent = 'Опишете накратко (поне 5 знака).'; form.elements.text.focus(); return; }
    const btn = $('#fb-submit');
    btn.disabled = true;
    btn.textContent = 'Изпращане…';
    try {
      await sendFeedback({
        type, text, rating: type === 'rating' ? rating : null,
        email: currentUser() ? '' : form.elements.email.value.trim(),
        page: sessionStorage.getItem('fbFrom') || '', website: form.elements.website.value,
      });
      form.hidden = true;
      $('#fb-done').hidden = false;
      $('#fb-done-text').textContent = type === 'bug' ? 'Получихме описанието на грешката. Ще я проверим и поправим възможно най-бързо.'
        : type === 'idea' ? 'Получихме предложението ви. Редакцията го чете и ще го обсъди.'
          : `Благодарим за оценката${rating >= 4 ? ' – радваме се, че сайтът ви е полезен!' : '. Ще работим да стане по-добър.'}`;
      window.scrollTo(0, 0);
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Изпрати';
    }
  });
}

/** Shows the form (fresh after a sent message, or when `reset` is true). */
export function showFeedback(reset = false) {
  if (reset || form.hidden) {
    form.reset();
    form.hidden = false;
    $('#fb-done').hidden = true;
    setType('bug');
    setRating(0);
  }
  $('#fb-email-wrap').hidden = Boolean(currentUser());
}
