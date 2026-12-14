import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { isPublicAddress, publicLookup, safeFetch } from '../server/safefetch.js';
import { createFeedService } from '../server/feeds.js';
import { createPodcastService } from '../server/podcasts.js';
import { readLimited } from '../server/xml.js';
import { rejectsDe } from './helpers.js';

test('isPublicAddress: Heimnetz, Loopback und Sonderbereiche gesperrt, öffentliche Adressen erlaubt', () => {
  for (const a of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.5', '100.64.0.1', '169.254.169.254', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', 'fc12::1', 'ff02::1',
    '::ffff:192.168.1.5', '::ffff:c0a8:0105', '::ffff:127.0.0.1', '64:ff9b::10.0.0.1', 'localhost', 'kein-ip',
  ]) assert.equal(isPublicAddress(a), false, a);
  for (const a of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '192.169.0.1', '100.128.0.1', '2a00:1450:4001::1', '::ffff:1.1.1.1']) {
    assert.equal(isPublicAddress(a), true, a);
  }
});

test('publicLookup: Name, der ins Heimnetz/Loopback zeigt, wird beim Verbinden abgewiesen', async () => {
  const err = await new Promise((resolve) => publicLookup()('localhost', {}, (e) => resolve(e)));
  assert.match(err?.message ?? '', /Heimnetz/);
});

test('safeFetch: interne Adressen und andere Schemata werden ohne Verbindung abgewiesen', async () => {
  for (const url of ['http://127.0.0.1:1/', 'http://192.168.1.5:8006/', 'http://[::1]/', 'http://localhost/', 'http://x.localhost/', 'http://0x7f000001/']) {
    await rejectsDe(safeFetch(url), /Heimnetz/, url);
  }
  await rejectsDe(safeFetch('file:///etc/passwd'), /Nur http/);
  await rejectsDe(safeFetch('ftp://example.com/'), /Nur http/);
});

// Lokale Testserver: 127.0.0.1 gilt im Test als „öffentlich“, 127.0.0.2 als Heimnetz.
const allowed = (a) => a === '127.0.0.1';
let server;
let port;
const FEED = '<rss><channel><title>T</title><item><title>A</title><link>https://example.com/a</link></item></channel></rss>';
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/feed') return res.end(FEED);
    if (req.url === '/gzip') {
      res.writeHead(200, { 'Content-Encoding': 'gzip' });
      return res.end(zlib.gzipSync(FEED));
    }
    if (req.url === '/bomb') {
      res.writeHead(200, { 'Content-Encoding': 'gzip' });
      return res.end(zlib.gzipSync(Buffer.alloc(50 * 1024 * 1024)));
    }
    if (req.url === '/weiter') return res.writeHead(302, { Location: '/feed' }).end();
    if (req.url === '/intern') return res.writeHead(302, { Location: `http://127.0.0.2:${port}/feed` }).end();
    if (req.url === '/kreis') return res.writeHead(302, { Location: '/kreis' }).end();
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});
after(() => server.close());

test('safeFetch: lädt, entpackt gzip und folgt erlaubten Weiterleitungen', async () => {
  const base = `http://127.0.0.1:${port}`;
  assert.equal(await (await safeFetch(`${base}/feed`, { allowed })).text(), FEED);
  assert.equal(await (await safeFetch(`${base}/gzip`, { allowed })).text(), FEED);
  assert.equal(await (await safeFetch(`${base}/weiter`, { allowed })).text(), FEED);
  assert.equal((await safeFetch(`${base}/fehlt`, { allowed })).status, 404);
});

test('safeFetch: Weiterleitung ins Heimnetz und Weiterleitungsschleifen werden abgewiesen', async () => {
  const base = `http://127.0.0.1:${port}`;
  await rejectsDe(safeFetch(`${base}/intern`, { allowed }), /Heimnetz/);
  await rejectsDe(safeFetch(`${base}/kreis`, { allowed }), /Weiterleitungen/);
});

test('safeFetch: Entpack-Bombe wird von der Größengrenze gestoppt', async () => {
  const res = await safeFetch(`http://127.0.0.1:${port}/bomb`, { allowed });
  await rejectsDe(readLimited(res, 1024 * 1024), /Feed zu groß/);
});

test('Feeds und Podcasts nutzen standardmäßig den geschützten Abruf', async () => {
  await rejectsDe(createFeedService().getItems('http://192.168.1.5:8006/'), /Heimnetz/);
  await rejectsDe(createPodcastService().getEpisodes(`http://127.0.0.1:${port}/feed`), /Heimnetz/);
});
