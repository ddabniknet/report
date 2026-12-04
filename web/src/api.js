import { getToken, logout } from './auth.js';
import { config } from './config.js';

async function call(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (auth) headers.authorization = `Bearer ${getToken()}`;
  const res = await fetch(config.apiBase + path, { method, headers, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (auth && res.status === 401) logout(); // expired or revoked session
  if (!res.ok) throw new Error(data.error || `Грешка ${res.status}`);
  return data;
}

export const fetchPublicSignals = () => call('/signals');
export const fetchMySignals = () => call('/signals/mine', { auth: true });
export const createSignal = (signal) => call('/signals', { method: 'POST', body: signal, auth: true });
export const photoUrl = (id, n) => `${config.apiBase}/signals/${id}/photos/${n}`;
