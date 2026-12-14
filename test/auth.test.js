import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { throwsDe } from './helpers.js';
import {
  FailureTracker, RateLimiter, checkPassword, hashPassword, hashToken, newToken, parseCookies, temporaryPassword, verifyPassword,
} from '../server/auth.js';

test('Passwörter werden gehasht und geprüft', async () => {
  const hash = await hashPassword('Ein langes Passwort');
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(await verifyPassword('Ein langes Passwort', hash));
  assert.ok(!(await verifyPassword('Ein langes Passwort ', hash)));
  assert.ok(!(await verifyPassword('x', 'kaputt')));
  assert.notEqual(hash, await hashPassword('Ein langes Passwort')); // Salz
});

test('Passwortregeln', () => {
  throwsDe(() => checkPassword('kurz123!'), /mindestens 9/);
  throwsDe(() => checkPassword('1234567890'), /erraten/);
  throwsDe(() => checkPassword('aaaaaaaaaaaa'), /erraten/);
  throwsDe(() => checkPassword('MyAlicePassword', 'alice'), /Benutzernamen/);
  assert.equal(checkPassword('korrekt-Pferd-Batterie'), 'korrekt-Pferd-Batterie');
});

test('Einmal-Passwort und Token', () => {
  assert.match(temporaryPassword(), /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  assert.notEqual(newToken(), newToken());
  assert.equal(hashToken('a'), hashToken('a'));
  assert.deepEqual(parseCookies('sid=abc; x=y=z'), { sid: 'abc', x: 'y=z' });
});

test('Rate-Limit und Sperren nach Fehlversuchen', () => {
  const limiter = new RateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(limiter.take('ip', 0), 0);
  assert.equal(limiter.take('ip', 1), 0);
  assert.ok(limiter.take('ip', 2) > 0);
  assert.equal(limiter.take('ip', 1500), 0); // neues Fenster

  const t = new FailureTracker({ threshold: 3, baseLockMs: 1000, maxLockMs: 4000 });
  t.fail('k', 0); t.fail('k', 1);
  assert.equal(t.locked('k', 2), 0);
  t.fail('k', 2);
  assert.ok(t.locked('k', 3) > 0);
  assert.equal(t.locked('k', 1003), 0);
  t.fail('k', 1004); // zweite Sperre doppelt so lang, aber gedeckelt
  assert.equal(t.locked('k', 1005), 2);
  t.reset('k');
  assert.equal(t.locked('k', 1005), 0);
});

test('Speicher der Begrenzung bleibt beschränkt', () => {
  const limiter = new RateLimiter({ limit: 1, windowMs: 1000, maxKeys: 100 });
  for (let i = 0; i < 1000; i++) limiter.take(`ip${i}`, 0);
  assert.ok(limiter.hits.size <= 100);
});

test('Bei voller Map werden zuerst abgelaufene Einträge verdrängt, nicht aktive Sperren', () => {
  const t = new FailureTracker({ threshold: 1, baseLockMs: 60 * 60_000, maxLockMs: 60 * 60_000, resetAfterMs: 1000, maxKeys: 10 });
  t.fail('gesperrt', 0); // gesperrt bis 1 h, der älteste Eintrag
  for (let i = 0; i < 9; i++) t.fail(`alt${i}`, 1); // abgelaufen, sobald 'now' > 1001 und keine Sperre mehr (Sperre unten gekürzt)
  for (let i = 0; i < 9; i++) t.map.get(`alt${i}`).lockedUntil = 0;
  for (let i = 0; i < 5; i++) t.fail(`neu${i}`, 5000); // passt nach dem Aufräumen in die Map
  assert.ok(t.locked('gesperrt', 5000) > 0, 'aktive Sperre muss erhalten bleiben');
  assert.ok(t.map.size <= 10);
  // Sind alle Einträge aktiv, gilt weiterhin die Obergrenze (FIFO).
  const u = new FailureTracker({ threshold: 1, baseLockMs: 60 * 60_000, maxLockMs: 60 * 60_000, maxKeys: 5 });
  for (let i = 0; i < 20; i++) u.fail(`k${i}`, 0);
  assert.ok(u.map.size <= 5);
});

// TRUSTED_PROXIES wird beim Laden des Moduls gelesen, daher läuft die Prüfung in einem eigenen Prozess.
function proxyCheck(trusted) {
  const code = `
    import { clientIp, isSecure } from './server/auth.js';
    const mk = (remote, headers) => ({ socket: { remoteAddress: remote }, headers });
    const h = { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-proto': 'https' };
    console.log(JSON.stringify({
      lan: [clientIp(mk('192.168.1.5', h)), isSecure(mk('192.168.1.5', h))],
      local: [clientIp(mk('::ffff:127.0.0.1', h)), isSecure(mk('127.0.0.1', h))],
      public: [clientIp(mk('8.8.8.8', h)), isSecure(mk('8.8.8.8', h))],
    }));`;
  const env = { ...process.env };
  delete env.TRUSTED_PROXIES;
  if (trusted !== undefined) env.TRUSTED_PROXIES = trusted;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, cwd: new URL('..', import.meta.url) }).toString());
}

test('Proxy-Header: ohne TRUSTED_PROXIES gilt jedes private Netz als vertrauenswürdig', () => {
  const r = proxyCheck(undefined);
  assert.deepEqual(r.lan, ['1.2.3.4', true]);
  assert.deepEqual(r.local, ['1.2.3.4', true]);
  assert.deepEqual(r.public, ['8.8.8.8', false]);
});

test('Proxy-Header: mit TRUSTED_PROXIES nur die genannten Adressen', () => {
  const r = proxyCheck('127.0.0.1, ::1');
  assert.deepEqual(r.lan, ['192.168.1.5', false]);
  assert.deepEqual(r.local, ['1.2.3.4', true]);
  assert.deepEqual(r.public, ['8.8.8.8', false]);
  assert.deepEqual(proxyCheck('192.168.1.5').lan, ['1.2.3.4', true]);
});
