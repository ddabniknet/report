import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createSignal, fetchMySignals, fetchPublicSignals, photoUrl } from './api.js';
import { availableProviders, currentAccount, initAuth, login, logout } from './auth.js';
import { apiReady, catalog, categoryByName, loginReady, statusByName } from './config.js';
import { prepareJpeg } from './photos.js';

const $ = (sel) => document.querySelector(sel);
const CENTER = [43.405, 24.43];

/** Builds DOM safely: all citizen text goes through textContent, never innerHTML. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const catColor = (name) => categoryByName[name]?.color || '#6b7378';
const statusBadge = (name) => el('span', { class: 'badge', style: `--c:${statusByName[name]?.color || '#6b7378'}` }, name);

function notice(text, kind = 'info') {
  const n = $('#notice');
  n.replaceChildren(text);
  n.className = `notice ${kind}`;
  n.hidden = !text;
}

/* ---------- Main map ---------- */

const map = L.map('map', { zoomControl: true }).setView(CENTER, 11);
const tiles = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});
tiles().addTo(map);

let boundary = null;
const boundaryReady = fetch('/data/obshtina.geojson').then((r) => r.json()).then((geo) => {
  boundary = geo;
  const layer = L.geoJSON(geo, { style: { color: '#0f2028', weight: 2, fillColor: '#b89c72', fillOpacity: 0.06 }, interactive: false }).addTo(map);
  map.fitBounds(layer.getBounds(), { padding: [10, 10] });
});

const markers = L.layerGroup().addTo(map);
let signals = [];

function fillSelect(select, values) {
  for (const v of values) select.append(el('option', { value: v }, v));
}
fillSelect($('#f-category'), catalog.categories.map((c) => c.name));
fillSelect($('#f-settlement'), catalog.settlements);
fillSelect($('#f-status'), catalog.statuses.map((s) => s.name));
for (const id of ['#f-category', '#f-settlement', '#f-status']) $(id).addEventListener('change', render);

function render() {
  const cat = $('#f-category').value;
  const set = $('#f-settlement').value;
  const st = $('#f-status').value;
  const shown = signals.filter((s) => (!cat || s.category === cat) && (!set || s.settlement === set) && (!st || s.status === st));

  markers.clearLayers();
  const list = $('#list');
  list.replaceChildren();
  for (const s of shown) {
    const done = s.status === 'Решен';
    L.circleMarker([s.lat, s.lng], {
      radius: 9, weight: 3, color: statusByName[s.status]?.color || '#fff',
      fillColor: catColor(s.category), fillOpacity: done ? 0.45 : 0.95,
    }).bindTooltip(s.title).on('click', () => openDetail(s)).addTo(markers);

    list.append(el('li', {},
      el('button', { type: 'button', class: 'item', onclick: () => { map.setView([s.lat, s.lng], 16); openDetail(s); } },
        el('span', { class: 'dot', style: `background:${catColor(s.category)}` }),
        el('span', { class: 'item-main' },
          el('strong', {}, s.title),
          el('small', {}, `${s.settlement} · ${s.category} · ${fmtDate(s.created)}`)),
        statusBadge(s.status))));
  }
  if (!shown.length) list.append(el('li', { class: 'empty' }, signals.length ? 'Няма сигнали по тези филтри.' : 'Все още няма публикувани сигнали.'));
  $('#count').textContent = `${shown.length} сигнала`;
}

function openDetail(s) {
  $('#detail-title').textContent = s.title;
  const photos = Array.from({ length: s.photos }, (_, i) => {
    const src = photoUrl(s.id, i + 1);
    return el('a', { href: src, target: '_blank', rel: 'noopener' }, el('img', { src, alt: `Снимка ${i + 1}`, loading: 'lazy' }));
  });
  $('#detail-body').replaceChildren(
    el('p', { class: 'meta' }, statusBadge(s.status), ` Сигнал № ${s.id} · ${s.category}`),
    el('p', { class: 'meta' }, [s.settlement, s.address].filter(Boolean).join(', '), ` · подаден ${fmtDate(s.created)}`),
    el('p', { class: 'desc' }, s.description),
    photos.length ? el('div', { class: 'photos' }, photos) : null,
    s.response ? el('div', { class: 'response' }, el('strong', {}, 'Отговор / развитие:'), el('p', {}, s.response)) : null,
  );
  $('#dlg-detail').showModal();
}

async function loadSignals() {
  if (!apiReady) return;
  try {
    signals = await fetchPublicSignals();
    render();
  } catch (e) {
    notice(`Сигналите не можаха да се заредят: ${e.message}`, 'error');
  }
}

/* ---------- Account ---------- */

function renderAccount() {
  const nav = $('#account');
  const acc = currentAccount();
  if (!loginReady) return nav.replaceChildren();
  if (acc) {
    nav.replaceChildren(...[
      el('span', { class: 'who' }, acc.name || acc.username || 'Профил'),
      apiReady && el('button', { type: 'button', class: 'secondary small', onclick: openMine }, 'Моите сигнали'),
      el('button', { type: 'button', class: 'link small', onclick: logout }, 'Изход')].filter(Boolean));
  } else {
    nav.replaceChildren(el('button', { type: 'button', class: 'primary small', onclick: openLogin }, 'Вход / Регистрация'));
  }
}

const PROVIDER_LABELS = {
  microsoft: { text: 'Вход с Microsoft', hint: 'Outlook, Hotmail, Live, Xbox или служебен/училищен акаунт', cls: 'ms' },
  external: { text: 'Вход с Google, Facebook или имейл', hint: 'Нов профил се създава при първия вход', cls: 'ext' },
};

function openLogin() {
  // MSAL needs Web Crypto, which browsers expose only over https (or on localhost).
  if (!window.isSecureContext) {
    $('#login-options').replaceChildren(el('p', { class: 'error' },
      'Входът работи само през защитена връзка. Отворете ', el('a', { href: 'https://' + location.host + location.pathname }, 'https://' + location.host), '.'));
    return $('#dlg-login').showModal();
  }
  $('#login-options').replaceChildren(...availableProviders.map((p) =>
    el('button', { type: 'button', class: `login-option ${PROVIDER_LABELS[p].cls}`, onclick: () => login(p) },
      el('strong', {}, PROVIDER_LABELS[p].text),
      el('small', {}, PROVIDER_LABELS[p].hint))));
  $('#dlg-login').showModal();
}

async function openMine() {
  const list = $('#mine-list');
  list.replaceChildren(el('li', { class: 'empty' }, 'Зареждане…'));
  $('#dlg-mine').showModal();
  try {
    const mine = await fetchMySignals();
    list.replaceChildren(...(mine.length ? mine.map((s) => el('li', {},
      el('strong', {}, `№ ${s.id} · ${s.title}`), ' ', statusBadge(s.status),
      el('small', {}, `${s.settlement} · ${fmtDate(s.created)}${s.isPublic ? ' · публикуван' : ' · очаква преглед'}`),
      s.response ? el('p', { class: 'response' }, s.response) : null))
      : [el('li', { class: 'empty' }, 'Още нямате подадени сигнали.')]));
  } catch (e) {
    list.replaceChildren(el('li', { class: 'error' }, e.message));
  }
}

/* ---------- New signal ---------- */

const form = $('#form-new');
fillSelect(form.elements.settlement, catalog.settlements);
fillSelect(form.elements.category, catalog.categories.map((c) => c.name));

let pickMap = null;
let pickMarker = null;
let picked = null;
let photos = [];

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

function setPick(lat, lng) {
  if (!inside(lat, lng)) {
    $('#form-error').textContent = 'Точката е извън Община Долни Дъбник.';
    return;
  }
  $('#form-error').textContent = '';
  picked = { lat, lng };
  if (pickMarker) pickMarker.setLatLng(picked);
  else pickMarker = L.marker(picked, { draggable: true, icon: L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 26] }) })
    .on('dragend', (e) => { const p = e.target.getLatLng(); setPick(p.lat, p.lng); })
    .addTo(pickMap);
}

async function openNew() {
  if (!loginReady) return notice('Системата все още се настройва. Подаването на сигнали ще бъде отворено скоро.', 'info');
  if (!currentAccount()) {
    location.hash = 'nov';
    return openLogin();
  }
  if (!apiReady) return notice('Вие сте влезли успешно. Подаването на сигнали ще бъде отворено съвсем скоро.', 'info');
  $('#dlg-new').showModal();
  if (!pickMap) {
    pickMap = L.map('pick-map').setView(map.getCenter(), Math.max(map.getZoom(), 12));
    tiles().addTo(pickMap);
    await boundaryReady;
    L.geoJSON(boundary, { style: { color: '#0f2028', weight: 2, fillOpacity: 0 }, interactive: false }).addTo(pickMap);
    pickMap.on('click', (e) => setPick(e.latlng.lat, e.latlng.lng));
  }
  setTimeout(() => pickMap.invalidateSize(), 50);
}

$('#new-signal').addEventListener('click', openNew);

$('#use-gps').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  $('#use-gps').textContent = '📍 Търсене…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('#use-gps').textContent = '📍 Използвай моето местоположение';
      pickMap.setView([pos.coords.latitude, pos.coords.longitude], 17);
      setPick(pos.coords.latitude, pos.coords.longitude);
    },
    () => {
      $('#use-gps').textContent = '📍 Използвай моето местоположение';
      $('#form-error').textContent = 'Местоположението не е достъпно. Поставете точката ръчно.';
    },
    { enableHighAccuracy: true, timeout: 15000 });
});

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
  $('#photos').disabled = photos.length >= catalog.limits.maxPhotos;
}

function resetForm() {
  form.reset();
  photos = [];
  renderThumbs();
  picked = null;
  pickMarker?.remove();
  pickMarker = null;
  $('#form-error').textContent = '';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  if (!picked) return (err.textContent = 'Отбележете мястото на картата.');
  if (!form.reportValidity()) return;

  const btn = $('#submit');
  btn.disabled = true;
  btn.textContent = 'Изпращане…';
  try {
    const res = await createSignal({
      title: form.elements.title.value, description: form.elements.description.value,
      category: form.elements.category.value, settlement: form.elements.settlement.value,
      address: form.elements.address.value, lat: picked.lat, lng: picked.lng,
      consent: form.elements.consent.checked,
      photos: photos.map(({ type, data }) => ({ type, data })),
    });
    $('#dlg-new').close();
    resetForm();
    notice(`Благодарим! Сигнал № ${res.id} е приет и ще бъде публикуван след преглед от редакцията.` +
      (res.photosFailed ? ` (${res.photosFailed} снимки не се качиха.)` : ''), 'success');
  } catch (ex) {
    err.textContent = ex.message;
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

(async () => {
  if (!apiReady) notice('Системата за сигнали се настройва. Вече можете да влезете или да се регистрирате; подаването на сигнали ще бъде отворено скоро.', 'info');
  if (window.isSecureContext) await initAuth().catch((e) => console.warn('Auth init failed', e));
  renderAccount();
  await loadSignals();
  const after = sessionStorage.getItem('afterLogin');
  sessionStorage.removeItem('afterLogin');
  if ((after === '#nov' || location.hash === '#nov') && currentAccount()) {
    history.replaceState(null, '', location.pathname);
    openNew();
  }
})();
