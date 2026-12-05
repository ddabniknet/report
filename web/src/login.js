// The "Вход / Регистрация" page: email + password (sign in, register, confirm email, forgotten
// password) and the Google / Facebook / Microsoft buttons the API has enabled.
import { authConfig, emailLogin, forgotPassword, microsoftLogin, register, resetPassword, socialLogin, verifyEmail } from './auth.js';
import { icon, fill } from './ui.js';
import { loginLogo } from './brand.js';

const $ = (s) => document.querySelector(s);
const form = $('#form-auth');
const f = form.elements;

const MODES = {
  login: { title: 'Вход', submit: 'Вход', tab: 'login' },
  register: { title: 'Регистрация', submit: 'Създай профил', tab: 'register' },
  verify: { title: 'Потвърждение на имейла', submit: 'Потвърди' },
  forgot: { title: 'Забравена парола', submit: 'Изпрати код' },
  reset: { title: 'Нова парола', submit: 'Запази новата парола' },
};

let mode = 'login';
let onSignedIn = () => {};

function setMode(next, info = '') {
  mode = next;
  const m = MODES[mode];
  $('#login-title').textContent = m.title;
  $('#auth-submit').textContent = m.submit;
  $('#auth-error').textContent = '';
  $('#auth-info').textContent = info;
  for (const node of form.querySelectorAll('[data-show]')) {
    const show = node.dataset.show.split(' ').includes(mode);
    node.hidden = !show;
    for (const input of node.matches('input') ? [node] : node.querySelectorAll('input')) input.disabled = !show;
  }
  for (const tab of document.querySelectorAll('#auth-tabs [data-mode]')) tab.setAttribute('aria-pressed', String(tab.dataset.mode === m.tab));
  $('#auth-tabs').hidden = !m.tab;
  $('#auth-social').hidden = !m.tab;
  f.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  f.name.required = mode === 'register';
  f.consent.required = mode === 'register';
  f.code.required = mode === 'verify' || mode === 'reset';
  f.password.required = ['login', 'register', 'reset'].includes(mode);
}

function renderSocial() {
  const cfg = authConfig();
  const buttons = [
    cfg.google && ['google', 'Продължи с Google', () => socialLogin('google')],
    cfg.facebook && ['facebook', 'Продължи с Facebook', () => socialLogin('facebook')],
    cfg.microsoft && ['ms', 'Продължи с Microsoft', microsoftLogin],
  ].filter(Boolean).map(([cls, text, go]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `login-option ${cls}`;
    b.append(loginLogo(cls), text);
    b.addEventListener('click', go);
    return b;
  });
  fill($('#login-options'), ...buttons);
  $('#auth-social').classList.toggle('none', !buttons.length);
}

export function initLogin(signedIn) {
  onSignedIn = signedIn;
  $('.pw-toggle').append(icon('eye', { size: 20 }));
  for (const tab of document.querySelectorAll('#auth-tabs [data-mode]')) {
    tab.addEventListener('click', () => setMode(tab.dataset.mode));
  }
  $('#auth-forgot').addEventListener('click', () => setMode('forgot'));
  $('.pw-toggle').addEventListener('click', () => {
    const show = f.password.type === 'password';
    f.password.type = show ? 'text' : 'password';
    $('.pw-toggle').setAttribute('aria-label', show ? 'Скрий паролата' : 'Покажи паролата');
    fill($('.pw-toggle'), icon(show ? 'eyeOff' : 'eye', { size: 20 }));
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const btn = $('#auth-submit');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Моля, изчакайте…';
    $('#auth-error').textContent = '';
    try {
      const email = f.email.value.trim();
      let res;
      if (mode === 'login') res = await emailLogin(email, f.password.value);
      else if (mode === 'register') {
        res = await register({ email, password: f.password.value, name: f.name.value, consent: f.consent.checked, website: f.website.value });
      } else if (mode === 'verify') res = await verifyEmail(email, f.code.value);
      else if (mode === 'forgot') {
        await forgotPassword(email);
        f.code.value = '';
        f.password.value = '';
        return setMode('reset', `Ако има профил с ${email}, изпратихме код за нова парола. Проверете и папка „Спам“.`);
      } else if (mode === 'reset') res = await resetPassword(email, f.code.value, f.password.value);

      if (res?.verify) {
        f.code.value = '';
        return setMode('verify', `Изпратихме 6-цифрен код на ${res.email}. Въведете го тук (проверете и папка „Спам“).`);
      }
      if (res?.token) {
        const isNew = mode === 'register';
        form.reset();
        onSignedIn(isNew);
      }
    } catch (err) {
      $('#auth-error').textContent = err.message;
    } finally {
      btn.disabled = false;
      if (btn.textContent === 'Моля, изчакайте…') btn.textContent = label;
    }
  });
}

/** Prepares the page. `error` shows a message from a failed redirect sign-in. */
export function showLogin(error = '') {
  if (!window.isSecureContext) {
    setMode('login');
    $('#auth-error').textContent = `Входът работи само през защитена връзка: https://${location.host}`;
    form.querySelectorAll('input, button').forEach((n) => { n.disabled = true; });
    return;
  }
  renderSocial();
  if (!['verify', 'reset'].includes(mode) || error) setMode('login');
  if (error) $('#auth-error').textContent = error;
}
