import { getToken, logout, save } from './auth.js';
import { config } from './config.js';

async function call(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (auth) headers.authorization = `Bearer ${getToken()}`;
  const res = await fetch(config.apiBase + path, { method, headers, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (auth && res.status === 401) logout(); // expired or revoked session
  if (!res.ok) throw new Error(data.error || `Грешка ${res.status}`);
  if (data.token) save(data.token);
  return data;
}

export const fetchPublicSignals = () => call('/signals');
export const fetchMySignals = () => call('/signals/mine', { auth: true });
export const createSignal = (signal) => call('/signals', { method: 'POST', body: signal, auth: true });
export const photoUrl = (id, n) => `${config.apiBase}/signals/${id}/photos/${n}`;

export const updateMe = (fields) => call('/auth/me', { method: 'PATCH', body: fields, auth: true });
export const deleteMe = () => call('/auth/me', { method: 'DELETE', auth: true });

/* Operators */
export const adminSignals = () => call('/admin/signals', { auth: true });
export const adminUpdateSignal = (id, fields) => call(`/admin/signals/${id}`, { method: 'PATCH', body: fields, auth: true });
export const adminDeleteSignal = (id) => call(`/admin/signals/${id}`, { method: 'DELETE', auth: true });
export const adminUsers = () => call('/admin/users', { auth: true });
export const adminUpdateUser = (id, fields) => call(`/admin/users/${id}`, { method: 'PATCH', body: fields, auth: true });

/** Photo of a not-yet-public signal: fetched with the operator's token, shown as a blob URL. */
export async function adminPhoto(id, n) {
  const res = await fetch(`${config.apiBase}/admin/signals/${id}/photos/${n}`, { headers: { authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error('Снимката не е достъпна.');
  return URL.createObjectURL(await res.blob());
}
