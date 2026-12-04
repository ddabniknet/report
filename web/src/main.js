import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createSignal, deleteMe, fetchMySignals, fetchPublicSignals, photoUrl, updateMe } from './api.js';
import { currentUser, initAuth, logout } from './auth.js';
import { apiReady, catalog, categoryByName, statusByName } from './config.js';
import { initLoginDialog, openLogin } from './login.js';
import { prepareJpeg } from './photos.js';
import { $, CATEGORY_ICON, el, fmtDate, statusBadge, tiles } from './ui.js';

const CENTER = [43.4, 24.43];
const DONE = new Set(['Решен', 'Отхвърлен']);
let signals = [];
let boundary = null;

/* ---------- Notices ---------- */

let noticeTimer;
function notice(text, kind = 'info', ms = kind === 'error' ? 0 : 8000) {
  const n = $('#notice');
  n.textContent = text;
  n.className = `notice ${kind}`;
  n.hidden = false;
  clearTimeout(noticeTimer);
  if (ms) noticeTimer = setTimeout(() => { n.hidden = true; }, ms);
}

/* ---------- Map ---------- */

const map = L.map('map', { zoomControl: true }).setView(CENTER, 12);
tiles().addTo(map);
const markers = L.layerGroup().addTo(map);

const boundaryReady = fetch('/data/obshtina.geojson').then((r) => r.json()).then((g) => {
  boundary = g;
  const layer = L.geoJSON(g, { style: { color: '#0f2028', weight: 2, fillColor: '#b89c72', fillOpacity: 0.06 }, interactive: false }).addTo(map);
  map.fitBounds(layer.getBounds(), { padding: [10, 10] });
}).catch(() => {});

function markerIcon(s) {
  const c = categoryByName[s.category]?.color || '#666';
  const icon = CATEGORY_ICON[categoryByName[s.category]?.id] || '📌';
  return L.divIcon({
    className: '',
    html: `<div class="mk${DONE.has(s.status) ? ' done' : ''}" style="--c:${c}"><span>${icon}</span></div>`,
    iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28],
  });
}

/* ---------- Filters & list ---------- */

function fillSelect(select, values) {
  for (const v of values) select.append(el('option', { value: v }, v));
}
fillSelect($('#f-category'), catalog.categories.map((c) => c.name));
fillSelect($('#f-settlement'), catalog.settlements);
fillSelect($('#f-status'), catalog.statuses.map((s) => s.name));
for (const id of ['#f-category', '#f-settlement', '#f-status']) $(id).addEventListener('change', render);
$('#f-text').addEventListener('input', render);

function filtered() {
  const cat = $('#f-category').value;
  const set = $('#f-settlement').value;
  const st = $('#f-status').value;
  const q = $('#f-text').value.trim().toLowerCase();
  return signals.filter((s) => (!cat || s.category === cat) && (!set || s.settlement === set) && (!st || s.status === st)
    && (!q || `${s.title} ${s.description} ${s.address} ${s.settlement} ${s.id}`.toLowerCase().includes(q)));
}

function renderStats() {
  const active = signals.filter((s) => !DONE.has(s.status)).length;
  const solved = signals.filter((s) => s.status === 'Решен').length;
  const st = $('#f-status').value;
  const stat = (n, label, value) => el('button', {
    type: 'button', class: `stat${st === value ? ' active' : ''}`,
    onclick: () => { $('#f-status').value = st === value ? '' : value; render(); },
  }, el('b', {}, String(n)), el('small', {}, label));
  $('#stats').replaceChildren(
    stat(signals.length, 'всички', ''),
    stat(active, 'в процес', 'В процес'),
    stat(solved, 'решени', 'Решен'));
}

function card(s, onclick) {
  const c = categoryByName[s.category];
  return el('li', {}, el('button', { type: 'button', class: 'card', onclick },
    el('span', { class: 'ico', style: `--c:${c?.color || '#666'}` }, CATEGORY_ICON[c?.id] || '📌'),
    el('span', { class: 'main' },
      el('strong', {}, s.title),
      el('span', { class: 'meta' }, statusBadge(s.status), el('small', {}, `${s.settlement} · ${fmtDate(s.created)}`)),
      s.reporter ? el('small', {}, `от ${s.reporter}`) : null),
    s.photos ? el('img', { class: 'thumb', src: photoUrl(s.id, 1), alt: '', loading: 'lazy' }) : null));
}

function render() {
  const list = filtered();
  renderStats();
  $('#count-pill').textContent = String(list.length);
  markers.clearLayers();
  for (const s of list) {
    L.marker([s.lat, s.lng], { icon: markerIcon(s), title: s.title })
      .bindPopup(() => el('div', { class: 'popup' },
        el('strong', {}, s.title),
        el('div', { class: 'meta' }, statusBadge(s.status), el('small', {}, s.settlement)),
        el('button', { type: 'button', class: 'link', onclick: () => openDetail(s) }, 'Подробности →')))
      .addTo(markers);
  }
  $('#list').replaceChildren(...(list.length
    ? list.map((s) => card(s, () => openDetail(s)))
    : [el('li', { class: 'empty' }, signals.length ? 'Няма сигнали по тези филтри.' : 'Все още няма публикувани сигнали. Бъдете първи!')]));
}

/* Mobile: map / list switch */
for (const b of document.querySelectorAll('.view-switch [data-view]')) {
  b.addEventListener('click', () => setView(b.dataset.view));
}
function setView(view) {
  $('.layout').dataset.view = view;
  for (const b of document.querySelectorAll('.view-switch [data-view]')) b.setAttribute('aria-selected', String(b.dataset.view === view));
  if (view === 'map') setTimeout(() => map.invalidateSize(), 50);
}

/* ---------- Detail ---------- */

let miniMap = null;
function openDetail(s) {
  map.closePopup();
  history.replaceState(null, '', `#signal-${s.id}`);
  const statusIdx = catalog.statuses.findIndex((x) => x.name === s.status);
  const color = statusByName[s.status]?.color || '#666';
  const photos = Array.from({ length: s.photos }, (_, i) => {
    const src = photoUrl(s.id, i + 1);
    return el('a', { href: src, target: '_blank', rel: 'noopener' }, el('img', { src, alt: `Снимка ${i + 1}`, loading: 'lazy' }));
  });
  $('#detail-title').textContent = `Сигнал № ${s.id}`;
  $('#detail-body').replaceChildren(
    el('h3', { style: 'margin:0' }, s.title),
    el('p', { class: 'meta' }, statusBadge(s.status), el('span', { class: 'badge soft' }, `${CATEGORY_ICON[categoryByName[s.category]?.id] || ''} ${s.category}`)),
    s.status !== 'Отхвърлен' ? el('div', { class: 'timeline', style: `--c:${color}`, title: s.status },
      ...catalog.statuses.filter((x) => x.name !== 'Отхвърлен').map((_, i) => el('i', { class: i <= statusIdx ? 'on' : '' }))) : null,
    photos.length ? el('div', { class: 'gallery' }, photos) : null,
    el('p', { class: 'desc' }, s.description),
    el('p', { class: 'meta' }, `📍 ${[s.settlement, s.address].filter(Boolean).join(', ')}`),
    el('p', { class: 'meta' }, `🗓 Подаден ${fmtDate(s.created)}${s.reporter ? ` · 👤 ${s.reporter}` : ''}`),
    s.response ? el('div', { class: 'response' }, el('strong', {}, 'Отговор / развитие:'), el('p', {}, s.response)) : null,
    el('div', { id: 'mini-map', class: 'mini-map' }),
    el('div', { class: 'row-actions' },
      el('a', { class: 'btn-link', href: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`, target: '_blank', rel: 'noopener' }, '🧭 Навигация'),
      navigator.share ? el('button', { type: 'button', class: 'secondary small', onclick: () => navigator.share({ title: s.title, url: location.href }).catch(() => {}) }, '↗ Сподели') : null),
  );
  const dlg = $('#dlg-detail');
  dlg.showModal();
  dlg.addEventListener('close', () => { if (location.hash.startsWith('#signal-')) history.replaceState(null, '', location.pathname); }, { once: true });
  miniMap?.remove();
  miniMap = L.map('mini-map', { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false }).setView([s.lat, s.lng], 16);
  tiles().addTo(miniMap);
  L.marker([s.lat, s.lng], { icon: markerIcon(s) }).addTo(miniMap);
  setTimeout(() => miniMap.invalidateSize(), 60);
}

async function loadSignals() {
  try {
    signals = await fetchPublicSignals();
    render();
    const m = location.hash.match(/^#signal-(\d+)$/);
    const s = m && signals.find((x) => x.id === Number(m[1]));
    if (s) openDetail(s);
  } catch (e) {
    notice(`Сигналите не можаха да се заредят: ${e.message}`, 'error');
  }
}

/* ---------- Account ---------- */

function renderAccount() {
  const nav = $('#account');
  const user = currentUser();
  if (!apiReady) return nav.replaceChildren();
  if (!user) {
    return nav.replaceChildren(el('button', { type: 'button', class: 'primary small', onclick: () => openLogin() }, 'Вход'));
  }
  const initial = (user.name || user.email || '?').trim()[0]?.toUpperCase() || '?';
  const menu = el('div', { class: 'menu', hidden: true, role: 'menu' },
    el('div', { class: 'muted', style: 'padding:8px 12px' }, user.name || '', el('br'), el('small', {}, user.email || '')),
    el('hr'),
    el('button', { type: 'button', role: 'menuitem', onclick: () => { menu.hidden = true; openMine(); } }, '📋 Моите сигнали'),
    el('button', { type: 'button', role: 'menuitem', onclick: () => { menu.hidden = true; openProfile(); } }, '👤 Профил'),
    ['operator', 'admin'].includes(user.role) ? el('a', { href: '/operator.html', role: 'menuitem' }, '🛠 Операторски панел') : null,
    el('hr'),
    el('button', { type: 'button', role: 'menuitem', onclick: () => { logout(); renderAccount(); notice('Излязохте от профила си.'); } }, '↩ Изход'));
  const btn = el('button', { type: 'button', class: 'avatar-btn', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; } },
    el('span', { class: 'avatar' }, initial), el('span', { class: 'nm' }, user.name || user.email));
  nav.replaceChildren(btn, menu);
}
document.addEventListener('click', (e) => {
  const menu = document.querySelector('.menu');
  if (menu && !menu.hidden && !menu.contains(e.target)) menu.hidden = true;
});

let wantsNew = false;
function signedIn(isNew) {
  renderAccount();
  notice(isNew ? 'Профилът е създаден. Добре дошли!' : `Здравейте, ${currentUser()?.name || ''}!`, 'success');
  sessionStorage.removeItem('afterLogin');
  if (wantsNew) { wantsNew = false; openNew(); }
}

async function openMine() {
  const list = $('#mine-list');
  list.replaceChildren(el('li', { class: 'empty' }, 'Зареждане…'));
  $('#dlg-mine').showModal();
  try {
    const mine = await fetchMySignals();
    list.replaceChildren(...(mine.length ? mine.map((s) => {
      const li = card({ ...s, reporter: '' }, () => { if (s.isPublic) { $('#dlg-mine').close(); openDetail(s); } });
      li.querySelector('.main').append(el('small', {}, s.isPublic ? '✅ Публикуван на картата' : '⏳ Очаква преглед от редакцията'));
      if (s.response) li.querySelector('.main').append(el('span', { class: 'response' }, s.response));
      return li;
    }) : [el('li', { class: 'empty' }, 'Още нямате подадени сигнали.')]));
  } catch (e) {
    list.replaceChildren(el('li', { class: 'empty error' }, e.message));
  }
}

function openProfile() {
  const user = currentUser();
  const f = $('#form-profile');
  f.elements.name.value = user?.name || '';
  f.elements.notify.checked = user?.notify !== false;
  const via = { email: 'имейл и парола', google: 'Google', facebook: 'Facebook', microsoft: 'Microsoft' }[user?.provider] || user?.provider || '';
  $('#profile-email').textContent = `${user?.email || ''} · вход с ${via}`;
  $('#profile-error').textContent = '';
  $('#dlg-profile').showModal();
}
$('#form-profile').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await updateMe({ name: f.elements.name.value, notifyByEmail: f.elements.notify.checked });
    $('#dlg-profile').close();
    renderAccount();
    notice('Профилът е запазен.', 'success');
  } catch (err) {
    $('#profile-error').textContent = err.message;
  }
});
$('#delete-account').addEventListener('click', async () => {
  if (!confirm('Сигурни ли сте? Профилът ще бъде изтрит окончателно.')) return;
  try {
    await deleteMe();
    logout();
    $('#dlg-profile').close();
    renderAccount();
    notice('Профилът ви е изтрит.', 'success');
  } catch (err) {
    $('#profile-error').textContent = err.message;
  }
});

/* ---------- New signal ---------- */

const form = $('#form-new');
fillSelect(form.elements.settlement, catalog.settlements);

let category = '';
$('#cat-grid').replaceChildren(...catalog.categories.map((c) => el('button', {
  type: 'button', class: 'cat', role: 'radio', 'aria-checked': 'false', style: `--c:${c.color}`,
  onclick: (e) => {
    category = c.name;
    for (const b of document.querySelectorAll('#cat-grid .cat')) b.setAttribute('aria-checked', String(b === e.currentTarget));
  },
}, el('span', {}, CATEGORY_ICON[c.id] || '📌'), c.name)));

let pickMap = null;
let pickMarker = null;
let accuracyCircle = null;
let picked = null; // { lat, lng, accuracy|null }
let photos = [];
let watchId = null;
let gpsTimer = null;

function inside(lat, lng) {
  if (!boundary) return true;
  const geom = boundary.features[0].geometry;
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
  s.textContent = text;
  s.className = `loc-status ${kind}`;
}

/** Fills settlement and address from OpenStreetMap (Nominatim) for the chosen point. */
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
    } catch { /* optional */ }
  }, 600);
}
form.elements.address.addEventListener('input', () => { form.elements.address.dataset.touched = '1'; });

function setPick(lat, lng, accuracy = null, { pan = false } = {}) {
  if (!inside(lat, lng)) {
    locStatus('Тази точка е извън Община Долни Дъбник. Преместете карфицата върху мястото на проблема.', 'bad');
    return false;
  }
  picked = { lat, lng, accuracy };
  if (pickMarker) pickMarker.setLatLng([lat, lng]);
  else {
    pickMarker = L.marker([lat, lng], { draggable: true, autoPan: true, icon: L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 30] }) })
      .on('dragend', (e) => { stopGps(); const p = e.target.getLatLng(); if (setPick(p.lat, p.lng, null)) locStatus('📌 Мястото е избрано ръчно на картата.', 'ok'); })
      .addTo(pickMap);
  }
  accuracyCircle?.remove();
  accuracyCircle = accuracy ? L.circle([lat, lng], { radius: accuracy, color: '#2f8a5b', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(pickMap) : null;
  if (pan) pickMap.setView([lat, lng], accuracy && accuracy > 200 ? 15 : 18);
  reverseGeocode(lat, lng);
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
  if (!navigator.geolocation) return locStatus('Устройството не поддържа местоположение. Поставете карфицата на картата.', 'warn');
  if (!window.isSecureContext) return locStatus('Местоположението работи само през https. Поставете карфицата на картата.', 'warn');
  locStatus('📡 Определяне на точното местоположение… Разрешете достъпа, ако браузърът попита.');
  let best = null;
  const started = Date.now();
  watchId = navigator.geolocation.watchPosition((pos) => {
    const { latitude, longitude, accuracy } = pos.coords;
    if (best !== null && accuracy >= best) return;
    best = accuracy;
    if (setPick(latitude, longitude, Math.round(accuracy), { pan: true })) {
      const good = accuracy <= 30;
      locStatus(`${good ? '✅' : '📡'} Местоположение от GPS, точност ±${Math.round(accuracy)} м.${good ? ' Можете да преместите карфицата, ако е нужно.' : ' Уточнява се…'}`, good ? 'ok' : 'warn');
      if (good && Date.now() - started > 3000) stopGps();
    }
  }, (err) => {
    stopGps();
    locStatus(err.code === 1
      ? '🔒 Достъпът до местоположението е отказан. Разрешете го от настройките на браузъра или поставете карфицата на картата.'
      : 'Местоположението не можа да се определи. Поставете карфицата на картата.', 'warn');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  gpsTimer = setTimeout(stopGps, 25000);
}

async function openNew() {
  if (!apiReady) return notice('Системата все още се настройва. Подаването на сигнали ще бъде отворено скоро.');
  if (!currentUser()) {
    wantsNew = true;
    sessionStorage.setItem('afterLogin', '#nov');
    return openLogin();
  }
  $('#show-name').checked = localStorage.getItem('signals.showName') === '1';
  $('#dlg-new').showModal();
  if (!pickMap) {
    pickMap = L.map('pick-map').setView(map.getCenter(), Math.max(map.getZoom(), 13));
    tiles().addTo(pickMap);
    await boundaryReady;
    if (boundary) L.geoJSON(boundary, { style: { color: '#0f2028', weight: 2, fillOpacity: 0 }, interactive: false }).addTo(pickMap);
    pickMap.on('click', (e) => { stopGps(); if (setPick(e.latlng.lat, e.latlng.lng, null)) locStatus('📌 Мястото е избрано ръчно на картата.', 'ok'); });
  }
  setTimeout(() => pickMap.invalidateSize(), 60);
  if (!picked) startGps();
}

$('#new-signal').addEventListener('click', openNew);
$('#use-gps').addEventListener('click', startGps);
$('#dlg-new').addEventListener('close', stopGps);

$('#photos').addEventListener('change', async (e) => {
  const files = [...e.target.files].slice(0, catalog.limits.maxPhotos - photos.length);
  e.target.value = '';
  for (const f of files) {
    try {
      photos.push(await prepareJpeg(f, catalog.limits.maxPhotoBytes));
    } catch (err) {
      $('#form-error').textContent = `Снимката „${f.name}“ не може да се използва: ${err.message}`;
    }
  }
  renderThumbs();
});

function renderThumbs() {
  $('#thumbs').replaceChildren(...photos.map((p, i) => el('figure', {},
    el('img', { src: p.preview, alt: '' }),
    el('button', { type: 'button', class: 'x', 'aria-label': 'Премахни', onclick: () => { photos.splice(i, 1); renderThumbs(); } }, '×'))));
  $('#photo-add').classList.toggle('disabled', photos.length >= catalog.limits.maxPhotos);
}

function resetForm() {
  form.reset();
  delete form.elements.address.dataset.touched;
  photos = [];
  renderThumbs();
  picked = null;
  pickMarker?.remove();
  pickMarker = null;
  accuracyCircle?.remove();
  accuracyCircle = null;
  category = '';
  for (const b of document.querySelectorAll('#cat-grid .cat')) b.setAttribute('aria-checked', 'false');
  $('#form-error').textContent = '';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  err.textContent = '';
  const fail = (msg, focus) => { err.textContent = msg; (focus || err).scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  if (!picked) return fail('Отбележете мястото на проблема на картата.', $('#pick-map'));
  if (!form.elements.settlement.value) return fail('Изберете населено място.', form.elements.settlement);
  if (!category) return fail('Изберете категория.', $('#cat-grid'));
  if (!form.reportValidity()) return;

  const btn = $('#submit');
  btn.disabled = true;
  btn.textContent = 'Изпращане…';
  try {
    localStorage.setItem('signals.showName', form.elements.showName.checked ? '1' : '0');
    const res = await createSignal({
      title: form.elements.title.value, description: form.elements.description.value,
      category, settlement: form.elements.settlement.value,
      address: form.elements.address.value, lat: picked.lat, lng: picked.lng, accuracy: picked.accuracy,
      showName: form.elements.showName.checked, consent: form.elements.consent.checked,
      photos: photos.map(({ type, data }) => ({ type, data })),
    });
    $('#dlg-new').close();
    resetForm();
    notice(`Благодарим! Сигнал № ${res.id} е приет и ще бъде публикуван след преглед от редакцията.` +
      (res.photosFailed ? ` (${res.photosFailed} снимки не се качиха.)` : ''), 'success', 12000);
  } catch (ex) {
    fail(ex.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Изпрати сигнала';
  }
});

/* ---------- Dialogs ---------- */

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  });
}

/* ---------- Start ---------- */

initLoginDialog(signedIn);

(async () => {
  if (!apiReady) {
    notice('Системата за сигнали се настройва. Скоро ще можете да се регистрирате и да подавате сигнали.', 'info', 0);
    return;
  }
  const { user, error } = await initAuth();
  renderAccount();
  const after = sessionStorage.getItem('afterLogin');
  if (user || error) sessionStorage.removeItem('afterLogin');
  if (error) openLogin(error);
  else if (after === '#nov' && user) openNew();
  else if (location.hash === '#moite' && user) openMine();
  await loadSignals();
})();
