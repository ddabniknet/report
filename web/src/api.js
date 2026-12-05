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

/* Community and loyalty */
const optAuth = () => { try { getToken(); return true; } catch { return false; } };
export const fetchActivity = (id) => call(`/signals/${id}/activity`, { auth: optAuth() });
export const toggleConfirm = (id) => call(`/signals/${id}/confirm`, { method: 'POST', auth: true });
export const toggleFollow = (id) => call(`/signals/${id}/follow`, { method: 'POST', auth: true });
export const addComment = (id, text) => call(`/signals/${id}/comments`, { method: 'POST', body: { text }, auth: true });
export const fetchRanking = (period, settlement = '') => call(`/ranking?period=${period}${settlement ? `&settlement=${encodeURIComponent(settlement)}` : ''}`, { auth: optAuth() });
export const fetchUser = (id) => call(`/users/${id}`, { auth: optAuth() });
export const fetchProfile = () => call('/auth/profile', { auth: true });

export const adminHideComment = (id, hidden) => call(`/admin/comments/${id}`, { method: 'PATCH', body: { hidden }, auth: true });
export const adminTemplates = () => call('/admin/templates', { auth: true });
export const adminSaveTemplate = (t) => call('/admin/templates', { method: 'POST', body: t, auth: true });
export const adminDeleteTemplate = (id) => call(`/admin/templates/${id}`, { method: 'DELETE', auth: true });
export const adminUserPoints = (id, points, reason) => call(`/admin/users/${id}/points`, { method: 'POST', body: { points, reason }, auth: true });
export const adminUserBadge = (id, badge, on) => call(`/admin/users/${id}/badges`, { method: 'POST', body: { badge, on }, auth: true });
export const adminUserHistory = (id) => call(`/admin/users/${id}/history`, { auth: true });

// Feedback about the site (anyone; signed-in users are recognised)
export const sendFeedback = (fb) => call('/feedback', { method: 'POST', body: fb, auth: optAuth() });
export const adminFeedback = () => call('/admin/feedback', { auth: true });
export const adminUpdateFeedback = (id, done) => call(`/admin/feedback/${id}`, { method: 'PATCH', body: { done }, auth: true });
export const adminDeleteFeedback = (id) => call(`/admin/feedback/${id}`, { method: 'DELETE', auth: true });

// Data-protection (GDPR) requests
export const sendGdpr = (r) => call('/gdpr', { method: 'POST', body: r, auth: optAuth() });
export const adminGdpr = () => call('/admin/gdpr', { auth: true });
export const adminGdprReport = (id) => call(`/admin/gdpr/${id}/report`, { auth: true });
export const adminGdprUpdate = (id, changes) => call(`/admin/gdpr/${id}`, { method: 'PATCH', body: changes, auth: true });
