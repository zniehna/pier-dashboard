import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStatusService, isInternalAddress } from '../server/status.js';

test('Interne Adressen: privat ja, Loopback, Link-Local und öffentlich nein', () => {
  for (const a of ['10.0.0.5', '192.168.77.55', '172.16.0.1', '172.31.255.1', '100.64.0.1', 'fd12::1', '::ffff:192.168.1.2']) assert.ok(isInternalAddress(a), a);
  for (const a of ['127.0.0.1', '::1', '169.254.1.1', '172.32.0.1', '8.8.8.8', '100.128.0.1', 'fe80::1', '1.192.168.1.1']) assert.ok(!isInternalAddress(a), a);
});

const make = (overrides = {}) => {
  const log = [];
  const service = createStatusService({
    resolve: async (host) => ({ 'nas.lan': ['192.168.1.20'], 'github.com': ['140.82.1.1'], 'mixed.lan': ['192.168.1.9', '8.8.8.8'] })[host] ?? Promise.reject(new Error('nicht gefunden')),
    connect: async (ip, port) => (log.push(`${ip}:${port}`), port !== 9999),
    ...overrides,
  });
  return { service, log };
};

test('Nur interne Ziele werden geprüft, alles andere bekommt keinen Status', async () => {
  const { service, log } = make();
  const out = await service.checkMany([
    { key: 'a:1', url: 'https://192.168.77.55:8006/' },
    { key: 'a:2', url: 'http://nas.lan/' },
    { key: 'a:3', url: 'https://github.com/' },
    { key: 'a:4', url: 'http://localhost:3000' },
    { key: 'a:5', url: 'http://127.0.0.1' },
    { key: 'a:6', url: 'http://mixed.lan' },
    { key: 'a:7', url: 'http://unbekannt.lan' },
    { key: 'a:8', url: 'ftp://192.168.1.2' },
    { key: 'b:9', url: 'http://192.168.1.2:9999' },
  ]);
  assert.deepEqual(out, { 'a:1': true, 'a:2': true, 'b:9': false });
  assert.deepEqual(log.sort(), ['192.168.1.20:80', '192.168.1.2:9999', '192.168.77.55:8006']);
});

test('Ergebnisse werden 30 s gemerkt', async () => {
  let clock = 0;
  const { service, log } = make({ now: () => clock });
  await service.check('http://nas.lan/');
  await service.check('http://nas.lan/x');
  assert.equal(log.length, 1);
  clock = 31_000;
  await service.check('http://nas.lan/');
  assert.equal(log.length, 2);
});

test('Höchstens zehn Prüfungen gleichzeitig', async () => {
  let running = 0;
  let peak = 0;
  const { service } = make({
    connect: async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return true;
    },
  });
  await service.checkMany(Array.from({ length: 40 }, (_, i) => ({ key: `a:${i}`, url: `http://10.0.0.${i}/` })));
  assert.equal(peak, 10);
});

test('Von außen: interne Adressen sind ohne Verbindung „nicht erreichbar“, öffentliche bekommen nichts', async () => {
  const { service, log } = make();
  const out = await service.awayMany([
    { key: 'a:1', url: 'http://192.168.77.55:8006' },
    { key: 'a:2', url: 'http://nas.lan' },
    { key: 'a:3', url: 'https://github.com' },
    { key: 'a:4', url: 'http://127.0.0.1' },
    { key: 'b:5', url: 'http://unbekannt.lan' },
  ]);
  assert.deepEqual(out, { 'a:1': false, 'a:2': false });
  assert.deepEqual(log, []); // keine einzige Verbindung
});
