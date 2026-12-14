import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNews, parseDuration, parseFeed } from '../server/news.js';
import { rejectsDe } from './helpers.js';

const FEED = readFileSync(new URL('./fixtures/news-feed.xml', import.meta.url), 'utf8');

const reply = (body, { ok = true, status = 200, headers = {} } = {}) => ({
  ok,
  status,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  text: async () => body,
});

test('Feed: neueste Sendung mit erlaubter https-Adresse, Entitäten und CDATA aufgelöst', () => {
  const latest = parseFeed(FEED);
  assert.equal(latest.title, 'Die Nachrichten vom 05.11.2026, 19:59 Uhr & mehr');
  assert.equal(latest.published, '2026-11-05T18:59:59.000Z');
  assert.equal(latest.duration, 600);
  assert.equal(latest.url, 'https://podcast-mp3.dradio.de/podcast/2026/11/05/nachrichten_1959.mp3?refId=nachrichten-108&x=1');
});

test('Feed: Reihenfolge im Feed ist egal, ohne brauchbare Einträge gibt es null', () => {
  const reversed = FEED.split(/(?=<item>)/).reverse().join('');
  assert.equal(parseFeed(reversed)?.url, parseFeed(FEED).url);
  assert.equal(parseFeed('<rss><channel></channel></rss>'), null);
  assert.equal(parseFeed('kein xml'), null);
});

test('Dauer: mm:ss, h:mm:ss, Sekunden, Unsinn', () => {
  assert.equal(parseDuration('10:00'), 600);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('295'), 295);
  assert.equal(parseDuration(''), 0);
  assert.equal(parseDuration('abc'), 0);
});

test('Abruf: Ergebnis wird kurz gemerkt, danach neu geholt', async () => {
  let calls = 0;
  let clock = 1_000_000;
  const news = createNews({ feedUrl: 'x', ttlMs: 60_000, now: () => clock, fetchImpl: async () => (calls += 1, reply(FEED)) });
  await news.latest();
  await news.latest();
  assert.equal(calls, 1);
  clock += 61_000;
  await news.latest();
  assert.equal(calls, 2);
});

test('Abruf: gleichzeitige Anfragen teilen sich einen Abruf', async () => {
  let calls = 0;
  const news = createNews({ feedUrl: 'x', fetchImpl: async () => (calls += 1, await new Promise((r) => setTimeout(r, 20)), reply(FEED)) });
  const [a, b, c] = await Promise.all([news.latest(), news.latest(), news.latest()]);
  assert.equal(calls, 1);
  assert.equal(a.url, c.url);
  assert.equal(a, b);
});

test('Abruf: bei Fehlern bleibt der letzte Stand gültig, ohne Stand gibt es 502', async () => {
  let fail = false;
  let clock = 0;
  const news = createNews({
    feedUrl: 'x', ttlMs: 1000, staleMs: 10_000, now: () => clock,
    fetchImpl: async () => (fail ? reply('', { ok: false, status: 503 }) : reply(FEED)),
  });
  const first = await news.latest();
  fail = true;
  clock = 5000; // Cache abgelaufen, Quelle down -> alter Stand
  assert.equal((await news.latest()).url, first.url);
  clock = 20_000; // zu alt
  await rejectsDe(news.latest(), (err) => err.status === 502);

  const never = createNews({ feedUrl: 'x', fetchImpl: async () => { throw new Error('offline'); } });
  await rejectsDe(never.latest(), (err) => err.status === 502 && err.message === 'err.newsDown');
});

test('Abruf: zu große oder leere Feeds werden abgelehnt', async () => {
  const big = createNews({ feedUrl: 'x', fetchImpl: async () => reply('x', { headers: { 'content-length': String(5 * 1024 * 1024) } }) });
  await rejectsDe(big.latest(), (err) => err.status === 502);
  const huge = createNews({ feedUrl: 'x', fetchImpl: async () => reply('x'.repeat(1024 * 1024 + 1)) });
  await rejectsDe(huge.latest(), (err) => err.status === 502);
  const empty = createNews({ feedUrl: 'x', fetchImpl: async () => reply('<rss></rss>') });
  await rejectsDe(empty.latest(), (err) => err.status === 502);
});
