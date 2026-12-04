import assert from 'node:assert/strict';
import test from 'node:test';
import { codeEmail, statusEmail } from '../src/lib/emails.js';

test('citizen text is escaped in the HTML and kept as is in the text part', () => {
  const e = statusEmail(7, { Title: '<script>x</script> & „дупка“', ReporterName: 'Ана', IsPublic: true }, { status: 'Решен', response: 'Готово <b>' }, 50);
  assert.match(e.subject, /Сигнал № 7: Решен/);
  assert.ok(!e.html.includes('<script>x'));
  assert.ok(e.html.includes('&lt;script&gt;x&lt;/script&gt; &amp; „дупка“'));
  assert.ok(e.html.includes('+50 XP'));
  assert.ok(e.text.includes('<script>x</script>'));
  assert.ok(e.text.includes('/#/s/7'));
});

test('code email shows the code and has no "report a problem" line', () => {
  const e = codeEmail('123456', 'reset');
  assert.match(e.subject, /^123456/);
  assert.ok(e.html.includes('123456') && e.text.includes('123456'));
  assert.ok(!e.html.includes('Видяхте друг проблем'));
});
