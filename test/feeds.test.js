import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeedService, parseNewsFeed } from '../server/feeds.js';
import { rejectsDe } from './helpers.js';

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
  <title>Tages &amp; Nachrichten</title>
  <atom:link href="https://example.com/feed.xml" rel="self"/>
  <item>
    <title><![CDATA[Neue <b>Regel</b> &amp; Folgen]]></title>
    <link>https://example.com/a1</link>
    <pubDate>Thu, 12 Nov 2026 09:00:00 +0100</pubDate>
    <description>&lt;p&gt;Kurztext&lt;/p&gt;</description>
  </item>
  <item><title>Ohne Link</title></item>
  <item><title>Gefährlich</title><link>javascript:alert(1)</link></item>
  <item><title>Zweite</title><link>https://example.com/a2</link></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Blog</title>
  <link rel="self" href="https://example.com/atom.xml"/>
  <entry>
    <title>Eintrag</title>
    <link rel="replies" href="https://example.com/e1/comments"/>
    <link rel="alternate" href="https://example.com/e1"/>
    <updated>2026-11-11T08:30:00Z</updated>
    <summary>Zusammenfassung</summary>
  </entry>
</feed>`;

test('RSS: Titel, Meldungen, Entities; Einträge ohne gültigen Link fallen weg', () => {
  const feed = parseNewsFeed(RSS, 'https://example.com/feed.xml');
  assert.equal(feed.title, 'Tages & Nachrichten');
  assert.deepEqual(feed.items.map((i) => i.title), ['Neue Regel & Folgen', 'Zweite']);
  assert.equal(feed.items[0].link, 'https://example.com/a1');
  assert.equal(feed.items[0].published, '2026-11-12T08:00:00.000Z');
  assert.equal(feed.items[0].summary, 'Kurztext');
  assert.equal(feed.items[1].published, null);
});

test('Atom: bevorzugt den alternate-Link und liest updated', () => {
  const feed = parseNewsFeed(ATOM);
  assert.equal(feed.title, 'Blog');
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].link, 'https://example.com/e1');
  assert.equal(feed.items[0].published, '2026-11-11T08:30:00.000Z');
});

test('Höchstens 30 Meldungen', () => {
  const many = Array.from({ length: 40 }, (_, i) => `<item><title>N${i}</title><link>https://example.com/${i}</link></item>`).join('');
  assert.equal(parseNewsFeed(`<rss><channel><title>X</title>${many}</channel></rss>`).items.length, 30);
});

test('FeedService: Cache, Veralten und Rückgriff auf den letzten Stand', async () => {
  let calls = 0;
  let fail = false;
  let clock = 0;
  const service = createFeedService({
    ttlMs: 1000,
    now: () => clock,
    fetchImpl: async () => {
      calls++;
      if (fail) throw new Error('offline');
      return { ok: true, text: async () => RSS };
    },
  });
  await Promise.all([service.getItems('https://example.com/f'), service.getItems('https://example.com/f')]);
  assert.equal(calls, 1);
  clock = 2000;
  fail = true;
  assert.equal((await service.getItems('https://example.com/f')).items.length, 2); // abgelaufen, aber Feed offline: alter Stand
  await rejectsDe(service.getItems('https://example.com/neu'), /Feed konnte nicht geladen werden/);
});

test('FeedService: Webseite mit genau einem Feed-Link folgt diesem', async () => {
  const urls = [];
  const service = createFeedService({
    fetchImpl: async (url) => {
      urls.push(url);
      return { ok: true, text: async () => (url.endsWith('/rss') ? RSS : '<link rel="alternate" type="application/rss+xml" href="/rss">') };
    },
  });
  const feed = await service.getItems('https://example.com/');
  assert.equal(feed.title, 'Tages & Nachrichten');
  assert.deepEqual(urls, ['https://example.com/', 'https://example.com/rss']);
});
