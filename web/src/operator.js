// Operators' panel: review queue with bulk actions and keyboard shortcuts, swipe review on phones,
// users with points and levels (administrators), statistics with CSV export, reply templates.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import './operator.css';
import {
  adminDeleteSignal, adminHideComment, adminPhoto, adminSaveTemplate, adminDeleteTemplate, adminSignals, adminTemplates,
  adminUpdateSignal, adminUpdateUser, adminFeedback, adminUpdateFeedback, adminDeleteFeedback, adminGdpr, adminGdprReport, adminGdprUpdate, adminUserBadge, adminUserHistory, adminUserPoints, adminUsers, fetchActivity,
} from './api.js';
import { currentUser, initAuth, logout } from './auth.js';
import { catalog } from './config.js';
import {
  $, $$, ago, distance, el, fmtDate, fmtDateTime, icon, initials, LEVEL_NAMES, markerIcon, statusBadge, tiles, toast, fill } from './ui.js';

const ROLE_LABEL = { citizen: 'Гражданин', operator: 'Оператор', admin: 'Администратор' };
const IN_PROGRESS = new Set(['Проверен', 'Изпратен към институция', 'В процес']);
const SECTIONS = {
  review: { title: 'За преглед', icon: 'list', test: (s) => !s.isPublic && s.status === 'Нов' && !s.duplicateOf },
  progress: { title: 'В процес', icon: 'clock', test: (s) => IN_PROGRESS.has(s.status) },
  resolved: { title: 'Решени', icon: 'check', test: (s) => s.status === 'Решен' },
  rejected: { title: 'Отхвърлени', icon: 'x', test: (s) => s.status === 'Отхвърлен' },
  all: { title: 'Всички', icon: 'map', test: () => true },
};
const FILTERS = [
  ['all', 'Всички', () => true],
  ['top', 'С много потвърждения', (s) => s.confirmations >= 5],
  ['photos', 'Със снимки', (s) => s.photos > 0],
  ['newbie', 'От нови профили', (s) => !s.reporterInfo || s.reporterInfo.level <= 1 || Date.now() - Date.parse(s.reporterInfo.created) < 14 * 864e5],
  ['dupes', 'Възможни дубли', (s) => Boolean(dupeOf(s))],
  ['urgent', 'Спешни', (s) => s.urgent],
];

const st = {
  me: null, signals: [], users: [], templates: [], feedback: [], fbFilter: 'open', gdpr: null, gdprOpen: null, view: 'signals', section: 'review', filter: 'all',
  selected: new Set(), openId: null, openUser: null, swipeQueue: [], swipeIdx: 0,
};
const isAdmin = () => st.me?.role === 'admin';
const byId = (id) => st.signals.find((s) => s.id === id);
const pct = (a, r) => (a + r ? Math.round((a / (a + r)) * 100) : null);

/* ---------- Duplicates: same category, within 60 m, within 60 days ---------- */
const dupeCache = new Map();
function dupeOf(s) {
  if (dupeCache.has(s.id)) return dupeCache.get(s.id);
  const hit = st.signals.find((o) => o.id !== s.id && o.category === s.category && o.status !== 'Отхвърлен' && !o.duplicateOf
    && o.id < s.id && Math.abs(Date.parse(o.created) - Date.parse(s.created)) < 60 * 864e5 && distance(o, s) < 60) || null;
  dupeCache.set(s.id, hit);
  return hit;
}

/* ---------- Navigation ---------- */

function renderNav() {
  const count = (k) => st.signals.filter(SECTIONS[k].test).length;
  const item = (view, label, ic, extra = {}) => el('button', {
    type: 'button', class: 'op-link', 'aria-current': st.view === view && (!extra.section || st.section === extra.section) ? 'page' : null,
    onclick: () => { if (extra.section) st.section = extra.section; show(view); },
  }, icon(ic, { size: 20 }), el('span', {}, label), extra.count != null ? el('span', { class: `cnt${extra.hot ? ' hot' : ''}` }, String(extra.count)) : null);
  fill($('#op-nav'), 
    ...Object.entries(SECTIONS).map(([k, v]) => item('signals', v.title, v.icon, { section: k, count: k === 'all' ? null : count(k), hot: k === 'review' })),
    el('a', { class: 'op-link', href: '/' }, icon('map', { size: 20 }), el('span', {}, 'Публичната карта')),
    isAdmin() ? item('users', 'Потребители', 'users') : null,
    item('stats', 'Статистика', 'chart'),
    item('templates', 'Шаблони за отговор', 'chat'),
    isAdmin() ? item('gdpr', 'Заявки по GDPR', 'shield', { count: st.gdpr ? st.gdpr.requests.filter((r) => !r.closed).length || null : null, hot: true }) : null,
    item('feedback', 'Обратна връзка', 'star', { count: st.feedback.filter((f) => !f.done).length || null, hot: true }),
  );
  const u = st.me;
  fill($('#op-me'), el('span', { class: 'avatar sm staff' }, initials(u.name)), el('span', { class: 'grow' }, el('strong', {}, u.name || u.email), el('br'), el('small', {}, ROLE_LABEL[u.role])),
    el('button', { type: 'button', class: 'round dark', 'aria-label': 'Изход', onclick: () => { logout(); location.href = '/'; } }, icon('logout', { size: 18 })));
}

function show(view) {
  st.view = view;
  for (const v of $$('.op-view')) v.hidden = v.id !== `v-${view}`;
  document.body.dataset.view = view;
  renderNav();
  if (view === 'signals') renderSignals();
  if (view === 'users') loadUsers();
  if (view === 'stats') renderStats();
  if (view === 'templates') renderTemplates();
  if (view === 'feedback') renderFeedback();
  if (view === 'gdpr') renderGdpr();
  if (view === 'swipe') startSwipe();
}

/* ---------- Signals list ---------- */

function visibleSignals() {
  const q = $('#sig-q').value.trim().toLowerCase();
  const f = FILTERS.find((x) => x[0] === st.filter)[2];
  return st.signals.filter((s) => SECTIONS[st.section].test(s) && f(s)
    && (!q || `${s.id} ${s.title} ${s.description} ${s.reporter} ${s.reporterEmail} ${s.settlement} ${s.address}`.toLowerCase().includes(q)))
    .sort((a, b) => (st.section === 'review' ? (b.urgent - a.urgent) || (b.confirmations - a.confirmations) || (a.id - b.id) : b.id - a.id));
}

function renderSignals() {
  const sec = SECTIONS[st.section];
  const all = st.signals.filter(sec.test);
  $('#sig-title').textContent = sec.title;
  const oldest = all.length ? all.reduce((a, b) => (Date.parse(a.created) < Date.parse(b.created) ? a : b)) : null;
  $('#sig-sub').textContent = st.section === 'review' && oldest ? `${all.length} нови · най-старият чака ${ago(oldest.created).replace('преди ', '')}` : `${all.length} сигнала`;
  $('#btn-swipe').hidden = st.section !== 'review' || !all.length;
  fill($('#sig-filters'), ...FILTERS.map(([k, label, f]) => el('button', {
    type: 'button', class: 'op-tab', 'aria-pressed': String(st.filter === k), onclick: () => { st.filter = k; renderSignals(); },
  }, `${label} ${all.filter(f).length}`)));

  const list = visibleSignals();
  for (const id of [...st.selected]) if (!list.some((s) => s.id === id)) st.selected.delete(id);
  fill($('#sig-rows'), 
    el('div', { class: 'op-row head', role: 'presentation' }, el('span'), el('span', {}, 'Сигнал'), el('span', {}, 'Място'), el('span', {}, 'Подател'), el('span', {}, 'Потвърд.'), el('span', {}, 'Чака')),
    ...(list.length ? list.map(rowFor) : [el('p', { class: 'muted empty' }, 'Няма сигнали тук. Браво!')]));
  renderBulk();
}

function rowFor(s) {
  const d = dupeOf(s);
  const info = s.reporterInfo;
  const cb = el('input', { type: 'checkbox', 'aria-label': `Избери № ${s.id}`, checked: st.selected.has(s.id) ? true : null,
    onclick: (e) => e.stopPropagation(),
    onchange: (e) => { if (e.target.checked) st.selected.add(s.id); else st.selected.delete(s.id); renderBulk(); row.classList.toggle('sel', e.target.checked); } });
  const row = el('div', { class: `op-row${st.openId === s.id ? ' open' : ''}${st.selected.has(s.id) ? ' sel' : ''}`, role: 'listitem', tabindex: '0',
    onclick: () => openSignal(s.id), onkeydown: (e) => { if (e.key === 'Enter') openSignal(s.id); } },
  cb,
  el('span', { class: 'cell-main' }, el('strong', {}, s.title), ' ',
    s.urgent ? el('span', { class: 'st urgent' }, 'Спешно') : null, d ? el('span', { class: 'st dupe' }, `Възможен дубъл на № ${d.id}`) : null,
    el('br'), el('small', { class: 'muted' }, `№ ${s.id} · ${s.category}${s.subcategory ? ` › ${s.subcategory}` : ''} · ${s.photos ? `${s.photos} снимки` : 'без снимка'}`), ' ',
    st.section !== 'review' ? statusBadge(s.status) : null),
  el('span', { class: 'cell-place' }, s.settlement, el('br'), el('small', { class: s.locationSource === 'GPS' ? 'ok' : 'muted' }, s.locationSource === 'GPS' ? `GPS ±${s.accuracy ?? '?'} м` : 'от картата')),
  el('span', { class: 'cell-who' }, s.reporter || 'Анонимен', ' ', info ? el('span', { class: 'lv' }, String(info.level)) : null),
  el('strong', { class: 'cell-num' }, `+${s.confirmations}`),
  el('span', { class: 'cell-age' }, ago(s.created).replace('преди ', '')));
  return row;
}

function renderBulk() {
  const n = st.selected.size;
  $('#bulk').hidden = !n;
  $('#bulk-count').textContent = `${n} избрани`;
  const list = visibleSignals();
  $('#bulk-all').checked = n > 0 && list.every((s) => st.selected.has(s.id));
}
$('#bulk-all').addEventListener('change', (e) => {
  for (const s of visibleSignals()) { if (e.target.checked) st.selected.add(s.id); else st.selected.delete(s.id); }
  renderSignals();
});
for (const s of catalog.statuses) $('#bulk-status').append(el('option', { value: s.name }, s.name));
$('#bulk-status').addEventListener('change', async (e) => {
  const status = e.target.value;
  e.target.value = '';
  if (status) await bulk([...st.selected], (s) => ({ status, ...(status === 'Отхвърлен' ? { isPublic: false } : {}) }), `Статус „${status}“`);
});
for (const b of $$('[data-bulk]')) {
  b.addEventListener('click', async () => {
    const ids = [...st.selected];
    if (b.dataset.bulk === 'approve') await bulk(ids, approveChanges, 'Одобрени и публикувани');
    if (b.dataset.bulk === 'reject') {
      if (!confirm(`Да се отхвърлят ли ${ids.length} сигнала? Подателите губят по 20 точки и получават имейл.`)) return;
      await bulk(ids, rejectChanges, 'Отхвърлени');
    }
    if (b.dataset.bulk === 'merge') {
      if (ids.length < 2) return toast('Изберете поне 2 сигнала за обединяване.', 'error');
      const primary = Math.min(...ids);
      if (!confirm(`Сигналите ще бъдат обединени в № ${primary}. Останалите се отхвърлят като дубли (без отнемане на точки).`)) return;
      await bulk(ids.filter((id) => id !== primary), (s) => mergeChanges(s, primary), `Обединени в № ${primary}`);
    }
  });
}

const tpl = (label) => st.templates.find((t) => t.label === label)?.body || '';
const approveChanges = (s) => ({ isPublic: true, ...(s.status === 'Нов' ? { status: 'Проверен' } : {}), ...(!s.response && tpl('Приет') ? { response: tpl('Приет') } : {}) });
const rejectChanges = (s) => ({ status: 'Отхвърлен', isPublic: false, ...(!s.response && tpl('Отхвърлен') ? { response: tpl('Отхвърлен') } : {}) });
const mergeChanges = (s, primary) => ({ status: 'Отхвърлен', isPublic: false, duplicateOf: primary, penalty: false, response: `${tpl('Дубъл') || 'Вече има сигнал за това място.'} (сигнал № ${primary})` });

/** Applies changes one signal at a time (each is its own request, so large batches never time out). */
async function bulk(ids, changes, label) {
  if (!ids.length) return;
  let ok = 0;
  toast(`Обработка на ${ids.length} сигнала…`);
  for (const id of ids) {
    const s = byId(id);
    if (!s) continue;
    try { replace(await adminUpdateSignal(id, { ...changes(s), notify: true })); ok++; } catch (e) { toast(`№ ${id}: ${e.message}`, 'error'); }
  }
  st.selected.clear();
  dupeCache.clear();
  renderNav();
  renderSignals();
  if (st.openId) openSignal(st.openId);
  toast(`${label}: ${ok} от ${ids.length}.`, ok === ids.length ? 'success' : 'error');
}
function replace(updated) {
  const i = st.signals.findIndex((s) => s.id === updated.id);
  if (i >= 0) st.signals[i] = { ...st.signals[i], ...updated };
}

/* ---------- Signal detail ---------- */

let detailMap = null;
async function openSignal(id) {
  const s = byId(id);
  if (!s) return;
  st.openId = id;
  for (const r of $$('#sig-rows .op-row')) r.classList.remove('open');
  const pane = $('#sig-detail');
  pane.hidden = false;
  document.body.classList.add('detail-open');
  const list = visibleSignals();
  const idx = list.findIndex((x) => x.id === id);
  const step = (d) => { const n = list[idx + d]; if (n) openSignal(n.id); };
  const info = s.reporterInfo;
  const d = dupeOf(s);

  const f = {
    title: el('input', { value: s.title, maxlength: '120', id: 'd-title' }),
    description: el('textarea', { rows: '4', maxlength: '3000', id: 'd-desc' }, s.description),
    category: el('select', { id: 'd-cat' }, catalog.categories.map((c) => el('option', { value: c.name, selected: c.name === s.category ? true : null }, c.name))),
    subcategory: el('select', { id: 'd-sub' }),
    settlement: el('select', { id: 'd-set' }, catalog.settlements.map((v) => el('option', { value: v, selected: v === s.settlement ? true : null }, v))),
    address: el('input', { value: s.address || '', maxlength: '200', id: 'd-addr' }),
    response: el('textarea', { rows: '3', maxlength: '4000', id: 'd-resp' }, s.response || ''),
    notes: el('textarea', { rows: '2', maxlength: '4000', id: 'd-notes', class: 'notes' }, s.notes || ''),
    isPublic: el('input', { type: 'checkbox', checked: s.isPublic ? true : null }),
    showName: el('input', { type: 'checkbox', checked: s.showName ? true : null }),
    urgent: el('input', { type: 'checkbox', checked: s.urgent ? true : null }),
    notify: el('input', { type: 'checkbox', checked: true }),
  };
  const fillSubs = (keep) => {
    const subs = catalog.categories.find((c) => c.name === f.category.value)?.subs || [];
    fill(f.subcategory, el('option', { value: '' }, subs.length ? '— без подкатегория —' : '— няма —'),
      subs.map((x) => el('option', { value: x.name, selected: x.name === keep ? true : null }, x.urgent ? `${x.name} (спешно)` : x.name)));
  };
  fillSubs(s.subcategory);
  f.category.addEventListener('change', () => fillSubs(''));
  let status = s.status;
  const pills = el('div', { class: 'pills' }, catalog.statuses.map((x) => el('button', {
    type: 'button', class: 'pill', 'aria-pressed': String(x.name === status),
    onclick: (e) => { status = x.name; for (const p of pills.children) p.setAttribute('aria-pressed', String(p === e.currentTarget)); },
  }, x.name)));
  const tplSelect = el('select', { class: 'tpl-pick', 'aria-label': 'Шаблон за отговор',
    onchange: (e) => { if (e.target.value) f.response.value = e.target.value; e.target.value = ''; } },
  el('option', { value: '' }, 'Шаблони ▾'), st.templates.map((t) => el('option', { value: t.body }, t.label)));
  const photos = el('div', { class: 'd-photos' });
  const comments = el('div', { class: 'd-comments' });

  const collect = () => {
    const c = {};
    const put = (k, v, old) => { if (v !== old) c[k] = v; };
    put('title', f.title.value, s.title); put('description', f.description.value, s.description);
    put('category', f.category.value, s.category); put('settlement', f.settlement.value, s.settlement);
    if (f.subcategory.value !== (s.subcategory || '') || c.category) { c.subcategory = f.subcategory.value; c.category = f.category.value; }
    put('address', f.address.value, s.address || ''); put('response', f.response.value, s.response || '');
    put('notes', f.notes.value, s.notes || ''); put('status', status, s.status);
    put('isPublic', f.isPublic.checked, s.isPublic); put('showName', f.showName.checked, s.showName); put('urgent', f.urgent.checked, s.urgent);
    return c;
  };
  const save = async (extra = {}, msg = 'Запазено.') => {
    const c = { ...collect(), ...extra };
    if (!Object.keys(c).length) return toast('Няма промени.');
    try {
      replace(await adminUpdateSignal(id, { ...c, notify: f.notify.checked }));
      dupeCache.clear();
      toast(msg, 'success');
      renderNav();
      const next = visibleSignals();
      renderSignals();
      if (!next.some((x) => x.id === id) && list[idx + 1]) openSignal(list[idx + 1].id);
      else if (next.some((x) => x.id === id)) openSignal(id);
      else closeDetail();
    } catch (e) { toast(e.message, 'error'); }
  };
  const approve = () => save({ ...approveChanges({ ...s, response: f.response.value }), isPublic: true }, `№ ${id} е одобрен и публикуван.`);
  const reject = () => save({ ...rejectChanges({ ...s, response: f.response.value }) }, `№ ${id} е отхвърлен.`);
  pane.approve = approve; pane.reject = reject; pane.step = step;

  const field = (label, input) => el('label', { class: 'fld' }, el('span', {}, label), input);
  const toggle = (label, input, hint) => el('label', { class: 'switch' }, el('span', {}, el('strong', {}, label), hint ? el('small', {}, hint) : null), input);
  fill(pane, 
    el('div', { class: 'd-top' },
      el('button', { type: 'button', class: 'round', 'aria-label': 'Затвори', onclick: closeDetail }, icon('back')),
      el('span', { class: 'muted grow' }, `№ ${s.id} · подаден ${fmtDateTime(s.created)}`),
      el('button', { type: 'button', class: 'round', 'aria-label': 'Предишен', disabled: idx <= 0 ? true : null, onclick: () => step(-1) }, icon('back', { size: 18 })),
      el('button', { type: 'button', class: 'round', 'aria-label': 'Следващ', disabled: idx >= list.length - 1 ? true : null, onclick: () => step(1) }, icon('next', { size: 18 }))),
    photos,
    d ? el('div', { class: 'd-dupe' }, icon('merge', { size: 18 }), el('span', { class: 'grow' }, `Възможен дубъл на № ${d.id} „${d.title}“ (${Math.round(distance(d, s))} м)`),
      el('button', { type: 'button', class: 'btn dark sm', onclick: () => save(mergeChanges(s, d.id), `№ ${id} е обединен с № ${d.id}.`) }, 'Обедини')) : null,
    field('Заглавие', f.title),
    field('Описание', f.description),
    el('div', { class: 'grid2' }, field('Категория', f.category), field('Подкатегория', f.subcategory)),
    field('Населено място', f.settlement),
    field('Адрес / ориентир', f.address),
    el('div', { class: 'fld' }, el('span', {}, 'Статус'), pills),
    el('div', { class: 'fld' }, el('span', { class: 'row2' }, 'Публичен отговор', tplSelect), f.response),
    field('Вътрешна бележка (не се публикува)', f.notes),
    el('div', { class: 'toggles' }, toggle('Публикуван на картата', f.isPublic), toggle('Спешно', f.urgent), toggle('Името на подателя е публично', f.showName)),
    el('div', { class: 'd-who' },
      el('span', { class: 'avatar gold' }, info ? String(info.level) : '?'),
      el('span', { class: 'grow' }, el('strong', {}, s.reporter || 'Без име'), ' · ', el('a', { href: `mailto:${s.reporterEmail}` }, s.reporterEmail || '—'), el('br'),
        el('small', { class: 'muted' }, info ? `Ниво ${info.level} · ${info.points} XP · ${pct(info.approved, info.rejected) ?? '–'}% одобрени · профил от ${fmtDate(info.created)}${info.blocked ? ' · БЛОКИРАН' : ''}` : 'Профилът е изтрит'))),
    el('div', { id: 'd-map', class: 'd-map' }),
    el('div', { class: 'd-loc muted' }, `${s.locationSource === 'GPS' ? `GPS ±${s.accuracy ?? '?'} м` : 'Поставено на картата'} · `,
      el('a', { href: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`, target: '_blank', rel: 'noopener' }, 'Google Maps')),
    comments,
    el('div', { class: 'd-actions' },
      el('label', { class: 'check' }, f.notify, el('span', {}, 'Уведоми подателя и последователите')),
      el('div', { class: 'row2' },
        el('button', { type: 'button', class: 'btn ghost bad-t', onclick: reject }, 'Отхвърли', el('kbd', {}, 'R')),
        el('button', { type: 'button', class: 'btn ghost', onclick: () => save() }, 'Запази'),
        el('button', { type: 'button', class: 'btn primary grow', onclick: approve }, 'Одобри · +20 XP', el('kbd', {}, 'A'))),
      isAdmin() ? el('button', { type: 'button', class: 'link bad', onclick: async () => {
        if (!confirm(`Сигнал № ${id} ще бъде изтрит окончателно заедно със снимките.`)) return;
        try { await adminDeleteSignal(id); st.signals = st.signals.filter((x) => x.id !== id); closeDetail(); renderNav(); renderSignals(); toast('Изтрит.', 'success'); } catch (e) { toast(e.message, 'error'); }
      } }, 'Изтрий сигнала окончателно') : null),
  );
  for (const r of $$('#sig-rows .op-row')) if (r.querySelector(`[aria-label="Избери № ${id}"]`)) r.classList.add('open');

  detailMap?.remove();
  detailMap = L.map('d-map', { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView([s.lat, s.lng], 17);
  tiles().addTo(detailMap);
  L.marker([s.lat, s.lng], { icon: markerIcon(s, { big: true }) }).addTo(detailMap);
  if (s.accuracy) L.circle([s.lat, s.lng], { radius: s.accuracy, color: '#17744A', weight: 1, fillOpacity: 0.1 }).addTo(detailMap);
  setTimeout(() => detailMap.invalidateSize(), 60);

  for (let n = 1; n <= s.photos; n++) {
    const img = el('img', { alt: `Снимка ${n}` });
    photos.append(el('a', { target: '_blank', rel: 'noopener' }, img));
    adminPhoto(id, n).then((url) => { img.src = url; img.parentElement.href = url; }).catch(() => img.replaceWith(el('span', { class: 'muted' }, 'няма')));
  }
  if (!s.photos) photos.append(el('span', { class: 'muted' }, 'Без снимки'));

  try {
    const act = await fetchActivity(id);
    if (st.openId !== id) return;
    fill(comments, el('strong', {}, `Коментари · ${act.comments.length}`), ...act.comments.map((c) => el('div', { class: `d-comment${c.hidden ? ' hidden-c' : ''}` },
      el('span', { class: 'grow' }, el('strong', {}, c.name), ' ', el('small', { class: 'muted' }, ago(c.created)), el('br'), c.text),
      el('button', { type: 'button', class: 'btn ghost sm', onclick: async () => {
        try { await adminHideComment(c.id, !c.hidden); toast(c.hidden ? 'Коментарът е видим.' : 'Коментарът е скрит.', 'success'); openSignal(id); } catch (e) { toast(e.message, 'error'); }
      } }, c.hidden ? 'Покажи' : 'Скрий'))));
    if (!act.comments.length) comments.hidden = true;
  } catch { comments.hidden = true; }
}
function closeDetail() {
  st.openId = null;
  $('#sig-detail').hidden = true;
  document.body.classList.remove('detail-open');
  for (const r of $$('#sig-rows .op-row')) r.classList.remove('open');
}
$('#sig-q').addEventListener('input', renderSignals);

document.addEventListener('keydown', (e) => {
  if (st.view !== 'signals' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest('input, textarea, select')) return;
  const pane = $('#sig-detail');
  const k = e.key.toLowerCase();
  if (k === 'j' || k === 'k') {
    e.preventDefault();
    if (!st.openId) { const first = visibleSignals()[0]; if (first) openSignal(first.id); return; }
    pane.step?.(k === 'j' ? 1 : -1);
  }
  if (!st.openId) return;
  if (k === 'a') { e.preventDefault(); pane.approve?.(); }
  if (k === 'r') { e.preventDefault(); pane.reject?.(); }
  if (k === 'escape') closeDetail();
});

/* ---------- Swipe review ---------- */

$('#btn-swipe').addEventListener('click', () => show('swipe'));
$('#swipe-back').append(icon('back'));
$('#swipe-back').addEventListener('click', () => show('signals'));
$('#sw-no').append(icon('x', { size: 30 }));
$('#sw-skip').append(icon('next', { size: 24 }));
$('#sw-yes').append(icon('check', { size: 32 }));

function startSwipe() {
  st.swipeQueue = st.signals.filter(SECTIONS.review.test).sort((a, b) => (b.urgent - a.urgent) || (b.confirmations - a.confirmations) || (a.id - b.id)).map((s) => s.id);
  st.swipeIdx = 0;
  renderSwipe();
}
function renderSwipe() {
  const total = st.swipeQueue.length;
  const s = byId(st.swipeQueue[st.swipeIdx]);
  $('#swipe-count').textContent = `${Math.min(st.swipeIdx + 1, total)} / ${total}`;
  $('#swipe-progress').style.width = `${total ? (st.swipeIdx / total) * 100 : 100}%`;
  const stage = $('#swipe-stage');
  if (!s) {
    fill(stage, el('div', { class: 'swipe-card done' }, icon('check', { size: 48 }), el('h2', {}, 'Опашката е празна'), el('p', {}, 'Всички нови сигнали са прегледани.'),
      el('button', { type: 'button', class: 'btn primary', onclick: () => show('signals') }, 'Към списъка')));
    fill($('#swipe-quick'));
    return;
  }
  const d = dupeOf(s);
  const img = el('div', { class: 'sc-photo' });
  if (s.photos) adminPhoto(s.id, 1).then((url) => { img.style.backgroundImage = `url("${url}")`; }).catch(() => {});
  const cardEl = el('article', { class: 'swipe-card' },
    img,
    el('div', { class: 'sc-tags' }, s.urgent ? el('span', { class: 'st urgent' }, 'Спешно') : null, d ? el('span', { class: 'st dupe' }, `Дубъл на № ${d.id}?`) : null,
      s.photos ? el('span', { class: 'st soft' }, `${s.photos} снимки`) : null),
    el('div', { class: 'sc-body' },
      el('small', { class: 'muted' }, `№ ${s.id} · ${s.category}${s.subcategory ? ` › ${s.subcategory}` : ''} · ${ago(s.created)}`),
      el('h2', {}, s.title),
      el('p', {}, s.description),
      el('div', { class: 'meta' },
        el('span', { class: 'st ok' }, s.locationSource === 'GPS' ? `GPS ±${s.accuracy ?? '?'} м · ${s.settlement}` : s.settlement),
        el('span', { class: 'st soft' }, `+${s.confirmations} потвърдиха`),
        el('span', { class: 'st soft' }, s.reporter || 'Анонимен', ' ', s.reporterInfo ? el('span', { class: 'lv' }, String(s.reporterInfo.level)) : null))),
    el('span', { class: 'stamp yes' }, 'ОДОБРИ'), el('span', { class: 'stamp no' }, 'ОТХВЪРЛИ'));
  fill(stage, cardEl);
  dragCard(cardEl);
  fill($('#swipe-quick'), 
    el('button', { type: 'button', class: 'qa', onclick: () => swipeAct('progress') }, 'Към институция'),
    el('button', { type: 'button', class: `qa${s.urgent ? ' on' : ''}`, onclick: async () => { try { replace(await adminUpdateSignal(s.id, { urgent: !s.urgent, notify: false })); renderSwipe(); } catch (e) { toast(e.message, 'error'); } } }, 'Спешно'),
    el('select', { class: 'qa', 'aria-label': 'Одобри с отговор от шаблон', onchange: (e) => { const body = e.target.value; e.target.value = ''; if (body) swipeAct('yes', body); } },
      el('option', { value: '' }, 'Одобри с шаблон ▾'), st.templates.map((t) => el('option', { value: t.body }, t.label))),
    el('button', { type: 'button', class: 'qa', onclick: () => { show('signals'); openSignal(s.id); } }, 'Редактирай'),
  );
}
async function swipeAct(kind, response) {
  const s = byId(st.swipeQueue[st.swipeIdx]);
  if (!s) return;
  const card = $('.swipe-card');
  if (kind !== 'skip') {
    let changes;
    if (kind === 'yes') changes = { ...approveChanges(s), ...(response ? { response } : {}) };
    else if (kind === 'no') changes = rejectChanges(s);
    else changes = { isPublic: true, status: 'Изпратен към институция', ...(tpl('Към общината') ? { response: tpl('Към общината') } : {}) };
    card?.classList.add(kind === 'no' ? 'out-left' : 'out-right');
    try { replace(await adminUpdateSignal(s.id, { ...changes, notify: true })); } catch (e) { toast(e.message, 'error'); card?.classList.remove('out-left', 'out-right'); return; }
  } else card?.classList.add('out-up');
  dupeCache.clear();
  renderNav();
  setTimeout(() => { st.swipeIdx++; renderSwipe(); }, 180);
}
$('#sw-yes').addEventListener('click', () => swipeAct('yes'));
$('#sw-no').addEventListener('click', () => swipeAct('no'));
$('#sw-skip').addEventListener('click', () => swipeAct('skip'));

function dragCard(card) {
  let x0 = null;
  let dx = 0;
  card.addEventListener('pointerdown', (e) => { x0 = e.clientX; dx = 0; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; });
  card.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
    card.classList.toggle('hint-yes', dx > 60);
    card.classList.toggle('hint-no', dx < -60);
  });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    card.style.transition = '';
    card.style.transform = '';
    if (dx > 110) swipeAct('yes');
    else if (dx < -110) swipeAct('no');
    card.classList.remove('hint-yes', 'hint-no');
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

/* ---------- Users ---------- */

async function loadUsers() {
  fill($('#users-rows'), el('p', { class: 'muted empty' }, 'Зареждане…'));
  try { st.users = await adminUsers(); } catch (e) { return fill($('#users-rows'), el('p', { class: 'error' }, e.message)); }
  renderUsers();
}
function renderUsers() {
  const q = $('#users-q').value.trim().toLowerCase();
  const role = $('#users-role').value;
  const list = st.users.filter((u) => (!q || `${u.name} ${u.email}`.toLowerCase().includes(q))
    && (!role || (role === 'blocked' ? u.blocked : u.role === role)));
  const month = Date.now() - 30 * 864e5;
  $('#users-sub').textContent = `${st.users.length} профила · ${st.users.filter((u) => Date.parse(u.lastLogin) > month).length} активни този месец`;
  const via = { email: 'Имейл', google: 'Google', facebook: 'Facebook', microsoft: 'Microsoft' };
  fill($('#users-rows'), 
    el('div', { class: 'op-row u head', role: 'presentation' }, el('span', {}, 'Потребител'), el('span', {}, 'Вход чрез'), el('span', {}, 'Ниво и точки'), el('span', {}, 'Сигнали'), el('span', {}, 'Одобрени'), el('span', {}, 'Роля'), el('span', {}, 'Статус')),
    ...list.map((u) => {
      const me = u.id === st.me.itemId;
      const roleSel = el('select', { 'aria-label': `Роля на ${u.name}`, disabled: me ? true : null, onclick: (e) => e.stopPropagation(),
        onchange: async (e) => { try { await adminUpdateUser(u.id, { role: e.target.value }); u.role = e.target.value; toast('Ролята е сменена.', 'success'); } catch (err) { toast(err.message, 'error'); e.target.value = u.role; } } },
      Object.entries(ROLE_LABEL).map(([k, v]) => el('option', { value: k, selected: k === u.role ? true : null }, v)));
      const lvlMin = [0, 0, 100, 250, 500, 1000];
      const next = lvlMin[u.level + 1];
      const p = pct(u.approved, u.rejected);
      return el('div', { class: `op-row u${st.openUser === u.id ? ' open' : ''}`, role: 'listitem', tabindex: '0', onclick: () => openUser(u.id), onkeydown: (e) => { if (e.key === 'Enter') openUser(u.id); } },
        el('span', { class: 'cell-main row-user' }, el('span', { class: 'avatar sm' }, initials(u.name)), el('span', {}, el('strong', {}, u.name || '—'), el('br'), el('small', { class: 'muted' }, u.email))),
        el('span', {}, via[u.provider] || u.provider),
        el('span', {}, el('strong', {}, `${u.level} · ${LEVEL_NAMES[u.level]}`), ` · ${u.points}`, el('span', { class: 'bar gold-s' }, el('i', { style: `width:${next ? Math.min(100, Math.round(((u.points - lvlMin[u.level]) / (next - lvlMin[u.level])) * 100)) : 100}%` }))),
        el('strong', {}, String(u.signals)),
        el('span', { class: p !== null && p < 50 ? 'bad' : '' }, p === null ? '–' : `${p}%`),
        roleSel,
        el('span', { class: `st ${u.blocked ? 'urgent' : 'ok'}` }, u.blocked ? 'Блокиран' : 'Активен'));
    }));
}
$('#users-q').addEventListener('input', renderUsers);
$('#users-role').addEventListener('change', renderUsers);

async function openUser(id) {
  const u = st.users.find((x) => x.id === id);
  if (!u) return;
  st.openUser = id;
  renderUsers();
  const pane = $('#user-detail');
  pane.hidden = false;
  document.body.classList.add('detail-open');
  const lvlMin = [0, 0, 100, 250, 500, 1000];
  const next = lvlMin[u.level + 1];
  const pts = el('input', { type: 'number', value: '10', min: '-1000', max: '1000', 'aria-label': 'Точки' });
  const why = el('input', { placeholder: 'Причина, напр. „Помощ при наводнението“', maxlength: '200', 'aria-label': 'Причина' });
  const hist = el('div', { class: 'rules-mini' }, el('p', { class: 'muted' }, 'Зареждане…'));
  const badges = el('div', { class: 'badge-toggles' });
  fill(pane, 
    el('div', { class: 'd-top' }, el('button', { type: 'button', class: 'round', 'aria-label': 'Затвори', onclick: () => { st.openUser = null; pane.hidden = true; document.body.classList.remove('detail-open'); renderUsers(); } }, icon('back')),
      el('span', { class: 'grow' })),
    el('div', { class: 'row-user big' }, el('span', { class: 'avatar lg' }, initials(u.name)),
      el('span', {}, el('strong', {}, u.name || '—'), el('br'), el('small', { class: 'muted' }, `${u.email} · от ${fmtDate(u.created)}`))),
    el('div', { class: 'level-box' }, el('div', { class: 'row2' }, el('b', {}, `Ниво ${u.level} · ${LEVEL_NAMES[u.level]}`), el('span', {}, next ? `${u.points} / ${next} XP` : `${u.points} XP`)),
      el('div', { class: 'bar gold' }, el('i', { style: `width:${next ? Math.min(100, Math.round(((u.points - lvlMin[u.level]) / (next - lvlMin[u.level])) * 100)) : 100}%` }))),
    el('h3', {}, 'Последни точки'), hist,
    el('h3', {}, 'Ръчна корекция'),
    el('div', { class: 'row2 nowrap' }, pts, why),
    el('button', { type: 'button', class: 'btn primary', onclick: async () => {
      try {
        const r = await adminUserPoints(id, Number(pts.value), why.value);
        u.points = r.points; u.level = r.level.level;
        toast('Точките са записани.', 'success');
        openUser(id);
      } catch (e) { toast(e.message, 'error'); }
    } }, 'Запиши точките'),
    el('h3', {}, 'Значки от редакцията'), badges,
    el('div', { class: 'row2' },
      el('button', { type: 'button', class: 'btn ghost', onclick: () => { st.section = 'all'; st.filter = 'all'; $('#sig-q').value = u.email; show('signals'); } }, `Сигналите му (${u.signals})`),
      u.id !== st.me.itemId ? el('button', { type: 'button', class: `btn ${u.blocked ? 'primary' : 'bad'}`, onclick: async () => {
        try { await adminUpdateUser(id, { blocked: !u.blocked }); u.blocked = !u.blocked; toast(u.blocked ? 'Профилът е блокиран.' : 'Профилът е отблокиран.', 'success'); openUser(id); } catch (e) { toast(e.message, 'error'); }
      } }, u.blocked ? 'Отблокирай' : 'Блокирай') : null),
  );
  try {
    const h = await adminUserHistory(id);
    fill(hist, ...(h.history.length ? h.history.map((x) => el('div', { class: 'row2' }, el('span', { class: 'grow' }, x.reason, el('small', { class: 'muted block' }, fmtDate(x.at))),
      el('b', { class: x.points < 0 ? 'bad' : 'ok' }, x.points > 0 ? `+${x.points}` : String(x.points)))) : [el('p', { class: 'muted' }, 'Още няма точки.')]));
    fill(badges, ...h.badges.filter((b) => b.manual).map((b) => el('label', { class: 'switch' }, el('span', {}, el('strong', {}, b.name)),
      el('input', { type: 'checkbox', checked: b.given ? true : null, onchange: async (e) => {
        try { await adminUserBadge(id, b.id, e.target.checked); toast('Значката е обновена.', 'success'); } catch (err) { toast(err.message, 'error'); e.target.checked = !e.target.checked; }
      } }))));
  } catch (e) { fill(hist, el('p', { class: 'error' }, e.message)); }
}

/* ---------- Stats ---------- */

function inPeriod(iso, days) { return !days || Date.parse(iso) >= Date.now() - days * 864e5; }
function renderStats() {
  const days = Number($('#stats-period').value);
  const all = st.signals;
  const cur = all.filter((s) => inPeriod(s.created, days));
  const prev = days ? all.filter((s) => { const t = Date.parse(s.created); return t < Date.now() - days * 864e5 && t >= Date.now() - 2 * days * 864e5; }) : [];
  const whenOf = (s, test) => (s.log || []).find((e, i) => i > 0 && test(e.s))?.at;
  const firstReaction = cur.map((s) => { const at = whenOf(s, () => true); return at ? (Date.parse(at) - Date.parse(s.created)) / 36e5 : null; }).filter((h) => h !== null && h >= 0);
  const resolvedIn = all.filter((s) => s.status === 'Решен' && inPeriod(whenOf(s, (x) => x === 'Решен') || s.modified, days));
  const resolveDays = (list) => list.map((s) => { const at = whenOf(s, (x) => x === 'Решен'); return at ? (Date.parse(at) - Date.parse(s.created)) / 864e5 : null; }).filter((d) => d !== null && d >= 0);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const fr = avg(firstReaction);
  const rd = avg(resolveDays(resolvedIn));
  const change = prev.length ? Math.round(((cur.length - prev.length) / prev.length) * 100) : null;

  const weeks = Array.from({ length: 8 }, (_, i) => {
    const end = Date.now() - (7 - i) * 7 * 864e5;
    const start = end - 7 * 864e5;
    return { label: new Date(start).toLocaleDateString('bg-BG', { day: 'numeric', month: 'short' }), n: all.filter((s) => { const t = Date.parse(s.created); return t >= start && t < end; }).length };
  });
  const maxW = Math.max(1, ...weeks.map((w) => w.n));
  const cats = catalog.categories.map((c) => ({ name: c.name, d: avg(resolveDays(all.filter((s) => s.category === c.name && s.status === 'Решен'))), n: all.filter((s) => s.category === c.name).length }))
    .filter((c) => c.n).sort((a, b) => (b.d ?? -1) - (a.d ?? -1));
  const maxD = Math.max(1, ...cats.map((c) => c.d || 0));
  const sets = catalog.settlements.map((v) => [v, cur.filter((s) => s.settlement === v).length]).sort((a, b) => b[1] - a[1]);
  const maxS = Math.max(1, ...sets.map((x) => x[1]));
  const kpi = (val, label, cls = '') => el('div', { class: 'card kpi' }, el('b', { class: cls }, val), el('small', { class: 'muted' }, label));

  fill($('#stats-body'), 
    el('div', { class: 'kpis' },
      kpi(String(cur.length), `нови сигнала${change !== null ? ` · ${change >= 0 ? '+' : ''}${change}% спрямо предишния период` : ''}`),
      kpi(String(resolvedIn.length), 'решени', 'ok'),
      kpi(fr === null ? '–' : fr < 48 ? `${Math.round(fr)} ч` : `${Math.round(fr / 24)} дни`, 'средно до първа реакция'),
      kpi(rd === null ? '–' : `${Math.round(rd)} дни`, 'средно до решаване', 'warn')),
    el('div', { class: 'charts' },
      el('section', { class: 'card' }, el('h2', {}, 'Сигнали по седмици'),
        el('div', { class: 'cols', role: 'img', 'aria-label': `Сигнали по седмици: ${weeks.map((w) => `${w.label} ${w.n}`).join(', ')}` },
          weeks.map((w) => el('div', { class: 'col' }, el('strong', {}, String(w.n)), el('i', { style: `height:${Math.round((w.n / maxW) * 130) + 2}px` }), el('small', {}, w.label))))),
      el('section', { class: 'card' }, el('h2', {}, 'Дни до решаване по категория'),
        cats.length ? cats.map((c) => el('div', { class: 'hb' }, el('span', {}, c.name), el('span', { class: 'bar' }, el('i', { style: `width:${c.d ? Math.round((c.d / maxD) * 100) : 0}%` })), el('strong', {}, c.d ? `${Math.round(c.d)} дни` : '–')))
          : el('p', { class: 'muted' }, 'Още няма данни.')),
      el('section', { class: 'card' }, el('h2', {}, 'По населени места'),
        sets.map(([v, n]) => el('div', { class: 'hb' }, el('span', {}, v), el('span', { class: 'bar' }, el('i', { style: `width:${Math.round((n / maxS) * 100)}%` })), el('strong', {}, String(n)))))),
  );
}
$('#stats-period').addEventListener('change', renderStats);
$('#btn-csv').addEventListener('click', () => {
  const days = Number($('#stats-period').value);
  const rows = st.signals.filter((s) => inPeriod(s.created, days));
  const cols = [['№', 'id'], ['Дата', 'created'], ['Заглавие', 'title'], ['Категория', 'category'], ['Подкатегория', 'subcategory'], ['Населено място', 'settlement'], ['Адрес', 'address'],
    ['Статус', 'status'], ['Публикуван', 'isPublic'], ['Потвърждения', 'confirmations'], ['Коментари', 'comments'], ['Подател', 'reporter'], ['Имейл', 'reporterEmail'],
    ['Ширина', 'lat'], ['Дължина', 'lng'], ['Публичен отговор', 'response']];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.map((c) => esc(c[0])).join(';'), ...rows.map((s) => cols.map(([, k]) => esc(k === 'created' ? fmtDateTime(s[k]) : k === 'isPublic' ? (s[k] ? 'да' : 'не') : s[k])).join(';'))].join('\r\n');
  const a = el('a', { href: URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' })), download: `signali-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
});

/* ---------- Templates ---------- */

async function loadTemplates() {
  try { st.templates = await adminTemplates(); } catch { st.templates = []; }
}
function renderTemplates() {
  const editor = (t) => {
    const label = el('input', { value: t.label || '', maxlength: '60', placeholder: 'Име', 'aria-label': 'Име на шаблона' });
    const body = el('textarea', { rows: '3', maxlength: '2000', 'aria-label': 'Текст на шаблона' }, t.body || '');
    return el('div', { class: 'card tpl' }, label, body, el('div', { class: 'row2' },
      t.id ? el('button', { type: 'button', class: 'link bad', onclick: async () => {
        if (!confirm(`Да се изтрие ли шаблонът „${t.label}“?`)) return;
        try { await adminDeleteTemplate(t.id); await loadTemplates(); renderTemplates(); toast('Изтрит.', 'success'); } catch (e) { toast(e.message, 'error'); }
      } }, 'Изтрий') : el('span'),
      el('button', { type: 'button', class: 'btn primary sm', onclick: async () => {
        try { await adminSaveTemplate({ id: t.id || undefined, label: label.value, body: body.value }); await loadTemplates(); renderTemplates(); toast('Запазен.', 'success'); } catch (e) { toast(e.message, 'error'); }
      } }, 'Запази')));
  };
  fill($('#tpl-list'), ...st.templates.map(editor));
  $('#tpl-new').onclick = () => $('#tpl-list').prepend(editor({}));
}

/* ---------- Feedback about the site ---------- */

const FB_TYPE = { bug: ['Грешка', 'bug'], idea: ['Предложение', 'idea'], rating: ['Оценка', 'star'] };
const FB_FILTERS = [['open', 'Нови', (f) => !f.done], ['bug', 'Грешки', (f) => f.type === 'bug'], ['idea', 'Предложения', (f) => f.type === 'idea'],
  ['rating', 'Оценки', (f) => f.type === 'rating'], ['done', 'Прегледани', (f) => f.done], ['all', 'Всички', () => true]];

async function loadFeedback() {
  try { st.feedback = await adminFeedback(); } catch { st.feedback = []; }
}
function renderFeedback() {
  const rated = st.feedback.filter((f) => f.rating);
  $('#fb-avg').textContent = rated.length ? `Средна оценка ${(rated.reduce((a, f) => a + f.rating, 0) / rated.length).toFixed(1)} ★ от ${rated.length}` : '';
  fill($('#fb-tabs'), FB_FILTERS.map(([k, label, test]) => el('button', {
    type: 'button', class: 'op-tab', 'aria-pressed': String(st.fbFilter === k), onclick: () => { st.fbFilter = k; renderFeedback(); },
  }, `${label} (${st.feedback.filter(test).length})`)));
  const test = FB_FILTERS.find((f) => f[0] === st.fbFilter)[2];
  const items = st.feedback.filter(test);
  const act = async (fn, okText) => { try { await fn(); await loadFeedback(); renderFeedback(); renderNav(); toast(okText, 'success'); } catch (e) { toast(e.message, 'error'); } };
  fill($('#fb-list'), items.length ? items.map((f) => {
    const [label, ic] = FB_TYPE[f.type] || ['Друго', 'chat'];
    return el('article', { class: `card fb-item${f.done ? ' done' : ''}` },
      el('div', { class: 'row2' },
        el('span', { class: `fb-kind ${f.type}` }, icon(ic, { size: 16 }), label, f.rating ? el('b', { class: 'fb-rate' }, '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating)) : null),
        el('small', { class: 'muted' }, fmtDateTime(f.at))),
      f.text ? el('p', { class: 'fb-text' }, f.text) : el('p', { class: 'muted' }, 'Без текст.'),
      el('div', { class: 'row2' },
        el('small', { class: 'muted' }, f.contact ? (f.contact.includes('@') && !f.contact.includes(' ') ? el('a', { href: `mailto:${f.contact}` }, f.contact) : f.contact) : 'Анонимно'),
        el('span', { class: 'fb-actions' },
          el('button', { type: 'button', class: 'link bad', onclick: () => confirm('Да се изтрие ли записът?') && act(() => adminDeleteFeedback(f.id), 'Изтрит.') }, 'Изтрий'),
          el('button', { type: 'button', class: `btn ${f.done ? 'ghost' : 'primary'} sm`, onclick: () => act(() => adminUpdateFeedback(f.id, !f.done), f.done ? 'Върнат в нови.' : 'Отбелязан като прегледан.') },
            f.done ? 'Върни в нови' : 'Прегледано'))));
  }) : el('p', { class: 'muted empty' }, 'Няма записи.'));
}

/* ---------- GDPR requests (administrators) ---------- */

async function loadGdpr() {
  try { st.gdpr = await adminGdpr(); } catch { st.gdpr = null; }
}
const daysLeft = (iso) => Math.ceil((Date.parse(iso) - Date.now()) / 864e5);
const download = (name, text, type) => {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
};

function renderGdpr() {
  const g = st.gdpr;
  if (!g) return fill($('#gdpr-list'), el('p', { class: 'muted empty' }, 'Заявките не можаха да се заредят.'));
  const STATUS_CLS = { new: 'bad', progress: 'warn', done: 'ok', rejected: '' };
  const open = g.requests.filter((r) => !r.closed);
  $('#gdpr-sub').textContent = `${open.length} отворени · ${g.requests.length} общо`;
  fill($('#gdpr-list'), g.requests.length ? g.requests.map((r) => {
    const left = daysLeft(r.due);
    const expanded = st.gdprOpen === r.id;
    const head = el('button', { type: 'button', class: 'gd-head', 'aria-expanded': String(expanded), onclick: () => { st.gdprOpen = expanded ? null : r.id; renderGdpr(); } },
      el('span', { class: 'grow' }, el('strong', {}, `№ ${r.id} · ${r.typeLabel}`), el('br'),
        el('small', { class: 'muted' }, `${r.name} · ${r.email} · ${fmtDateTime(r.created)}`)),
      el('span', { class: `gd-st ${STATUS_CLS[r.status] || ''}` }, g.statuses[r.status] || r.status),
      !r.closed ? el('span', { class: `gd-due${left <= 5 ? ' late' : ''}` }, left >= 0 ? `${left} дни` : `просрочена ${-left} дни`) : null);
    if (!expanded) return el('article', { class: `card gd-item${r.closed ? ' done' : ''}` }, head);

    const status = el('select', {}, Object.entries(g.statuses).map(([k, v]) => el('option', { value: k, selected: k === r.status ? true : null }, v)));
    const response = el('textarea', { rows: '5', maxlength: '5000', placeholder: 'Отговор до лицето (ще бъде изпратен на имейла му)' }, r.response || '');
    const attach = el('input', { type: 'checkbox', checked: ['access', 'portability'].includes(r.type) ? true : null });
    const reportBox = el('div', { class: 'gd-report' });
    const act = async (changes, msg) => {
      try { await adminGdprUpdate(r.id, changes); await loadGdpr(); renderGdpr(); renderNav(); toast(msg, 'success'); } catch (e) { toast(e.message, 'error'); }
    };
    return el('article', { class: `card gd-item open${r.closed ? ' done' : ''}` }, head,
      el('div', { class: 'gd-meta' },
        el('span', {}, r.verified ? '✔ Подадена от профила (самоличността е потвърдена с вход)' : '⚠ Подадена без вход – справка се изпраща само на имейла на профила'),
        r.userId ? el('span', { class: 'muted' }, `Профил № ${r.userId}`) : null),
      r.details ? el('p', { class: 'fb-text' }, r.details) : el('p', { class: 'muted' }, 'Без подробности.'),
      el('div', { class: 'row2' },
        el('button', { type: 'button', class: 'btn ghost sm', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            const { report, text } = await adminGdprReport(r.id);
            fill(reportBox,
              el('div', { class: 'row2' }, el('strong', {}, report.account ? `Профил № ${report.account.id}: ${report.signals.length} сигнала, ${report.comments.length} коментара` : 'Няма профил с този имейл'),
                el('span', {},
                  el('button', { type: 'button', class: 'link', onclick: () => download(`gdpr-${r.id}.txt`, text, 'text/plain;charset=utf-8') }, 'Изтегли .txt'), ' · ',
                  el('button', { type: 'button', class: 'link', onclick: () => download(`gdpr-${r.id}.json`, JSON.stringify(report, null, 2), 'application/json') }, 'Изтегли .json'))),
              el('pre', { class: 'gd-pre' }, text));
          } catch (ex) { toast(ex.message, 'error'); } finally { e.currentTarget.disabled = false; }
        } }, icon('download', { size: 16 }), ' Справка: какви данни имаме'),
        r.type === 'erase' && r.userId ? el('small', { class: 'muted' }, 'Изтриване: „Потребители“ → профилът → „Изтрий“.') : null),
      reportBox,
      el('label', { class: 'fld' }, el('span', {}, 'Статус'), status),
      el('label', { class: 'fld' }, el('span', {}, 'Отговор'), response),
      el('label', { class: 'check' }, attach, el('span', {}, 'Приложи справката с данните (само ако имейлът съвпада с профила)')),
      el('div', { class: 'row2' },
        el('button', { type: 'button', class: 'btn ghost', onclick: () => act({ status: status.value, response: response.value }, 'Запазено.') }, 'Запази'),
        el('button', { type: 'button', class: 'btn primary', onclick: () => {
          if (!confirm(`Да се изпрати ли отговорът на ${r.email}?`)) return;
          act({ status: status.value, response: response.value, send: true, attachReport: attach.checked }, 'Отговорът е изпратен.');
        } }, icon('send', { size: 16 }), ' Изпрати отговора')),
      r.log.length ? el('details', {}, el('summary', {}, `История (${r.log.length})`),
        el('ul', { class: 'gd-log' }, r.log.map((l) => el('li', {}, `${fmtDateTime(l.at)} · ${g.statuses[l.s] || l.s} · ${l.by}${l.note ? ` – ${l.note}` : ''}`)))) : null);
  }) : el('p', { class: 'muted empty' }, 'Няма заявки.'));
}

/* ---------- Start ---------- */

async function loadSignals() {
  st.signals = await adminSignals();
  dupeCache.clear();
}

(async () => {
  const { user } = await initAuth();
  const gate = (text) => {
    $('#gate').hidden = false;
    $('.op-side').hidden = true;
    if (text) $('#gate-text').textContent = text;
    $('#gate-login').hidden = Boolean(user);
    $('#gate-login').addEventListener('click', () => sessionStorage.setItem('afterLoginUrl', '/operator.html'));
  };
  if (!user) return gate();
  if (!['operator', 'admin'].includes(user.role)) return gate(`Профилът ${user.email || user.name} няма права на оператор. Администратор трябва да ви даде роля „Оператор“.`);
  st.me = { ...user, itemId: null };
  try {
    await Promise.all([loadSignals(), loadTemplates(), loadFeedback(), isAdmin() ? loadGdpr() : null]);
  } catch (e) {
    return gate(e.message);
  }
  // Own account id (for "cannot edit yourself" in the users table).
  if (isAdmin()) adminUsers().then((us) => { st.users = us; const mine = us.find((u) => u.email === user.email && u.provider === user.provider); st.me.itemId = mine?.id ?? null; }).catch(() => {});
  if (!matchMedia('(min-width: 900px)').matches) $('#op-keys').hidden = true;
  show('signals');
})();
