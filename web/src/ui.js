// Small DOM helpers shared by the public site and the operators' panel.
// el() only ever sets textContent / attributes, never innerHTML, so user text cannot inject markup.
import L from 'leaflet';
import { statusByName } from './config.js';

export const $ = (s) => document.querySelector(s);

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

export const CATEGORY_ICON = {
  roads: '🕳️', lighting: '💡', waste: '🗑️', water: '💧', greenery: '🌳',
  animals: '🐾', transport: '🚌', buildings: '🏚️', other: '📌',
};

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('bg-BG', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('bg-BG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export const statusBadge = (name) => el('span', { class: 'badge', style: `--c:${statusByName[name]?.color || '#666'}` }, name);

export const tiles = () => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});
