// Operators' panel: review, publish and track signals; administrators also manage accounts.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { adminDeleteSignal, adminPhoto, adminSignals, adminUpdateSignal, adminUpdateUser, adminUsers } from './api.js';
import { currentUser, initAuth, logout } from './auth.js';
import { catalog, categoryByName, statusByName } from './config.js';
import { initLoginDialog, openLogin } from './login.js';
import { $, CATEGORY_ICON, el, fmtDate, fmtDateTime, statusBadge, tiles } from './ui.js';

let signals = [];
let selected = null;
let users = [];
let detailMap = null;

/* ---------- Helpers ---------- */

let noticeTimer;
function notice(text, kind = 'info') {
  const n = $('#notice');
  n.textContent = text;
  n.className = `notice ${kind}`;
  n.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { n.hidden = true; }, kind === 'error' ? 12000 : 5000);
}
const fill = (select, values) => { for (const v of values) select.append(el('option', { value: v }, v)); };
const isOperator = (u) => ['operator', 'admin'].includes(u?.role);

/* ---------- Account / gate ---------- */

function renderAccount() {
  const u = currentUser();
  $('#account').replaceChildren(...(u ? [
    el('span', { class: 'who', style: 'color:var(--sand);font-size:.85rem' }, u.name || u.email),
    el('button', { type: 'button', class: 'link small', onclick: () => { logout(); location.reload(); } }, 'Изход'),
  ] : []));
}

function showGate(text) {
  $('#gate').hidden = false;
  $('#panel-signals').hidden = true;
  $('#panel-users').hidden = true;
  $('#op-tabs').hidden = true;
  if (text) $('#gate-text').textContent = text;
  $('#gate-login').hidden = Boolean(currentUser());
}
$('#gate-login').addEventListener('click', () => openLogin());

async function start() {
  renderAccount();
  const u = currentUser();
  if (!u) return showGate();
  if (!isOperator(u)) return showGate(`Профилът ${u.email || u.name} няма права на оператор. Администратор трябва да ви даде роля „Оператор“.`);
  $('#gate').hidden = true;
  $('#op-tabs').hidden = false;
  $('#tab-users').hidden = u.role !== 'admin';
  showTab('signals');
  await loadSignals();
}

/* ---------- Tabs ---------- */

function showTab(tab) {
  for (const b of document.querySelectorAll('#op-tabs [data-tab]')) b.classList.toggle('active', b.dataset.tab === tab);
  $('#panel-signals').hidden = tab !== 'signals';
  $('#panel-users').hidden = tab !== 'users';
  if (tab === 'users') loadUsers();
}
for (const b of document.querySelectorAll('#op-tabs [data-tab]')) b.addEventListener('click', () => showTab(b.dataset.tab));

/* ---------- Signals list ---------- */

fill($('#f-status'), catalog.statuses.map((s) => s.name));
fill($('#f-category'), catalog.categories.map((c) => c.name));
fill($('#f-settlement'), catalog.settlements);
for (const id of ['#f-status', '#f-category', '#f-settlement', '#f-public']) $(id).addEventListener('change', renderList);
$('#q').addEventListener('input', renderList);
$('#reload').addEventListener('click', loadSignals);

async function loadSignals() {
  $('#op-list').replaceChildren(el('li', { class: 'empty' }, 'Зареждане…'));
  try {
    signals = await adminSignals();
    renderList();
    const m = location.hash.match(/^#(\d+)$/);
    if (m) select(Number(m[1]));
  } catch (e) {
    $('#op-list').replaceChildren(el('li', { class: 'empty error' }, e.message));
    if (/права|вход|Сесията/i.test(e.message)) showGate(e.message);
  }
}

function filtered() {
  const st = $('#f-status').value;
  const cat = $('#f-category').value;
  const set = $('#f-settlement').value;
  const pub = $('#f-public').value;
  const q = $('#q').value.trim().toLowerCase();
  return signals.filter((s) => (!st || s.status === st) && (!cat || s.category === cat) && (!set || s.settlement === set)
    && (!pub || (pub === 'yes') === s.isPublic)
    && (!q || `${s.id} ${s.title} ${s.description} ${s.address} ${s.reporterName} ${s.reporterEmail}`.toLowerCase().includes(q)));
}

function renderStats() {
  const count = (fn) => signals.filter(fn).length;
  const stat = (n, label, apply) => el('button', { type: 'button', class: 'stat', onclick: apply }, el('b', {}, String(n)), el('small', {}, label));
  $('#op-stats').replaceChildren(
    stat(count((s) => !s.isPublic && s.status === 'Нов'), 'за преглед', () => { $('#f-public').value = 'no'; $('#f-status').value = 'Нов'; renderList(); }),
    stat(count((s) => !['Решен', 'Отхвърлен', 'Нов'].includes(s.status)), 'в работа', () => { $('#f-public').value = ''; $('#f-status').value = 'В процес'; renderList(); }),
    stat(count((s) => s.status === 'Решен'), 'решени', () => { $('#f-public').value = ''; $('#f-status').value = 'Решен'; renderList(); }),
    stat(signals.length, 'общо', () => { for (const id of ['#f-status', '#f-category', '#f-settlement', '#f-public', '#q']) $(id).value = ''; renderList(); }));
}

function renderList() {
  renderStats();
  const list = filtered();
  $('#op-list').replaceChildren(...(list.length ? list.map((s) => {
    const c = categoryByName[s.category];
    return el('li', {}, el('button', { type: 'button', class: `card${selected?.id === s.id ? ' sel' : ''}`, onclick: () => select(s.id) },
      el('span', { class: 'ico', style: `--c:${c?.color || '#666'}` }, CATEGORY_ICON[c?.id] || '📌'),
      el('span', { class: 'main' },
        el('strong', {}, `№ ${s.id} · ${s.title}`),
        el('span', { class: 'meta' }, statusBadge(s.status), el('span', { class: `flag${s.isPublic ? ' pub' : ''}` }, s.isPublic ? 'публикуван' : 'непубликуван')),
        el('small', {}, `${s.settlement} · ${fmtDateTime(s.created)}${s.reporterName ? ` · ${s.reporterName}` : ''}`))));
  }) : [el('li', { class: 'empty' }, 'Няма сигнали по тези филтри.')]));
}

/* ---------- Detail / edit ---------- */

function select(id) {
  selected = signals.find((s) => s.id === id) || null;
  if (!selected) return;
  history.replaceState(null, '', `#${id}`);
  $('#panel-signals').classList.add('has-sel');
  renderList();
  renderDetail(selected);
}

function back() {
  selected = null;
  history.replaceState(null, '', location.pathname);
  $('#panel-signals').classList.remove('has-sel');
  renderList();
}

function renderDetail(s) {
  const draft = { status: s.status };
  const statusButtons = catalog.statuses.map((st) => el('button', {
    type: 'button', style: `--c:${st.color}`, 'aria-pressed': String(st.name === s.status),
    onclick: (e) => {
      draft.status = st.name;
      for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    },
  }, st.name));

  const field = (label, input) => el('label', {}, label, input);
  const sel = (name, values, value) => { const s2 = el('select', { name }); fill(s2, values); s2.value = value; return s2; };
  const f = {
    title: el('input', { name: 'title', value: s.title, maxlength: '120' }),
    description: el('textarea', { name: 'description', maxlength: '3000', rows: '5' }, s.description),
    category: sel('category', catalog.categories.map((c) => c.name), s.category),
    settlement: sel('settlement', catalog.settlements, s.settlement),
    address: el('input', { name: 'address', value: s.address, maxlength: '200' }),
    response: el('textarea', { name: 'response', maxlength: '4000', rows: '4', placeholder: 'Вижда се публично и се изпраща на подателя, напр. „Общината е уведомена с писмо № …“' }, s.response),
    notes: el('textarea', { name: 'notes', maxlength: '4000', rows: '3', placeholder: 'Само за редакцията' }, s.notes),
    isPublic: el('input', { type: 'checkbox', checked: s.isPublic }),
    showName: el('input', { type: 'checkbox', checked: s.showName }),
    notify: el('input', { type: 'checkbox', checked: true }),
  };

  const photos = el('div', { class: 'op-photos' });
  const save = el('button', { type: 'button', class: 'primary' }, '💾 Запази');
  const user = currentUser();

  $('#op-detail').replaceChildren(
    el('button', { type: 'button', class: 'link only-mobile', onclick: back, style: 'margin-bottom:8px' }, '← Към списъка'),
    el('div', { class: 'op-head' },
      el('div', {},
        el('h2', {}, `№ ${s.id} · ${s.title}`),
        el('p', { class: 'meta' }, statusBadge(s.status), `Подаден ${fmtDateTime(s.created)}`, s.modified ? ` · променен ${fmtDateTime(s.modified)}` : '')),
      s.isPublic ? el('a', { class: 'btn-link', href: `/#signal-${s.id}`, target: '_blank' }, '👁 На картата') : null),

    el('div', { class: 'op-grid' },
      el('div', { style: 'display:grid;gap:18px;align-content:start' },
        el('section', { class: 'op-box' },
          el('h3', {}, 'Статус'),
          el('div', { class: 'status-pick' }, statusButtons),
          field('Публичен отговор / развитие', f.response),
          field('Вътрешни бележки', f.notes)),
        el('section', { class: 'op-box' },
          el('h3', {}, 'Съдържание'),
          field('Заглавие', f.title),
          field('Описание', f.description),
          el('div', { class: 'row' }, field('Категория', f.category), field('Населено място', f.settlement)),
          field('Адрес / ориентир', f.address),
          s.photos ? el('div', {}, el('h3', { style: 'margin-bottom:8px' }, `Снимки (${s.photos})`), photos) : el('p', { class: 'muted' }, 'Няма снимки.'))),
      el('div', { style: 'display:grid;gap:18px;align-content:start' },
        el('section', { class: 'op-box' },
          el('h3', {}, 'Подател'),
          el('dl', { class: 'kv' },
            el('dt', {}, 'Име'), el('dd', {}, s.reporterName || '—'),
            el('dt', {}, 'Имейл'), el('dd', {}, s.reporterEmail ? el('a', { href: `mailto:${s.reporterEmail}?subject=${encodeURIComponent(`Сигнал № ${s.id}`)}` }, s.reporterEmail) : '—'),
            el('dt', {}, 'Профил'), el('dd', {}, s.reporterId || '—')),
          el('label', { class: 'switch' }, f.showName, el('span', {}, el('strong', {}, 'Името е публично'), el('small', {}, 'Подателят е избрал това при подаване.')))),
        el('section', { class: 'op-box' },
          el('h3', {}, 'Местоположение'),
          el('div', { id: 'op-map', class: 'op-map' }),
          el('p', { class: 'meta' },
            s.locationSource === 'GPS' ? `📡 GPS, точност ±${s.accuracy ?? '?'} м` : '📌 Избрано ръчно на картата',
            ` · ${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}`),
          el('a', { class: 'btn-link', href: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`, target: '_blank', rel: 'noopener' }, '🧭 Отвори в Google Maps')),
        user?.role === 'admin' ? el('section', { class: 'op-box' },
          el('h3', {}, 'Опасна зона'),
          el('button', { type: 'button', class: 'danger', onclick: () => remove(s) }, '🗑 Изтрий сигнала окончателно')) : null)),

    el('div', { class: 'save-bar' },
      el('label', { class: 'switch' }, f.isPublic, el('span', {}, el('strong', {}, 'Публикуван на картата'))),
      el('label', { class: 'switch' }, f.notify, el('span', {}, el('strong', {}, 'Уведоми подателя'), el('small', {}, 'по имейл при нов статус'))),
      el('span', { class: 'grow' }),
      save),
  );

  save.addEventListener('click', async () => {
    const changes = { notify: f.notify.checked };
    const cmp = (key, value, old) => { if (value !== old) changes[key] = value; };
    cmp('status', draft.status, s.status);
    cmp('title', f.title.value.trim(), s.title);
    cmp('description', f.description.value.trim(), s.description);
    cmp('category', f.category.value, s.category);
    cmp('settlement', f.settlement.value, s.settlement);
    cmp('address', f.address.value.trim(), s.address);
    cmp('response', f.response.value.trim(), s.response);
    cmp('notes', f.notes.value.trim(), s.notes);
    cmp('isPublic', f.isPublic.checked, s.isPublic);
    cmp('showName', f.showName.checked, s.showName);
    if (Object.keys(changes).length === 1) return notice('Няма промени за запазване.');
    save.disabled = true;
    save.textContent = 'Запазване…';
    try {
      const updated = await adminUpdateSignal(s.id, changes);
      signals = signals.map((x) => (x.id === s.id ? updated : x));
      notice(`Сигнал № ${s.id} е запазен.${changes.status && changes.notify && updated.reporterEmail ? ' Подателят е уведомен.' : ''}`, 'success');
      select(s.id);
    } catch (e) {
      notice(e.message, 'error');
      save.disabled = false;
      save.textContent = '💾 Запази';
    }
  });

  detailMap?.remove();
  detailMap = L.map('op-map', { scrollWheelZoom: false }).setView([s.lat, s.lng], 17);
  tiles().addTo(detailMap);
  L.marker([s.lat, s.lng]).addTo(detailMap);
  if (s.accuracy) L.circle([s.lat, s.lng], { radius: s.accuracy, color: '#2f8a5b', weight: 1, fillOpacity: 0.1 }).addTo(detailMap);
  setTimeout(() => detailMap.invalidateSize(), 60);

  for (let n = 1; n <= s.photos; n++) {
    const img = el('img', { alt: `Снимка ${n}` });
    const a = el('a', { target: '_blank', rel: 'noopener' }, img);
    photos.append(a);
    adminPhoto(s.id, n).then((url) => { img.src = url; a.href = url; }).catch(() => { img.alt = 'Снимката липсва'; });
  }
}

async function remove(s) {
  if (!confirm(`Да изтрия ли сигнал № ${s.id} „${s.title}“ и снимките му? Това не може да се върне.`)) return;
  try {
    await adminDeleteSignal(s.id);
    signals = signals.filter((x) => x.id !== s.id);
    back();
    $('#op-detail').replaceChildren(el('div', { class: 'empty' }, `Сигнал № ${s.id} е изтрит.`));
    notice(`Сигнал № ${s.id} е изтрит.`, 'success');
  } catch (e) {
    notice(e.message, 'error');
  }
}

/* ---------- Users (administrators) ---------- */

const ROLE_LABEL = { citizen: 'Гражданин', operator: 'Оператор', admin: 'Администратор' };
const PROVIDER_LABEL = { email: 'имейл', google: 'Google', facebook: 'Facebook', microsoft: 'Microsoft' };

async function loadUsers() {
  $('#users-body').replaceChildren(el('tr', {}, el('td', { colspan: '7', class: 'empty' }, 'Зареждане…')));
  try {
    users = await adminUsers();
    renderUsers();
  } catch (e) {
    $('#users-body').replaceChildren(el('tr', {}, el('td', { colspan: '7', class: 'empty error' }, e.message)));
  }
}
$('#uq').addEventListener('input', renderUsers);

function renderUsers() {
  const me = currentUser();
  const q = $('#uq').value.trim().toLowerCase();
  const list = users.filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q));
  $('#users-body').replaceChildren(...list.map((u) => {
    const isMe = u.email && u.email === me?.email && u.provider === me?.provider;
    const role = el('select', { disabled: isMe }, ...Object.entries(ROLE_LABEL).map(([k, v]) => el('option', { value: k }, v)));
    role.value = u.role;
    role.addEventListener('change', () => change(u, { role: role.value }, () => { role.value = u.role; }));
    const blocked = el('input', { type: 'checkbox', checked: u.blocked, disabled: isMe, 'aria-label': 'Блокиран' });
    blocked.addEventListener('change', () => change(u, { blocked: blocked.checked }, () => { blocked.checked = u.blocked; }));
    return el('tr', {},
      el('td', {}, String(u.id)),
      el('td', {}, u.name || '—', isMe ? ' (вие)' : ''),
      el('td', {}, u.email || '—', u.email && !u.emailVerified && u.provider === 'email' ? el('small', { class: 'muted' }, ' непотвърден') : ''),
      el('td', {}, PROVIDER_LABEL[u.provider] || u.provider),
      el('td', {}, fmtDate(u.lastLogin) || '—'),
      el('td', {}, role),
      el('td', {}, blocked));
  }));
}

async function change(u, fields, revert) {
  try {
    await adminUpdateUser(u.id, fields);
    Object.assign(u, fields);
    notice(`Профил № ${u.id} е обновен.`, 'success');
  } catch (e) {
    revert();
    notice(e.message, 'error');
  }
}

/* ---------- Start ---------- */

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
}
initLoginDialog(() => start());
const { error } = await initAuth();
if (error) openLogin(error);
start();
