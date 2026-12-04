import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insideMunicipality, parseNewSignal, ValidationError } from '../src/lib/validate.js';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(500)]).toString('base64');
const good = {
  title: 'Дупка на пътя', description: 'Голяма дупка пред училището.',
  category: 'Пътища и тротоари', settlement: 'Долни Дъбник',
  lat: 43.4045, lng: 24.4260, consent: true, photos: [{ type: 'image/jpeg', data: jpeg }],
};

test('town centre is inside the municipality, Pleven is not', () => {
  assert.equal(insideMunicipality(43.4045, 24.426), true);
  assert.equal(insideMunicipality(43.417, 24.607), false);
});

test('valid signal parses', () => {
  const r = parseNewSignal(good);
  assert.equal(r.fields.Category, 'Пътища и тротоари');
  assert.equal(r.photos.length, 1);
});

test('rejects bad input', () => {
  for (const bad of [
    { ...good, category: 'Хакване' },
    { ...good, lat: 43.417, lng: 24.607 },
    { ...good, consent: false },
    { ...good, photos: [{ type: 'image/jpeg', data: Buffer.from('<svg>').toString('base64') }] },
  ]) assert.throws(() => parseNewSignal(bad), ValidationError);
});
