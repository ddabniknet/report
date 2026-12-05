// Shared data is copied into src/data by scripts/copy-shared.mjs (runs before start/deploy).
import catalogData from '../data/catalog.json' with { type: 'json' };
import boundaryData from '../data/obshtina.json' with { type: 'json' };

export const catalog = catalogData;
const boundary = boundaryData.features[0].geometry;

const categoryNames = new Set(catalog.categories.map((c) => c.name));
const categoryByName = new Map(catalog.categories.map((c) => [c.name, c]));
/** The subcategory entry ({ name, urgent }) of a category, or null. */
export const subcategoryOf = (category, sub) => categoryByName.get(category)?.subs?.find((s) => s.name === sub) || null;
const settlements = new Set(catalog.settlements);

export { ValidationError } from './errors.js';
import { ValidationError } from './errors.js';

function ringContains(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when the point lies inside Община Долни Дъбник (with ~300 m tolerance via a second check). */
export function insideMunicipality(lat, lng) {
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  const hit = (la, ln) => polygons.some(([outer, ...holes]) =>
    ringContains(outer, ln, la) && !holes.some((h) => ringContains(h, ln, la)));
  if (hit(lat, lng)) return true;
  const d = 0.003; // GPS near the border: accept if a nearby point is inside
  return [[d, 0], [-d, 0], [0, d], [0, -d]].some(([a, b]) => hit(lat + a, lng + b));
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);

/** Validates the JSON body of a new signal and returns normalized fields + decoded photos. */
export function parseNewSignal(body) {
  const { limits } = catalog;
  if (!body || typeof body !== 'object') throw new ValidationError('Невалидна заявка.');

  const title = clean(body.title, limits.maxTitle);
  const description = clean(body.description, limits.maxDescription);
  const category = clean(body.category, 100);
  const subcategory = clean(body.subcategory, 120);
  const settlement = clean(body.settlement, 100);
  const address = clean(body.address, 200);
  const lat = Number(body.lat);
  const lng = Number(body.lng);

  if (title.length < 5) throw new ValidationError('Заглавието трябва да е поне 5 знака.');
  if (description.length < 10) throw new ValidationError('Опишете проблема с поне 10 знака.');
  if (!categoryNames.has(category)) throw new ValidationError('Изберете категория.');
  const sub = subcategory ? subcategoryOf(category, subcategory) : null;
  if (subcategory && !sub) throw new ValidationError('Невалидна подкатегория.');
  if (!settlements.has(settlement)) throw new ValidationError('Изберете населено място.');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new ValidationError('Отбележете мястото на картата.');
  if (!insideMunicipality(lat, lng)) throw new ValidationError('Мястото е извън Община Долни Дъбник.');
  if (body.consent !== true) throw new ValidationError('Необходимо е съгласие с правилата.');
  // Accuracy (m) of the device location; null when the point was placed on the map by hand.
  const acc = Number(body.accuracy);
  const accuracy = body.accuracy != null && Number.isFinite(acc) && acc >= 0 && acc < 100000 ? Math.round(acc) : null;

  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (photos.length > limits.maxPhotos) throw new ValidationError(`Най-много ${limits.maxPhotos} снимки.`);
  const decoded = photos.map((p) => {
    const type = String(p?.type || '');
    if (type !== 'image/jpeg') throw new ValidationError('Снимките трябва да са JPEG.');
    const bytes = Buffer.from(String(p?.data || ''), 'base64');
    if (bytes.length < 100 || bytes.length > limits.maxPhotoBytes) throw new ValidationError('Снимката е твърде голяма.');
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new ValidationError('Файлът не е JPEG снимка.');
    return { bytes, type };
  });

  return {
    fields: {
      Title: title,
      Description: description,
      Category: category,
      ...(sub ? { Subcategory: sub.name } : {}),
      ...(sub?.urgent ? { Urgent: true } : {}),
      Settlement: settlement,
      Address: address,
      Latitude: Math.round(lat * 1e6) / 1e6,
      Longitude: Math.round(lng * 1e6) / 1e6,
      ShowReporter: body.showName === true,
      LocationSource: accuracy !== null ? 'GPS' : 'Карта',
      ...(accuracy !== null ? { GpsAccuracy: accuracy } : {}),
    },
    photos: decoded,
  };
}
