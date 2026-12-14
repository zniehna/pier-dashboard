import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHomeIp } from '../server/homeip.js';

test('Heim-IP: wird abgefragt, nur gültige IPv4 zählt, Vergleich auch mit ::ffff:', async () => {
  let reply = '203.0.113.7\n';
  const home = createHomeIp({ fetchImpl: async () => ({ ok: true, text: async () => reply }) });
  assert.equal(home.matches('203.0.113.7'), false); // noch nicht abgefragt
  await home.refresh();
  assert.equal(home.current(), '203.0.113.7');
  assert.ok(home.matches('203.0.113.7'));
  assert.ok(home.matches('::ffff:203.0.113.7'));
  assert.ok(!home.matches('203.0.113.8'));
  assert.ok(!home.matches(undefined));
  reply = '<html>Fehler</html>';
  await home.refresh();
  assert.equal(home.current(), '203.0.113.7'); // Unsinn überschreibt nichts
  reply = '198.51.100.2'; // Modem neu verbunden
  await home.refresh();
  assert.ok(home.matches('198.51.100.2') && !home.matches('203.0.113.7'));
});

test('Heim-IP: ohne Antwort bleibt der alte Stand eine Stunde, dann gilt sie als unbekannt; „off“ schaltet ab', async () => {
  let clock = 0;
  let fail = false;
  const home = createHomeIp({ now: () => clock, fetchImpl: async () => { if (fail) throw new Error('offline'); return { ok: true, text: async () => '203.0.113.7' }; } });
  await home.refresh();
  fail = true;
  clock = 59 * 60_000;
  await home.refresh();
  assert.ok(home.matches('203.0.113.7'));
  clock = 61 * 60_000;
  assert.equal(home.current(), null);
  assert.ok(!home.matches('203.0.113.7'));

  let called = false;
  const off = createHomeIp({ url: 'off', fetchImpl: async () => { called = true; } });
  off.start();
  await off.refresh();
  assert.equal(called, false);
  assert.equal(off.current(), null);
});
