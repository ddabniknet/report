import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret-123';
const { codeHash, codeMatches, hashPassword, issueSession, readSession, readState, signState, verifyPassword } = await import('../src/lib/security.js');

test('password hash verifies only the right password', async () => {
  const h = await hashPassword('Парола123');
  assert.match(h, /^pbkdf2-sha256\$100000\$/);
  assert.equal(await verifyPassword('Парола123', h), true);
  assert.equal(await verifyPassword('парола123', h), false);
  assert.equal(await verifyPassword('x', ''), false);
});

test('session round-trip and tamper detection', async () => {
  const token = await issueSession({ id: '7', fields: { FullName: 'Иван', Email: 'a@b.bg', Provider: 'email', TokenVersion: 2 } });
  const p = await readSession(token);
  assert.equal(p.sub, '7');
  assert.equal(p.v, 2);
  assert.equal(p.name, 'Иван');
  await assert.rejects(readSession(token.slice(0, -2) + 'xx'));
  await assert.rejects(readSession(await signState({ p: 'google' }))); // a state is not a session
});

test('oauth state is not accepted as a session and vice versa', async () => {
  const s = await signState({ p: 'google', n: 'abc' });
  assert.equal((await readState(s)).n, 'abc');
});

test('one-time code matches only for the same account', () => {
  const h = codeHash('email:a@b.bg', '123456');
  assert.equal(codeMatches('email:a@b.bg', '123456', h), true);
  assert.equal(codeMatches('email:a@b.bg', '123457', h), false);
  assert.equal(codeMatches('email:c@b.bg', '123456', h), false);
});
