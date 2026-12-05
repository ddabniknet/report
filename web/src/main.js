// Public site: one page, several full-screen views switched by the URL hash (no pop-up windows),
// a bottom menu on phones and a top bar on larger screens.
//   #/        map            #/list   all signals     #/new   new signal
//   #/s/12    signal 12      #/rank   ranking         #/me    profile, level, badges, own signals
//   #/login   sign in / register
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import {
  addComment, createSignal, deleteMe, fetchActivity, fetchMySignals, fetchProfile, fetchPublicSignals,
  fetchRanking, fetchUser, photoUrl, toggleConfirm, toggleFollow, updateMe,
} from './api.js';
import { siteFooter } from './brand.js';
import { currentUser, initAuth, logout } from './auth.js';
import { apiReady, catalog, categoryByName } from './config.js';
import { initLogin, showLogin } from './login.js';
import { initFeedback, showFeedback } from './feedback.js';
import { initGdpr, showGdpr } from './gdpr.js';
import { prepareJpeg } from './photos.js';
import {
  $, $$, ago, categoryIcon, distance, el, fmtDate, fmtDateTime, fmtDistance, icon, initials, LEVEL_NAMES, levelChip,
  markerIcon, STATUS_DOT, statusBadge, tiles, toast, fill } from './ui.js';

const CENTER = [43.4, 24.43];
const SHORT = Object.fromEntries(catalog.categories.map((c) => [c.id, c.short || c.name]));
const LEVEL_MIN = [0, 0, 50, 120, 250, 400, 600, 900, 1300, 2000, 3000];
const BADGE_ICON = { first: 'flag', photo: 'camera', resolved10: 'check', night: 'moon', villages: 'map', confirm50: 'thumb', year: 'clock', ambassador: 'trophy', helper: 'users', hero: 'star' };
const inSeason = (c) => !c.months || c.months.includes(new Date().getMonth() + 1);
const state = { signals: [], boundary: null, mapCat: '', listCat: '', here: null, profile: null, loaded: false };
const desktop = () => matchMedia('(min-width: 900px)').matches;

/* ---------- Static icons ---------- */
for (const n of $$('[data-icon]')) n.append(icon(n.dataset.icon, { size: n.classList.contains('plus') ? 26 : 24 }));
for (const n of $$('[data-back]')) n.append(icon('back'));
$('#btn-near').append(icon('locate'));
$('#ic-camera').append(icon('camera'));
$('#ic-gallery').append(icon('image'));
$('#q-map').before(icon('search', { size: 20 }));
$('#q-list').before(icon('search', { size: 20 }));

/* ---------- Router ---------- */

const LEGACY = [[/^#signal-(\d+)$/, (m) => `#/s/${m[1]}`], [/^#moite$/, () => '#/me'], [/^#nov$/, () => '#/new']];
function parseHash(hash) {
  for (const [re, to] of LEGACY) { const m = hash.match(re); if (m) { history.replaceState(null, '', to(m)); hash = to(m); } }
  const m = hash.match(/^#\/s\/(\d+)$/);
  if (m) return { view: 'signal', id: Number(m[1]) };
  const u = hash.match(/^#\/u\/(\d+)$/);
  if (u) return { view: 'user', id: Number(u[1]) };
  const v = (hash.match(/^#\/(list|new|rank|me|login|feedback|gdpr)$/) || [])[1];
  return { view: v || 'map' };
}
let navCount = 0;
let current = null;
async function route() {
  const r = parseHash(location.hash);
  if ((r.view === 'new' || r.view === 'me') && !currentUser()) {
    if (!apiReady) return toast('Системата все още се настройва.');
    sessionStorage.setItem('afterLogin', location.hash);
    return location.replace('#/login');
  }
  navCount++;
  if (current === 'new' && r.view !== 'new') stopGps();
  current = r.view;
  for (const v of $$('.view')) v.hidden = v.dataset.view !== r.view;
  for (const a of $$('[data-nav]')) a.toggleAttribute('aria-current', a.dataset.nav === r.view);
  document.body.dataset.view = r.view;
  if (r.view !== 'map') window.scrollTo(0, 0);
  if (r.view === 'map') enterMap();
  else if (r.view === 'list') renderList();
  else if (r.view === 'new') enterNew();
  else if (r.view === 'signal') renderSignal(r.id);
  else if (r.view === 'rank') renderRank();
  else if (r.view === 'me') renderMe();
  else if (r.view === 'login') showLogin();
  else if (r.view === 'feedback') showFeedback();
  else if (r.view === 'user') renderUser(r.id);
  else if (r.view === 'gdpr') showGdpr();
}
window.addEventListener('hashchange', (e) => { if (location.hash === '#/feedback') sessionStorage.setItem('fbFrom', new URL(e.oldURL).hash || '#/'); });
window.addEventListener('hashchange', route);
// Publisher, social channels and data controller (the profile view adds its own after each render).
for (const sel of ['#v-list', '#v-rank', '#v-login', '#v-feedback', '#v-gdpr', '.map-aside']) $(sel).append(siteFooter());
initFeedback();
initGdpr();
document.addEventListener('click', (e) => {
  const back = e.target.closest('[data-back]');
  if (back && navCount > 1) { e.preventDefault(); history.back(); }
});

/* ---------- Data ---------- */

const DONE = new Set(['Решен', 'Отхвърлен']);
function avgResolveDays(list) {
  const days = list.filter((s) => s.status === 'Решен').map((s) => {
    const end = [...(s.log || [])].reverse().find((e) => e.s === 'Решен')?.at;
    return end ? (Date.parse(end) - Date.parse(s.created)) / 864e5 : null;
  }).filter((d) => d !== null && d >= 0);
  return days.length ? Math.max(1, Math.round(days.reduce((a, b) => a + b, 0) / days.length)) : null;
}
function statsTiles() {
  const s = state.signals;
  const avg = avgResolveDays(s);
  return [
    el('div', { class: 'stat' }, el('b', {}, String(s.length)), el('small', {}, 'сигнала')),
    el('div', { class: 'stat' }, el('b', { class: 'ok' }, String(s.filter((x) => x.status === 'Решен').length)), el('small', {}, 'решени')),
    el('div', { class: 'stat' }, el('b', { class: 'warn' }, avg ? `${avg} ${avg === 1 ? 'ден' : 'дни'}` : '–'), el('small', {}, 'ср. решаване')),
  ];
}
const matches = (s, cat, q) => (!cat || s.category === cat)
  && (!q || `${s.id} ${s.title} ${s.description} ${s.address} ${s.settlement}`.toLowerCase().includes(q));

function chips(container, getCat, setCat) {
  const all = [['', 'Всички'], ...catalog.categories.filter((c) => inSeason(c) || state.signals.some((s) => s.category === c.name)).map((c) => [c.name, SHORT[c.id] || c.name])];
  fill(container, ...all.map(([value, label]) => el('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(getCat() === value),
    onclick: () => { setCat(value); for (const b of container.children) b.setAttribute('aria-pressed', String(b === container.children[all.findIndex((x) => x[0] === value)])); },
  }, label)));
}

function thumb(s, size = 64) {
  return s.photos
    ? el('img', { class: 'th', src: photoUrl(s.id, 1), alt: '', loading: 'lazy', width: size, height: size })
    : el('span', { class: 'th ico', style: `--c:${categoryByName[s.category]?.color || '#6b7378'}` }, icon(categoryIcon(s.category), { size: 26 }));
}
function card(s, { onclick, href } = {}) {
  const dist = state.here ? distance(state.here, s) : null;
  const inner = [
    thumb(s),
    el('span', { class: 'main' },
      el('strong', {}, s.title),
      el('small', { class: 'muted' }, [s.settlement, dist !== null ? fmtDistance(dist) : ago(s.created)].filter(Boolean).join(' · ')),
      el('span', { class: 'meta' }, statusBadge(s.status), s.urgent ? el('span', { class: 'st urgent' }, 'Спешно') : null,
        s.confirmations ? el('small', { class: 'muted' }, `+${s.confirmations} потвърдиха`) : null,
        s.comments ? el('small', { class: 'muted' }, `${s.comments} коментара`) : null)),
  ];
  return el('li', {}, href ? el('a', { class: 'card', href }, inner) : el('button', { type: 'button', class: 'card', onclick }, inner));
}

/* ---------- Map ---------- */

let map = null;
let markers = null;
let hereMarker = null;
function initMap() {
  map = L.map('map', { zoomControl: false }).setView(CENTER, 12);
  L.control.zoom({ position: 'topright' }).addTo(map);
  tiles().addTo(map);
  markers = L.layerGroup().addTo(map);
  map.on('click', () => closeMapCard());
  fetch('/data/obshtina.geojson').then((r) => r.json()).then((g) => {
    state.boundary = g;
    const layer = L.geoJSON(g, { style: { color: '#13221B', weight: 2, fillColor: '#17744A', fillOpacity: 0.04, dashArray: '6 6' }, interactive: false }).addTo(map);
    state.bounds = layer.getBounds();
    fitMunicipality();
  }).catch(() => {});
  chips($('#chips-map'), () => state.mapCat, (v) => { state.mapCat = v; renderMap(); });
  $('#q-map').addEventListener('input', renderMap);
  $('#btn-near').addEventListener('click', locateMe);
  initSheet();
}

/* Phones: the search bar sits over the top of the map and the sheet over the bottom; keep the map's content in the gap. */
const isPhone = () => !matchMedia('(min-width: 900px)').matches;
function overlays() {
  if (!isPhone()) return { top: 0, bottom: 0 };
  const top = $('.map-aside').getBoundingClientRect().height;
  const card = $('#map-card');
  const bottom = !card.hidden ? card.getBoundingClientRect().height + 12 : $('#sheet').getBoundingClientRect().height;
  return { top, bottom };
}
function fitMunicipality() {
  if (!state.bounds || !$('#map').offsetHeight) return;
  state.fitted = true;
  const o = overlays();
  map.fitBounds(state.bounds, { paddingTopLeft: [16, o.top + 8], paddingBottomRight: [16, o.bottom + 8] });
}
function syncSheet() {
  const h = $('#sheet').getBoundingClientRect().height;
  $('#v-map').style.setProperty('--sheet-h', `${Math.round(h)}px`);
}
function setSheet(open) {
  $('#sheet').classList.toggle('min', !open);
  $('#sheet-toggle').setAttribute('aria-expanded', String(open));
  syncSheet();
}
function initSheet() {
  const sheet = $('#sheet');
  // Short phones start with the list folded so the map gets the room.
  setSheet(window.innerHeight >= 760);
  const toggle = () => setSheet(sheet.classList.contains('min'));
  $('#sheet-toggle').addEventListener('click', toggle);
  $('#sheet-title').addEventListener('click', toggle);
  let y0 = null;
  sheet.addEventListener('touchstart', (e) => { y0 = e.target.closest('.carousel') ? null : e.touches[0].clientY; }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    if (y0 === null) return;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dy) > 30) setSheet(dy < 0);
    y0 = null;
  });
  new ResizeObserver(syncSheet).observe(sheet);
}
function enterMap() {
  if (!map) initMap();
  setTimeout(() => { map.invalidateSize(); syncSheet(); if (!state.fitted) fitMunicipality(); }, 30);
  renderMap();
}
function renderMap() {
  if (!map) return;
  const q = $('#q-map').value.trim().toLowerCase();
  const list = state.signals.filter((s) => matches(s, state.mapCat, q));
  markers.clearLayers();
  for (const s of list) {
    L.marker([s.lat, s.lng], { icon: markerIcon(s), title: s.title, keyboard: true })
      .on('click', (e) => { L.DomEvent.stopPropagation(e); openMapCard(s); })
      .addTo(markers);
  }
  fill($('#stats'), ...statsTiles());
  fill($('#stats-m'), ...statsTiles());
  const sorted = state.here
    ? [...list].sort((a, b) => distance(state.here, a) - distance(state.here, b))
    : list;
  const near = state.here ? sorted.filter((s) => distance(state.here, s) < 3000) : [];
  $('#sheet-title').textContent = state.here ? `Около вас · ${near.length}` : (q || state.mapCat ? `Намерени · ${list.length}` : 'Последни сигнали');
  const items = (state.here && near.length ? near : sorted).slice(0, 12);
  fill($('#carousel'), ...(items.length ? items.map((s) => card(s, { onclick: () => openMapCard(s) }).firstChild)
    : [el('p', { class: 'muted empty' }, state.loaded ? (state.signals.length ? 'Няма сигнали по този филтър.' : 'Все още няма публикувани сигнали. Бъдете първи!') : 'Зареждане…')]));
  fill($('#aside-list'), ...(sorted.length ? sorted.slice(0, 60).map((s) => card(s, { onclick: () => openMapCard(s) }))
    : [el('li', { class: 'muted empty' }, state.loaded ? 'Няма сигнали по този филтър.' : 'Зареждане…')]));
}
function openMapCard(s) {
  const c = $('#map-card');
  fill(c, 
    el('button', { type: 'button', class: 'round close', 'aria-label': 'Затвори', onclick: closeMapCard }, icon('x', { size: 18 })),
    s.photos ? el('img', { class: 'hero', src: photoUrl(s.id, 1), alt: '' }) : null,
    el('div', { class: 'body' },
      el('span', { class: 'meta' }, statusBadge(s.status), el('small', { class: 'muted' }, `${s.settlement} · ${ago(s.created)}`)),
      el('strong', { class: 'title' }, s.title),
      s.response ? el('p', { class: 'muted clamp' }, s.response) : el('p', { class: 'muted clamp' }, s.description),
      el('div', { class: 'row2' },
        el('a', { class: 'btn primary', href: `#/s/${s.id}` }, 'Подробности'),
        s.confirmations ? el('span', { class: 'muted' }, `+${s.confirmations} потвърдиха`) : null)));
  c.hidden = false;
  document.body.classList.add('card-open');
  panToPin(s);
  const img = c.querySelector('img.hero');
  if (img && !img.complete) img.addEventListener('load', () => { if (!c.hidden) panToPin(s); }, { once: true });
}
/** Centres the pin in the part of the map that the search bar and the card leave visible. */
function panToPin(s) {
  const o = overlays();
  const size = map.getSize();
  const shift = size.y / 2 - (o.top + (size.y - o.bottom)) / 2;
  map.panTo(map.unproject(map.project([s.lat, s.lng], map.getZoom()).add([0, shift]), map.getZoom()), { animate: true });
}
function closeMapCard() {
  $('#map-card').hidden = true;
  document.body.classList.remove('card-open');
}
function locateMe() {
  if (!navigator.geolocation) return toast('Устройството не поддържа местоположение.', 'error');
  toast('Определяне на местоположението…');
  navigator.geolocation.getCurrentPosition((pos) => {
    state.here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    hereMarker?.remove();
    hereMarker = L.circleMarker([state.here.lat, state.here.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2B5FD9', fillOpacity: 1 }).addTo(map);
    map.setView([state.here.lat, state.here.lng], 15);
    renderMap();
    if (current === 'list') renderList();
  }, () => toast('Местоположението не е разрешено.', 'error'), { enableHighAccuracy: true, timeout: 15000 });
}

/* ---------- List ---------- */

let listInit = false;
function renderList() {
  if (!listInit) {
    listInit = true;
    for (const v of catalog.settlements) $('#f-settlement').append(el('option', { value: v }, v));
    for (const s of catalog.statuses) $('#f-status').append(el('option', { value: s.name }, s.name));
    chips($('#chips-list'), () => state.listCat, (v) => { state.listCat = v; renderList(); });
    for (const id of ['#f-settlement', '#f-status']) $(id).addEventListener('change', renderList);
    $('#q-list').addEventListener('input', renderList);
    $('#f-sort').addEventListener('change', () => {
      if ($('#f-sort').value === 'near' && !state.here) {
        if (!map) initMap();
        locateMe();
      }
      renderList();
    });
  }
  const q = $('#q-list').value.trim().toLowerCase();
  const set = $('#f-settlement').value;
  const st = $('#f-status').value;
  let list = state.signals.filter((s) => matches(s, state.listCat, q) && (!set || s.settlement === set) && (!st || s.status === st));
  const sort = $('#f-sort').value;
  if (sort === 'top') list = [...list].sort((a, b) => b.confirmations - a.confirmations || b.id - a.id);
  if (sort === 'near' && state.here) list = [...list].sort((a, b) => distance(state.here, a) - distance(state.here, b));
  $('#list-count').textContent = `${list.length} от ${state.signals.length}`;
  fill($('#list'), ...(list.length ? list.map((s) => card(s, { href: `#/s/${s.id}` }))
    : [el('li', { class: 'muted empty' }, state.loaded ? 'Няма сигнали по тези филтри.' : 'Зареждане…')]));
}

/* ---------- Signal detail ---------- */

let miniMap = null;
async function renderSignal(id) {
  const view = $('#v-signal');
  let s = state.signals.find((x) => x.id === id);
  if (!s && !state.loaded) { fill(view, el('p', { class: 'muted empty' }, 'Зареждане…')); await signalsReady; s = state.signals.find((x) => x.id === id); }
  if (current !== 'signal') return;
  if (!s) {
    fill(view, el('header', { class: 'page-head' }, el('a', { class: 'round', href: '#/', 'data-back': '', 'aria-label': 'Назад' }, icon('back')), el('h1', {}, `Сигнал № ${id}`)),
      el('div', { class: 'card' }, el('p', {}, 'Сигналът не е намерен или още не е публикуван. Вашите сигнали, които чакат преглед, са в „Профил“.'), el('a', { class: 'btn ghost', href: '#/me' }, 'Към профила')));
    return;
  }
  const user = currentUser();
  const share = () => {
    const url = `${location.origin}/#/s/${s.id}`;
    if (navigator.share) navigator.share({ title: s.title, url }).catch(() => {});
    else navigator.clipboard?.writeText(url).then(() => toast('Връзката е копирана.', 'success'));
  };
  const photos = Array.from({ length: s.photos }, (_, i) => el('a', { href: photoUrl(s.id, i + 1), target: '_blank', rel: 'noopener' },
    el('img', { src: photoUrl(s.id, i + 1), alt: `Снимка ${i + 1} към сигнала`, loading: i ? 'lazy' : 'eager' })));
  const confirmBtn = el('button', { type: 'button', class: 'btn primary grow', disabled: true }, icon('thumb'), el('span', {}, `И аз го виждам · ${s.confirmations}`));
  const followBtn = el('button', { type: 'button', class: 'btn ghost', disabled: true }, icon('bell'), el('span', {}, 'Следвай'));
  const comments = el('div', { class: 'comments' }, el('p', { class: 'muted' }, 'Зареждане…'));
  const commentForm = user
    ? el('form', { class: 'comment-form' },
      el('label', { class: 'sr', for: 'c-text' }, 'Коментар'),
      el('input', { id: 'c-text', name: 'text', maxlength: '1000', placeholder: 'Напишете коментар…', autocomplete: 'off' }),
      el('button', { type: 'submit', class: 'round dark', 'aria-label': 'Изпрати' }, icon('send', { size: 20 })))
    : el('a', { class: 'btn ghost', href: '#/login', onclick: () => sessionStorage.setItem('afterLogin', `#/s/${s.id}`) }, 'Влезте, за да коментирате');

  const steps = catalog.statuses.filter((x) => x.name !== 'Отхвърлен' || s.status === 'Отхвърлен');
  const curIdx = steps.findIndex((x) => x.name === s.status);
  const when = (name) => [...(s.log || [])].reverse().find((e) => e.s === name)?.at;

  fill(view, 
    el('div', { class: 'hero-photos' + (photos.length ? '' : ' empty'), style: `--c:${categoryByName[s.category]?.color || '#6b7378'}` },
      photos.length ? el('div', { class: 'strip' }, photos) : icon(categoryIcon(s.category), { size: 56 }),
      el('a', { class: 'round light back', href: '#/', 'data-back': '', 'aria-label': 'Назад' }, icon('back')),
      el('button', { type: 'button', class: 'round light share', 'aria-label': 'Сподели', onclick: share }, icon('share')),
      photos.length > 1 ? el('span', { class: 'count' }, `${photos.length} снимки`) : null),
    el('section', { class: 'card lift' },
      el('div', { class: 'meta' }, statusBadge(s.status), s.urgent ? el('span', { class: 'st urgent' }, 'Спешно') : null,
        el('span', { class: 'st soft' }, SHORT[categoryByName[s.category]?.id] || s.category), s.subcategory ? el('span', { class: 'st soft' }, s.subcategory) : null, el('span', { class: 'st soft' }, `№ ${s.id}`)),
      el('h1', { class: 'title' }, s.title),
      el('p', { class: 'desc' }, s.description),
      el('div', { class: 'who' },
        el('span', { class: 'avatar sm' }, s.reporter ? initials(s.reporter) : icon('user', { size: 16 })),
        el('span', {}, s.reporterId ? el('a', { class: 'plain-link', href: `#/u/${s.reporterId}` }, el('strong', {}, s.reporter)) : el('strong', {}, s.reporter || 'Анонимен съсед'), ' ', levelChip(s.reporterLevel), el('br'),
          el('small', { class: 'muted' }, `${ago(s.created)} · ${s.settlement}`)))),
    el('div', { class: 'actions' }, confirmBtn, followBtn),
    el('section', { class: 'card' },
      el('h2', {}, 'Какво стана досега'),
      el('ol', { class: 'timeline' }, steps.map((x, i) => el('li', { class: i < curIdx ? 'done' : i === curIdx ? 'now' : '', style: `--c:${STATUS_DOT[x.name]}` },
        el('strong', {}, x.name === 'Нов' ? 'Подаден' : x.name), when(x.name) ? el('small', { class: 'muted' }, fmtDateTime(when(x.name))) : null))),
      s.response ? el('div', { class: 'response' }, el('strong', {}, 'Отговор от Д.Дъбник.НЕТ'), el('p', {}, s.response)) : null,
      categoryByName[s.category]?.owner ? el('small', { class: 'muted' }, `Отговорна институция: ${categoryByName[s.category].owner}`) : null),
    el('section', { class: 'card' },
      el('h2', {}, 'Място'),
      el('div', { id: 'mini-map', class: 'mini-map' }),
      el('div', { class: 'row2' },
        el('span', {}, [s.address || s.settlement, s.accuracy != null ? `±${s.accuracy} м` : null].filter(Boolean).join(' · ')),
        el('a', { class: 'link', href: `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`, target: '_blank', rel: 'noopener' }, icon('nav', { size: 18 }), ' Навигация'))),
    el('section', { class: 'card', id: 'comments-card' }, el('h2', { id: 'comments-title' }, `Коментари · ${s.comments}`), comments, commentForm),
  );
  miniMap?.remove();
  miniMap = L.map('mini-map', { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, keyboard: false })
    .setView([s.lat, s.lng], 16);
  tiles().addTo(miniMap);
  L.marker([s.lat, s.lng], { icon: markerIcon(s, { big: true }), keyboard: false }).addTo(miniMap);
  setTimeout(() => miniMap.invalidateSize(), 60);

  const needLogin = () => { sessionStorage.setItem('afterLogin', `#/s/${s.id}`); location.hash = '#/login'; };
  let act;
  try { act = await fetchActivity(s.id); } catch { act = null; }
  if (current !== 'signal') return;
  if (!act) { $('#comments-card').hidden = true; confirmBtn.hidden = true; followBtn.hidden = true; return; }
  const paint = () => {
    fill(confirmBtn, icon(act.mine.confirmed ? 'check' : 'thumb'), el('span', {}, `${act.mine.confirmed ? 'Потвърдихте' : 'И аз го виждам'} · ${act.confirmations}`));
    confirmBtn.classList.toggle('on', act.mine.confirmed);
    fill(followBtn, icon('bell'), el('span', {}, act.mine.following ? 'Следвате' : 'Следвай'));
    followBtn.classList.toggle('on', act.mine.following);
  };
  if (act.mine.own) {
    fill(confirmBtn, icon('star'), el('span', {}, `Ваш сигнал · ${act.confirmations} потвърдиха`));
    followBtn.hidden = true;
  } else {
    paint();
    confirmBtn.disabled = false;
    followBtn.disabled = false;
    confirmBtn.onclick = async () => {
      if (!currentUser()) return needLogin();
      confirmBtn.disabled = true;
      try {
        const r = await toggleConfirm(s.id);
        act.mine.confirmed = r.confirmed; act.confirmations = r.confirmations; s.confirmations = r.confirmations;
        paint();
        if (r.confirmed) toast('Благодарим! +2 точки', 'success');
        loadProfile();
      } catch (e) { toast(e.message, 'error'); } finally { confirmBtn.disabled = false; }
    };
    followBtn.onclick = async () => {
      if (!currentUser()) return needLogin();
      followBtn.disabled = true;
      try {
        const r = await toggleFollow(s.id);
        act.mine.following = r.following;
        paint();
        toast(r.following ? 'Ще получавате имейл при промяна на статуса.' : 'Вече не следите сигнала.', 'success');
      } catch (e) { toast(e.message, 'error'); } finally { followBtn.disabled = false; }
    };
  }
  const renderComments = () => {
    $('#comments-title').textContent = `Коментари · ${act.comments.length}`;
    fill(comments, ...(act.comments.length ? act.comments.map((c) => el('div', { class: 'comment' },
      el('span', { class: `avatar sm${c.badge ? ' staff' : ''}` }, initials(c.name)),
      el('div', {}, c.userId ? el('a', { class: 'plain-link', href: `#/u/${c.userId}` }, el('strong', {}, c.name)) : el('strong', {}, c.name), ' ', c.badge ? el('span', { class: 'st ok' }, c.badge) : levelChip(c.level), ' ',
        el('small', { class: 'muted' }, ago(c.created)), el('p', {}, c.text))))
      : [el('p', { class: 'muted' }, 'Още няма коментари.')]));
  };
  renderComments();
  if (user) {
    commentForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = commentForm.elements.text;
      if (input.value.trim().length < 2) return;
      try {
        act.comments.push(await addComment(s.id, input.value));
        input.value = '';
        renderComments();
      } catch (err) { toast(err.message, 'error'); }
    });
  }
}

/* ---------- New signal ---------- */

const form = $('#form-new');
let pickMap = null;
let pickMarker = null;
let accuracyCircle = null;
let picked = null;
let photos = [];
let category = '';
let subcategory = '';
let autoTitle = '';
let watchId = null;
let gpsTimer = null;

for (const v of catalog.settlements) form.elements.settlement.append(el('option', { value: v }, v));
fill($('#cat-grid'), ...catalog.categories.filter(inSeason).map((c) => el('button', {
  type: 'button', class: 'cat', role: 'radio', 'aria-checked': 'false', style: `--c:${c.color}`, title: c.name,
  onclick: (e) => {
    category = c.name;
    for (const b of $$('#cat-grid .cat')) b.setAttribute('aria-checked', String(b === e.currentTarget));
    setSub('');
    renderSubs();
    progress();
  },
}, icon(c.id, { size: 26 }), SHORT[c.id] || c.name)));

/** Step 2b: what exactly (optional), who is responsible, and whether it is urgent. */
function setSub(name) {
  subcategory = name;
  const t = form.elements.title;
  // Pre-fill the title with the subcategory, unless the citizen already wrote their own.
  if (!t.value.trim() || t.value === autoTitle) { t.value = name; autoTitle = name; }
  for (const b of $$('#sub-pick .chip')) b.setAttribute('aria-pressed', String(b.dataset.sub === name));
  const s = categoryByName[category]?.subs?.find((x) => x.name === name);
  $('#sub-urgent').hidden = !s?.urgent;
  progress();
}
function renderSubs() {
  const c = categoryByName[category];
  const box = $('#sub-box');
  box.hidden = !c;
  if (!c) return;
  fill($('#sub-pick'), (c.subs || []).map((s) => el('button', { type: 'button', class: `chip${s.urgent ? ' hot' : ''}`, 'data-sub': s.name, 'aria-pressed': 'false', onclick: () => setSub(subcategory === s.name ? '' : s.name) }, s.name)));
  $('#sub-title').hidden = !c.subs?.length;
  $('#sub-owner').textContent = c.owner ? `Отговаря: ${c.owner}. Редакцията проверява сигнала и го насочва.` : '';
}

function progress() {
  const done = [Boolean(picked && form.elements.settlement.value), Boolean(category),
    form.elements.title.value.trim().length >= 5 && form.elements.description.value.trim().length >= 10, form.elements.consent.checked];
  $('#new-progress').textContent = `${done.filter(Boolean).length} от 4 готови`;
  $$('#new-bars i').forEach((b, i) => b.classList.toggle('on', done[i]));
}
form.addEventListener('input', progress);
form.addEventListener('change', progress);
form.elements.description.addEventListener('input', () => { $('#desc-count').textContent = `${form.elements.description.value.length} / 3000`; });

function inside(lat, lng) {
  if (!state.boundary) return true;
  const geom = state.boundary.features[0].geometry;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const inRing = (ring) => {
    let r = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) r = !r;
    }
    return r;
  };
  return polys.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}
function locStatus(text, kind = '') {
  const s = $('#loc-status');
  fill(s, icon(kind === 'ok' ? 'check' : kind === 'bad' ? 'alert' : 'locate', { size: 20 }), el('span', {}, text));
  s.className = `loc ${kind}`;
}

let geoTimer;
function reverseGeocode(lat, lng) {
  clearTimeout(geoTimer);
  geoTimer = setTimeout(async () => {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=bg&zoom=18&lat=${lat}&lon=${lng}`);
      const a = (await r.json()).address || {};
      const place = [a.village, a.town, a.city, a.hamlet].find(Boolean) || '';
      const match = place && catalog.settlements.find((s) => place.includes(s) || s.includes(place));
      if (match) form.elements.settlement.value = match;
      const street = [a.road, a.house_number].filter(Boolean).join(' ');
      if (street && !form.elements.address.dataset.touched) form.elements.address.value = street;
      progress();
    } catch { /* optional */ }
  }, 600);
}
form.elements.address.addEventListener('input', () => { form.elements.address.dataset.touched = '1'; });

function setPick(lat, lng, accuracy = null, { pan = false } = {}) {
  if (!inside(lat, lng)) {
    locStatus('Тази точка е извън Община Долни Дъбник. Преместете точката върху мястото на проблема.', 'bad');
    return false;
  }
  picked = { lat, lng, accuracy };
  if (pickMarker) pickMarker.setLatLng([lat, lng]);
  else {
    pickMarker = L.marker([lat, lng], { draggable: true, autoPan: true, icon: L.divIcon({ className: '', html: '<div class="pin-drop"></div>', iconSize: [28, 28], iconAnchor: [14, 28] }) })
      .on('dragend', (e) => { stopGps(); const p = e.target.getLatLng(); if (setPick(p.lat, p.lng, null)) locStatus('Мястото е избрано ръчно на картата.', 'ok'); })
      .addTo(pickMap);
  }
  accuracyCircle?.remove();
  accuracyCircle = accuracy ? L.circle([lat, lng], { radius: accuracy, color: '#17744A', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(pickMap) : null;
  if (pan) pickMap.setView([lat, lng], accuracy && accuracy > 200 ? 15 : 18);
  reverseGeocode(lat, lng);
  progress();
  return true;
}
function stopGps() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  clearTimeout(gpsTimer);
}
/** Watches the device position for up to 25 s and keeps the most accurate fix. */
function startGps() {
  stopGps();
  if (!navigator.geolocation) return locStatus('Устройството не поддържа местоположение. Докоснете картата на мястото на проблема.', 'warn');
  if (!window.isSecureContext) return locStatus('Местоположението работи само през https. Докоснете картата на мястото.', 'warn');
  locStatus('Определяне на точното местоположение… Разрешете достъпа, ако браузърът попита.');
  let best = null;
  const started = Date.now();
  watchId = navigator.geolocation.watchPosition((pos) => {
    const { latitude, longitude, accuracy } = pos.coords;
    if (best !== null && accuracy >= best) return;
    best = accuracy;
    if (setPick(latitude, longitude, Math.round(accuracy), { pan: true })) {
      const good = accuracy <= 30;
      locStatus(`GPS · точност ±${Math.round(accuracy)} м.${good ? ' Можете да преместите точката, ако е нужно.' : ' Уточнява се…'}`, good ? 'ok' : 'warn');
      if (good && Date.now() - started > 3000) stopGps();
    }
  }, (err) => {
    stopGps();
    locStatus(err.code === 1
      ? 'Достъпът до местоположението е отказан. Разрешете го от настройките или докоснете картата на мястото.'
      : 'Местоположението не можа да се определи. Докоснете картата на мястото на проблема.', 'warn');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  gpsTimer = setTimeout(stopGps, 25000);
}
$('#use-gps').addEventListener('click', startGps);

function xpHint() {
  const lv = state.profile?.level;
  const gain = 10 + (photos.length ? 5 : 0);
  const left = lv?.next ? lv.next.min - lv.points : null;
  fill($('#xp-hint'), el('b', {}, `+${gain} XP`),
    el('span', {}, `10 за сигнала${photos.length ? ' и 5 за снимката' : ', +5 ако добавите снимка'}. Още 20, когато редакцията го публикува.`
      + (left !== null ? ` До ниво ${lv.next.level} „${lv.next.name}“ ви остават ${left} XP.` : '')));
}

function enterNew() {
  form.elements.showName.checked = state.profile ? state.profile.publicName : localStorage.getItem('signals.showName') === '1';
  $('#show-name-hint').textContent = `Другите ще виждат „${shortName(currentUser()?.name) || 'вашето име'}“ до сигнала.`;
  xpHint();
  progress();
  if (!pickMap) {
    pickMap = L.map('pick-map').setView(map ? map.getCenter() : CENTER, 13);
    tiles().addTo(pickMap);
    const draw = () => state.boundary && L.geoJSON(state.boundary, { style: { color: '#13221B', weight: 2, fillOpacity: 0, dashArray: '6 6' }, interactive: false }).addTo(pickMap);
    if (state.boundary) draw(); else fetch('/data/obshtina.geojson').then((r) => r.json()).then((g) => { state.boundary = g; draw(); }).catch(() => {});
    pickMap.on('click', (e) => { stopGps(); if (setPick(e.latlng.lat, e.latlng.lng, null)) locStatus('Мястото е избрано ръчно на картата.', 'ok'); });
  }
  setTimeout(() => pickMap.invalidateSize(), 60);
  if (!picked) startGps();
}
const shortName = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };

async function addPhotos(e) {
  const files = [...e.target.files].slice(0, catalog.limits.maxPhotos - photos.length);
  e.target.value = '';
  for (const f of files) {
    try { photos.push(await prepareJpeg(f, catalog.limits.maxPhotoBytes)); } catch (err) { toast(`Снимката „${f.name}“ не може да се използва: ${err.message}`, 'error'); }
  }
  renderThumbs();
}
$('#photo-camera').addEventListener('change', addPhotos);
$('#photo-gallery').addEventListener('change', addPhotos);
function renderThumbs() {
  fill($('#thumbs'), ...photos.map((p, i) => el('figure', {},
    el('img', { src: p.preview, alt: `Снимка ${i + 1}` }),
    el('button', { type: 'button', class: 'x', 'aria-label': 'Премахни снимката', onclick: () => { photos.splice(i, 1); renderThumbs(); } }, icon('x', { size: 16 })))));
  $('#photo-btns').hidden = photos.length >= catalog.limits.maxPhotos;
  xpHint();
}
function resetForm() {
  form.reset();
  delete form.elements.address.dataset.touched;
  photos = []; renderThumbs();
  picked = null;
  pickMarker?.remove(); pickMarker = null;
  accuracyCircle?.remove(); accuracyCircle = null;
  category = '';
  subcategory = '';
  autoTitle = '';
  renderSubs();
  $('#sub-urgent').hidden = true;
  for (const b of $$('#cat-grid .cat')) b.setAttribute('aria-checked', 'false');
  $('#form-error').textContent = '';
  $('#desc-count').textContent = '0 / 3000';
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  err.textContent = '';
  const fail = (msg, focus) => { err.textContent = msg; (focus || err).scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  if (!picked) return fail('Отбележете мястото на проблема на картата.', $('#pick-map'));
  if (!form.elements.settlement.value) return fail('Изберете населено място.', form.elements.settlement);
  if (!category) return fail('Изберете какъв е проблемът.', $('#cat-grid'));
  if (form.elements.title.value.trim().length < 5) return fail('Заглавието трябва да е поне 5 знака.', form.elements.title);
  if (form.elements.description.value.trim().length < 10) return fail('Опишете проблема с поне 10 знака.', form.elements.description);
  if (!form.elements.consent.checked) return fail('Необходимо е съгласие с правилата.', form.elements.consent);

  const btn = $('#submit');
  btn.disabled = true;
  btn.textContent = 'Изпращане…';
  try {
    localStorage.setItem('signals.showName', form.elements.showName.checked ? '1' : '0');
    const res = await createSignal({
      title: form.elements.title.value, description: form.elements.description.value,
      category, subcategory, settlement: form.elements.settlement.value,
      address: form.elements.address.value, lat: picked.lat, lng: picked.lng, accuracy: picked.accuracy,
      showName: form.elements.showName.checked, consent: true,
      photos: photos.map(({ type, data }) => ({ type, data })),
    });
    stopGps();
    resetForm();
    toast(`Благодарим! Сигнал № ${res.id} е приет${res.points ? ` · +${res.points} XP` : ''}. Ще бъде публикуван след преглед.`
      + (res.photosFailed ? ` (${res.photosFailed} снимки не се качиха.)` : ''), 'success', 9000);
    location.hash = '#/me';
  } catch (ex) {
    fail(ex.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Изпрати сигнала';
  }
});

/* ---------- Ranking ---------- */

let rankPeriod = 'month';
let rankPlace = '';
for (const b of $$('#rank-period button')) {
  b.addEventListener('click', () => {
    rankPeriod = b.dataset.p;
    for (const x of $$('#rank-period button')) x.setAttribute('aria-pressed', String(x === b));
    renderRank();
  });
}
fill($('#rank-place'), [['', 'Цялата община'], ...catalog.settlements.map((v) => [v, v])].map(([v, label]) => el('button', {
  type: 'button', class: 'chip', 'aria-pressed': String(v === rankPlace), 'data-v': v,
  onclick: () => { rankPlace = v; for (const x of $$('#rank-place .chip')) x.setAttribute('aria-pressed', String(x.dataset.v === v)); renderRank(); },
}, label)));

const PERIOD_TEXT = { week: 'тази седмица', month: 'този месец', year: 'тази година', all: 'за всички времена' };
/** Avatar with the level number in a ring; anonymous citizens get a neutral icon. */
const lvAvatar = (r, cls = 'sm') => el('span', { class: `avatar ${cls} lv-ring l${Math.min(10, r.level || 1)}${r.anonymous ? ' anon' : ''}` },
  r.anonymous ? icon('user', { size: cls === 'sm' ? 18 : 26 }) : initials(r.name), el('i', {}, String(r.level || 1)));

function levelProgress(lv) {
  const cur = LEVEL_MIN[lv.level] ?? 0;
  return lv.next ? Math.round(((lv.points - cur) / (lv.next.min - cur)) * 100) : 100;
}

async function renderRank() {
  const body = $('#rank-body');
  fill(body, el('p', { class: 'muted empty' }, 'Зареждане…'));
  let data = null;
  try { data = await fetchRanking(rankPeriod, rankPlace); } catch { /* shown below */ }
  if (current !== 'rank') return;
  const row = (r) => el('li', {}, el('a', { class: `rank-row${r.me ? ' me' : ''}`, href: `#/u/${r.userId}` },
    el('span', { class: 'pos' }, String(r.rank)),
    lvAvatar(r),
    el('span', { class: 'grow' }, el('strong', {}, r.me ? `${r.name} (вие)` : r.name), r.staff ? el('span', { class: 'st ok staff-tag' }, r.staff) : null, el('br'),
      el('small', { class: 'muted' }, [`${LEVEL_NAMES[r.level]}`, r.signals ? `${r.signals} сигн.` : null, r.resolved ? `${r.resolved} решени` : null, r.settlement && !rankPlace ? r.settlement : null].filter(Boolean).join(' · '))),
    el('b', { class: 'xp' }, `${r.points}`, el('small', {}, ' XP'))));
  const top = data?.top || [];
  const podium = top.slice(0, 3);
  const villages = catalog.settlements.map((v) => [v, state.signals.filter((s) => s.settlement === v).length]).sort((a, b) => b[1] - a[1]);
  const maxV = Math.max(1, villages[0]?.[1] || 1);
  const myLevel = state.profile?.level;
  const levels = data?.levels || LEVEL_NAMES.slice(1).map((name, i) => ({ level: i + 1, name, min: LEVEL_MIN[i + 1] }));
  fill(body,
    // Your place
    currentUser() && myLevel ? el('a', { class: 'card my-rank', href: state.profile?.id ? `#/u/${state.profile.id}` : '#/me' },
      el('div', { class: 'row2' },
        el('span', {}, el('small', { class: 'muted' }, `Вашето място ${PERIOD_TEXT[rankPeriod]}${rankPlace ? ` · ${rankPlace}` : ''}`), el('br'),
          ...(data?.me ? [el('strong', { class: 'big-num' }, `${data.me.rank}.`), el('span', { class: 'muted' }, ` от ${data.total}`)] : [el('strong', {}, 'Още нямате точки за периода')])),
        el('span', { class: 'right' }, el('b', {}, `Ниво ${myLevel.level}`), el('br'), el('small', { class: 'muted' }, myLevel.name))),
      el('div', { class: 'bar gold' }, el('i', { style: `width:${Math.max(3, levelProgress(myLevel))}%` })),
      el('small', { class: 'muted' }, myLevel.next ? `${myLevel.points} XP · още ${myLevel.next.min - myLevel.points} до „${myLevel.next.name}“` : `${myLevel.points} XP · най-високото ниво!`))
      : !currentUser() ? el('a', { class: 'card my-rank cta', href: '#/login' }, el('strong', {}, 'Влезте и се включете в класацията'), el('small', { class: 'muted' }, 'Точки се печелят с всеки полезен сигнал.')) : null,
    podium.length ? el('div', { class: 'podium' }, [1, 0, 2].map((i) => podium[i] && el('a', { class: `pod p${i + 1}`, href: `#/u/${podium[i].userId}` },
      lvAvatar(podium[i], ''), el('strong', {}, podium[i].name), podium[i].staff ? el('span', { class: 'st ok staff-tag' }, podium[i].staff) : null, el('small', { class: 'muted' }, LEVEL_NAMES[podium[i].level]),
      el('div', { class: 'block' }, el('b', {}, String(i + 1)), el('small', {}, `${podium[i].points} XP`))))) : null,
    el('section', { class: 'card' },
      top.length > 3 ? el('ol', { class: 'rank-list' }, top.slice(3).map(row)) : null,
      !top.length ? el('p', { class: 'muted' }, data ? `Още няма точки ${PERIOD_TEXT[rankPeriod]}${rankPlace ? ` в ${rankPlace}` : ''}. Подайте сигнал и бъдете първи!` : 'Класацията не можа да се зареди.') : null,
      data?.me && !top.some((r) => r.me) ? el('ol', { class: 'rank-list' }, row(data.me)) : null,
      el('small', { class: 'muted' }, 'Натиснете човек, за да видите профила му. Който не е избрал публично име, се показва като „Анонимен съсед“.')),
    el('section', { class: 'card' },
      el('h2', {}, `Нивата · ${levels.length}`),
      el('ol', { class: 'levels' }, levels.map((l) => el('li', { class: `${myLevel?.level === l.level ? 'me' : ''}${myLevel && myLevel.level > l.level ? ' passed' : ''}` },
        el('span', { class: `lvn l${l.level}` }, String(l.level)),
        el('span', { class: 'grow' }, el('strong', {}, l.name), myLevel?.level === l.level ? el('small', {}, ' – вие сте тук') : null, l.perk ? el('small', { class: 'muted block' }, l.perk) : null),
        el('span', { class: 'muted' }, `${l.min} XP`))))),
    el('section', { class: 'card' },
      el('h2', {}, 'Как се печелят точки'),
      el('ul', { class: 'rules' }, [['Подаден сигнал', 10], ['Снимка към сигнала', 5], ['Сигналът е публикуван', 20], ['Сигналът е решен', 50], ['„И аз го виждам“ на чужд сигнал', 2], ['Отхвърлен или фалшив сигнал', -20]]
        .map(([t, n]) => el('li', {}, el('span', {}, t), el('b', { class: n < 0 ? 'bad' : 'gold' }, n > 0 ? `+${n}` : String(n)))))),
    el('section', { class: 'card' },
      el('h2', {}, 'Най-активни села'),
      villages.map(([v, n]) => el('div', { class: 'bar-row' }, el('div', { class: 'row2' }, el('strong', {}, v), el('span', {}, `${n} сигнала`)),
        el('div', { class: 'bar' }, el('i', { style: `width:${Math.round((n / maxV) * 100)}%` }))))),
  );
}

/* ---------- Public profile of a citizen ---------- */

async function renderUser(id) {
  const view = $('#v-user');
  fill(view, el('p', { class: 'muted empty' }, 'Зареждане…'));
  let u = null;
  let error = '';
  try { u = await fetchUser(id); } catch (e) { error = e.message; }
  if (current !== 'user') return;
  const back = el('a', { class: 'round', href: '#/rank', 'data-back': '', 'aria-label': 'Назад' }, icon('back'));
  if (!u) return fill(view, el('header', { class: 'page-head' }, back, el('h1', {}, 'Профил')), el('p', { class: 'muted empty' }, error || 'Профилът не е намерен.'), siteFooter());
  const lv = u.level;
  const earned = u.badges.filter((b) => b.earned);
  fill(view,
    el('header', { class: 'page-head' }, back, el('h1', {}, u.me ? 'Вашият публичен профил' : 'Профил')),
    el('header', { class: 'me-head pub' },
      el('div', { class: 'row2' },
        lvAvatar({ ...u, level: lv.level }, 'lg'),
        el('div', { class: 'grow' }, el('h1', {}, u.name, u.staff ? el('span', { class: 'st ok staff-tag' }, u.staff) : null), el('small', {}, [u.rank ? `${u.rank}. място в общината` : null, `с нас от ${u.since}`].filter(Boolean).join(' · ')))),
      el('div', { class: 'level-box' },
        el('b', {}, `Ниво ${lv.level} · ${lv.name}`),
        el('div', { class: 'bar gold' }, el('i', { style: `width:${Math.max(3, levelProgress(lv))}%` })),
        el('div', { class: 'row2' }, el('span', {}, el('strong', {}, String(lv.points)), ' XP'),
          el('span', {}, lv.next ? `следва „${lv.next.name}“ при ${lv.next.min} XP` : 'Най-високото ниво!')))),
    u.anonymous ? el('p', { class: 'muted anon-note' }, icon('eye', { size: 16 }), u.me ? ' Показвате се като „Анонимен съсед“. Името се включва от „Профил“ → „Публично име“.' : ' Този съсед е избрал да остане анонимен – виждат се само нивото и постиженията.') : null,
    el('div', { class: 'stats four' },
      el('div', { class: 'stat' }, el('b', {}, String(u.stats.signals)), el('small', {}, 'публикувани')),
      el('div', { class: 'stat' }, el('b', { class: 'ok' }, String(u.stats.resolved)), el('small', {}, 'решени')),
      el('div', { class: 'stat' }, el('b', {}, String(u.stats.confirmations)), el('small', {}, 'потвърждения')),
      el('div', { class: 'stat' }, el('b', {}, String(u.stats.settlements)), el('small', {}, 'села'))),
    el('section', { class: 'card' },
      el('h2', {}, `Значки · ${earned.length} от ${u.badges.length}`),
      el('div', { class: 'badges' }, u.badges.map((b) => el('div', { class: `badge${b.earned ? ' on' : ''}`, title: b.desc },
        el('span', { class: 'medal' }, icon(b.earned ? (BADGE_ICON[b.id] || 'star') : 'star', { size: 22 })), el('small', {}, b.name))))),
    !u.anonymous ? el('section', { class: 'card' },
      el('h2', {}, 'Подписани сигнали'),
      u.signals.length ? el('ol', { class: 'cards plain' }, u.signals.map((s) => el('li', {}, el('a', { class: 'card', href: `#/s/${s.id}` },
        el('span', { class: 'th ico', style: `--c:${categoryByName[s.category]?.color || '#6b7378'}` }, icon(categoryIcon(s.category), { size: 24 })),
        el('span', { class: 'main' }, el('strong', {}, s.title), el('small', { class: 'muted' }, `${s.settlement} · ${fmtDate(s.created)}`), el('span', { class: 'meta' }, statusBadge(s.status)))))))
        : el('p', { class: 'muted' }, 'Няма сигнали, подписани с името.')) : null,
    u.me ? el('a', { class: 'btn ghost', href: '#/me' }, icon('gear'), 'Настройки на профила') : null,
    siteFooter(),
  );
}

/* ---------- Profile ---------- */


async function loadProfile() {
  if (!currentUser()) { state.profile = null; renderAccount(); return null; }
  try { state.profile = await fetchProfile(); } catch { /* keep old */ }
  renderAccount();
  return state.profile;
}
async function renderMe() {
  const view = $('#v-me');
  const user = currentUser();
  fill(view, el('p', { class: 'muted empty' }, 'Зареждане…'));
  const [p, mine] = await Promise.all([loadProfile(), fetchMySignals().catch(() => [])]);
  if (current !== 'me') return;
  const lv = p?.level || { level: 1, name: LEVEL_NAMES[1], points: 0, next: { level: 2, name: LEVEL_NAMES[2], min: 100 } };
  const cur = LEVEL_MIN[lv.level];
  const pct = lv.next ? Math.round(((lv.points - cur) / (lv.next.min - cur)) * 100) : 100;
  const staffRole = ['operator', 'admin'].includes(user.role);
  const via = { email: 'имейл', google: 'Google', facebook: 'Facebook', microsoft: 'Microsoft' }[user.provider] || '';
  const settings = el('form', { class: 'card settings' },
    el('h2', {}, 'Настройки'),
    el('label', { class: 'lbl', for: 'p-name' }, 'Име и фамилия'),
    el('input', { id: 'p-name', name: 'name', value: user.name || '', maxlength: '80', required: true, minlength: '2' }),
    el('label', { class: 'switch' }, el('span', {}, el('strong', {}, staffRole ? 'Публикувай профила ми' : 'Публично име'), el('small', {}, staffRole ? `Включено – участвате в класацията и имате публичен профил като „${shortName(user.name)}“ с етикет „Редакция“. Изключено – не се показвате там.` : `В класацията и коментарите: „${p?.publicName ? p.shownAs : shortName(user.name)}“. Иначе – „Анонимен съсед“.`)),
      el('input', { type: 'checkbox', name: 'publicName', checked: p?.publicName ? true : null })),
    el('label', { class: 'switch' }, el('span', {}, el('strong', {}, 'Известия по имейл'), el('small', {}, 'При промяна на статуса на ваш или следван сигнал.')),
      el('input', { type: 'checkbox', name: 'notify', checked: user.notify !== false ? true : null })),
    el('p', { class: 'error', role: 'alert' }),
    el('button', { type: 'submit', class: 'btn primary' }, 'Запази'));
  settings.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = settings.elements;
    try {
      await updateMe({ name: f.name.value, notifyByEmail: f.notify.checked, publicName: f.publicName.checked });
      toast('Профилът е запазен.', 'success');
      renderMe();
    } catch (err) { settings.querySelector('.error').textContent = err.message; }
  });

  fill(view, 
    el('header', { class: 'me-head' },
      el('div', { class: 'row2' },
        el('span', { class: 'avatar lg' }, initials(user.name || user.email)),
        el('div', { class: 'grow' }, el('h1', {}, user.name || 'Профил'), el('small', {}, `${user.email || ''}${via ? ` · вход с ${via}` : ''}`),
          p?.id ? el('a', { class: 'me-public', href: `#/u/${p.id}` }, icon('eye', { size: 16 }), ` Как ви виждат другите (${p.shownAs})`) : null)),
      el('div', { class: 'level-box' },
        el('b', {}, `Ниво ${lv.level} · ${lv.name}`),
        el('div', { class: 'bar gold' }, el('i', { style: `width:${Math.max(3, pct)}%` })),
        el('div', { class: 'row2' }, el('span', {}, el('strong', {}, String(lv.points)), lv.next ? ` / ${lv.next.min} XP` : ' XP'),
          el('span', {}, lv.next ? `още ${lv.next.min - lv.points} до „${lv.next.name}“` : 'Най-високото ниво!')))),
    el('div', { class: 'stats three' },
      el('div', { class: 'stat' }, el('b', {}, String(p?.stats.signals ?? mine.length)), el('small', {}, 'сигнала')),
      el('div', { class: 'stat' }, el('b', { class: 'ok' }, String(p?.stats.resolved ?? 0)), el('small', {}, 'решени')),
      el('div', { class: 'stat' }, el('b', {}, String(p?.stats.confirmations ?? 0)), el('small', {}, 'потвърждения'))),
    p ? el('section', { class: 'card' },
      el('h2', {}, `Значки · ${p.badges.filter((b) => b.earned).length} от ${p.badges.length}`),
      el('div', { class: 'badges' }, p.badges.map((b) => el('div', { class: `badge${b.earned ? ' on' : ''}`, title: b.desc },
        el('span', { class: 'medal' }, icon(b.earned ? (BADGE_ICON[b.id] || 'star') : 'star', { size: 22 })),
        el('small', {}, b.name))))) : null,
    el('section', { class: 'card' },
      el('div', { class: 'row2' }, el('h2', {}, 'Моите сигнали'), el('a', { class: 'link', href: '#/new' }, '+ Нов')),
      el('ol', { class: 'cards plain' }, mine.length ? mine.map((s) => {
        const li = card(s, { href: s.isPublic ? `#/s/${s.id}` : undefined, onclick: () => toast('Сигналът очаква преглед от редакцията.') });
        li.querySelector('.main').append(el('small', { class: s.isPublic ? 'ok' : 'muted' }, s.isPublic ? 'Публикуван на картата' : 'Очаква преглед от редакцията'));
        if (s.response) li.querySelector('.main').append(el('small', { class: 'response-inline' }, s.response));
        return li;
      }) : el('li', { class: 'muted empty' }, 'Още нямате подадени сигнали.'))),
    p ? el('section', { class: 'card' },
      el('h2', {}, 'Как се печелят точки'),
      el('ul', { class: 'rules' },
        [['Подаден сигнал', p.rules.create], ['Снимка към сигнала', p.rules.photo], ['Сигналът е публикуван', p.rules.publish],
          ['Сигналът е решен', p.rules.resolve], ['„И аз го виждам“ на чужд сигнал', p.rules.confirm], ['Отхвърлен или фалшив сигнал', p.rules.reject]]
          .map(([t, n]) => el('li', {}, el('span', {}, t), el('b', { class: n < 0 ? 'bad' : 'gold' }, n > 0 ? `+${n}` : String(n))))),
      p.history.length ? el('details', {}, el('summary', {}, 'Последни точки'),
        el('ul', { class: 'rules' }, p.history.map((h) => el('li', {}, el('span', {}, h.reason, el('small', { class: 'muted block' }, fmtDate(h.at))), el('b', { class: h.points < 0 ? 'bad' : 'gold' }, h.points > 0 ? `+${h.points}` : String(h.points)))))) : null) : null,
    settings,
    el('section', { class: 'card links' },
      ['operator', 'admin'].includes(user.role) ? el('a', { class: 'btn dark', href: '/operator.html' }, icon('tools'), 'Операторски панел') : null,
      el('a', { class: 'btn ghost', href: '#/feedback' }, icon('chat'), 'Грешка в сайта или идея?'),
      el('a', { class: 'btn ghost', href: '#/gdpr' }, icon('shield'), 'Моите лични данни (GDPR)'),
      el('button', { type: 'button', class: 'btn ghost', onclick: () => { logout(); state.profile = null; renderAccount(); toast('Излязохте от профила си.'); location.hash = '#/'; } }, icon('logout'), 'Изход'),
      el('details', { class: 'danger-zone' }, el('summary', {}, 'Изтриване на профила'),
        el('p', { class: 'muted' }, 'Профилът ви се изтрива окончателно. Сигналите ви остават, но без вашето име и имейл.'),
        el('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!confirm('Сигурни ли сте? Профилът ще бъде изтрит окончателно.')) return;
          try { await deleteMe(); logout(); state.profile = null; renderAccount(); toast('Профилът ви е изтрит.', 'success'); location.hash = '#/'; } catch (err) { toast(err.message, 'error'); }
        } }, 'Изтрий профила ми'))),
    siteFooter(),
  );
}

/* ---------- Account chips ---------- */

function renderAccount() {
  const user = currentUser();
  const lv = state.profile?.level?.level;
  fill($('#top-account'), ...(user
    ? [el('span', { class: 'avatar sm gold' }, lv ? String(lv) : initials(user.name)), el('span', { class: 'who' }, el('strong', {}, (user.name || '').split(' ')[0] || 'Профил'),
      state.profile?.level ? el('small', {}, state.profile.level.next ? `${state.profile.level.points} / ${state.profile.level.next.min} XP` : `${state.profile.level.points} XP`) : null)]
    : [el('span', { class: 'who' }, el('strong', {}, 'Вход'))]));
  $('#top-account').href = user ? '#/me' : '#/login';
  const m = $('#map-account');
  fill(m, user && lv ? el('b', {}, String(lv)) : icon('user', { size: 22 }));
  m.classList.toggle('gold', Boolean(user && lv));
  m.href = user ? '#/me' : '#/login';
  m.setAttribute('aria-label', user ? `Профил${lv ? ` – ниво ${lv}` : ''}` : 'Вход');
}

/* ---------- Start ---------- */

let signalsReady = Promise.resolve();
async function loadSignals() {
  try {
    state.signals = await fetchPublicSignals();
  } catch (e) {
    toast(`Сигналите не можаха да се заредят: ${e.message}`, 'error');
  }
  state.loaded = true;
  if (current === 'map') renderMap();
  if (current === 'list') renderList();
}

initLogin(async (isNew) => {
  toast(isNew ? 'Профилът е създаден. Добре дошли!' : `Здравейте, ${currentUser()?.name || ''}!`, 'success');
  await loadProfile();
  const url = sessionStorage.getItem('afterLoginUrl');
  sessionStorage.removeItem('afterLoginUrl');
  if (url) { location.href = url; return; }
  const after = sessionStorage.getItem('afterLogin');
  sessionStorage.removeItem('afterLogin');
  location.hash = after && after !== '#/login' ? after : '#/me';
});

(async () => {
  renderAccount();
  if (!apiReady) {
    toast('Системата за сигнали се настройва. Скоро ще можете да подавате сигнали.', 'info', 0);
    route();
    return;
  }
  const { user, error } = await initAuth();
  signalsReady = loadSignals();
  const afterUrl = sessionStorage.getItem('afterLoginUrl');
  if (user && afterUrl) { sessionStorage.removeItem('afterLoginUrl'); location.href = afterUrl; return; }
  const after = sessionStorage.getItem('afterLogin');
  if (error) { history.replaceState(null, '', '#/login'); route(); showLogin(error); return; }
  if (user && after && after !== '#/login' && (!location.hash || location.hash === '#/' || location.hash === '#/login')) {
    sessionStorage.removeItem('afterLogin');
    history.replaceState(null, '', after);
  }
  route();
  if (user) loadProfile();
})();
