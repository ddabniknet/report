import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badgesFor, levelOf, publicNameOf, shortName } from '../src/lib/loyalty.js';

test('levels follow the thresholds', () => {
  assert.equal(levelOf(0).level, 1);
  assert.equal(levelOf(49).level, 1);
  assert.equal(levelOf(50).level, 2);
  assert.equal(levelOf(300).name, 'Активист');
  assert.equal(levelOf(300).next.min, 400);
  assert.equal(levelOf(1500).level, 8);
  assert.equal(levelOf(3200).level, 10);
  assert.equal(levelOf(3200).next, null);
  assert.equal(levelOf(-30).points, 0);
});

test('public names are shortened, anonymous by default', () => {
  assert.equal(shortName('Филип Цветков'), 'Филип Ц.');
  assert.equal(shortName('Мария'), 'Мария');
  assert.equal(publicNameOf({ FullName: 'Иван Колев', PublicName: false }), 'Анонимен съсед');
  assert.equal(publicNameOf({ FullName: 'Иван Колев', PublicName: true }), 'Иван К.');
});

test('badges come from signals and editor awards', () => {
  const signals = [{ Status: 'Решен', PhotoCount: 1, Settlement: 'Долни Дъбник', Created: '2026-12-01T21:30:00Z' }];
  const b = Object.fromEntries(badgesFor({ Created: new Date().toISOString(), Points: 10, Badges: 'hero,nonsense' }, signals, 0).map((x) => [x.id, x.earned]));
  assert.equal(b.first, true);
  assert.equal(b.night, true); // 23:30 in Sofia
  assert.equal(b.hero, true);
  assert.equal(b.photo, false);
  assert.equal(b.nonsense, undefined);
});
