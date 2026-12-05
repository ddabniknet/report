// Small DOM helpers shared by the public site and the operators' panel.
// el() only ever sets textContent / attributes, never innerHTML, so user text cannot inject markup.
import L from 'leaflet';
import { categoryByName } from './config.js';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

/** replaceChildren that skips null/false (the DOM method would print them as "null"). */
export function fill(node, ...children) {
  node.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

/* ---------- Icons (stroke SVG, built with DOM APIs) ---------- */

const P = {
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  plus: 'M12 5v14M5 12h14',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5',
  locate: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 2v3M12 19v3M2 12h3M19 12h3',
  back: 'M15 18l-6-6 6-6',
  next: 'M9 18l6-6-6-6',
  share: 'M12 3v13M7 8l5-5 5 5M5 14v6h14v-6',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  thumb: 'M7 10v11M3 10h4l4-7a2 2 0 0 1 2 2v4h6a2 2 0 0 1 2 2l-2 8H7',
  send: 'M5 12h14M13 6l6 6-6 6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6',
  check: 'M5 12l5 5L20 7',
  x: 'M6 6l12 12M18 6 6 18',
  pin: 'M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  nav: 'M3 11l18-8-8 18-2-8z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11',
  tools: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z',
  chat: 'M4 5h16v11H8l-4 4z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  users: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  flag: 'M5 21V4h11l-2 4 2 4H5',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  merge: 'M6 3v6a6 6 0 0 0 6 6h6M15 12l3 3-3 3M6 21v-3',
  alert: 'M12 3l10 18H2zM12 10v4M12 17h.01',
  bug: 'M8 10h8v5a4 4 0 0 1-8 0zM9 10V8a3 3 0 0 1 6 0v2M3 13h5M16 13h5M4 8l4 2.5M20 8l-4 2.5M4 19l4-2M20 19l-4-2M12 10v9',
  idea: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z',
  // categories
  roads: 'M4 20 8 4M20 20 16 4M12 6v2M12 11v2M12 16v2',
  lighting: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z',
  waste: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  water: 'M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z',
  greenery: 'M12 22V12M7 12a5 5 0 1 1 10 0M5 22h14',
  animals: 'M5 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM14.5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 11c-3 0-6 4-6 7a2 2 0 0 0 2 2c1.5 0 2.5-1 4-1s2.5 1 4 1a2 2 0 0 0 2-2c0-3-3-7-6-7z',
  transport: 'M5 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11zM5 12h14M8 20v-3M16 20v-3M8 15h.01M16 15h.01',
  buildings: 'M4 21V8l8-5 8 5v13M9 21v-6h6v6M12 3v3',
  other: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16h.01',
  electricity: 'M13 2 4 14h7l-1 8 9-12h-7z',
  playgrounds: 'M4 21 8 4h8l4 17M6.5 12h11M10 4v10M14 4v10M9 14h6v3H9z',
  winter: 'M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7M9 4l3 2 3-2M9 20l3-2 3 2',
  cemeteries: 'M12 3v18M7 8h10M5 21h14',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  medal: 'M12 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8 10 5 2h5l2 5 2-5h5l-3 8',
};
const NS = 'http://www.w3.org/2000/svg';

/** Inline stroke icon. Decorative (aria-hidden) unless a label is given. */
export function icon(name, { size = 22, label, cls = '' } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', `ic ${cls}`.trim());
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', P[name] || P.other);
  svg.append(path);
  return svg;
}
/** Same icon as an SVG string, for Leaflet marker HTML (static, no user text). */
export const iconSvg = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" class="ic" aria-hidden="true"><path d="${P[name] || P.other}"/></svg>`;

export const categoryIcon = (name) => categoryByName[name]?.id || 'other';

/* ---------- Status, levels, dates ---------- */

export const STATUS_STYLE = {
  'Нов': ['#E3EAF9', '#1F4BB8'],
  'Проверен': ['#E1F0F7', '#155E80'],
  'Изпратен към институция': ['#F3E6F7', '#6E2A85'],
  'В процес': ['#FCEBD3', '#8A4B00'],
  'Решен': ['#E3F1E9', '#17643F'],
  'Отхвърлен': ['#FDE2DD', '#9C2A16'],
};
export const STATUS_DOT = {
  'Нов': '#2B5FD9', 'Проверен': '#1F7AA6', 'Изпратен към институция': '#8A3FA6', 'В процес': '#C26A00', 'Решен': '#17744A', 'Отхвърлен': '#C0392B',
};
export const statusBadge = (name) => {
  const [bg, fg] = STATUS_STYLE[name] || ['#EEF2EF', '#3E4E46'];
  return el('span', { class: 'st', style: `background:${bg};color:${fg}` }, name === 'Изпратен към институция' ? 'Към институция' : name);
};

export const LEVEL_NAMES = ['', 'Наблюдател', 'Съсед', 'Помощник', 'Активист', 'Доброволец', 'Пазител', 'Застъпник', 'Посланик', 'Шампион', 'Легенда'];
export const levelChip = (level) => (level ? el('span', { class: 'lv', title: LEVEL_NAMES[level] }, `Ниво ${level}`) : null);

export const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('bg-BG', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('bg-BG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
export function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 1) return 'току-що';
  if (m < 60) return `преди ${m} мин`;
  const h = Math.round(m / 60);
  if (h < 24) return `преди ${h} ч`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? 'вчера' : `преди ${d} дни`;
  return fmtDate(iso);
}

/** Distance in meters between two points. */
export function distance(a, b) {
  const R = 6371000;
  const toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const fmtDistance = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);

export const tiles = () => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});

/** Leaflet marker icon: category symbol on a status-colored pin. */
export function markerIcon(s, { big = false } = {}) {
  const size = big ? 40 : 32;
  return L.divIcon({
    className: '',
    html: `<div class="mk${s.status === 'Решен' ? ' done' : ''}${big ? ' big' : ''}" style="--c:${STATUS_DOT[s.status] || '#666'}">${iconSvg(categoryIcon(s.category), big ? 18 : 15)}</div>`,
    iconSize: [size, size], iconAnchor: [size / 2, size], popupAnchor: [0, -size],
  });
}

/* ---------- Toast ---------- */

let toastTimer;
export function toast(text, kind = 'info', ms = kind === 'error' ? 9000 : 5000) {
  let n = $('#toast');
  if (!n) { n = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(n); }
  n.textContent = text;
  n.className = `toast ${kind} show`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => n.classList.remove('show'), ms);
}
