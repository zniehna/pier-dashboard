import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPodcastService, decodeXml, discoverFeeds, parsePodcastFeed } from '../server/podcasts.js';

const SAMPLE_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Test &amp; Podcast</title>
    <description><![CDATA[Ein <b>toller</b> Podcast über Webdev &amp; mehr.]]></description>
    <itunes:image href="https://example.com/cover.jpg"/>
    <item>
      <title>Folge 2: Neues &amp; Spannendes</title>
      <pubDate>Mon, 09 Nov 2026 12:00:00 +0100</pubDate>
      <itunes:duration>45:30</itunes:duration>
      <itunes:summary>Zusammenfassung Folge 2</itunes:summary>
      <enclosure url="https://example.com/ep2.mp3" type="audio/mpeg" length="12345"/>
    </item>
    <item>
      <title>Folge 1: Der Anfang</title>
      <pubDate>Mon, 02 Nov 2026 10:00:00 +0100</pubDate>
      <itunes:duration>1800</itunes:duration>
      <description>Beschreibung Folge 1</description>
      <enclosure url="https://example.com/ep1.mp3" type="audio/mpeg" length="67890"/>
    </item>
  </channel>
</rss>`;

test('Podcast-Feed: Titel, Beschreibung, Cover und Episodenliste', () => {
  const parsed = parsePodcastFeed(SAMPLE_FEED, 'https://example.com/feed.xml');
  assert.equal(parsed.title, 'Test & Podcast');
  assert.equal(parsed.description, 'Ein toller Podcast über Webdev & mehr.');
  assert.equal(parsed.image, 'https://example.com/cover.jpg');
  assert.equal(parsed.feedUrl, 'https://example.com/feed.xml');
  assert.equal(parsed.episodes.length, 2);

  const [ep2, ep1] = parsed.episodes;
  assert.equal(ep2.title, 'Folge 2: Neues & Spannendes');
  assert.equal(ep2.duration, 2730);
  assert.equal(ep2.audioUrl, 'https://example.com/ep2.mp3');
  assert.equal(ep2.description, 'Zusammenfassung Folge 2');

  assert.equal(ep1.title, 'Folge 1: Der Anfang');
  assert.equal(ep1.duration, 1800);
  assert.equal(ep1.audioUrl, 'https://example.com/ep1.mp3');
  assert.equal(ep1.description, 'Beschreibung Folge 1');
});

test('Feeds auf Webseiten entdecken (HTML Discovery)', () => {
  const html = `
    <html>
      <head>
        <link rel="alternate" type="application/rss+xml" title="Podcast RSS" href="/feed/podcast.xml">
      </head>
      <body>
        <a href="https://example.podigee.io/feed/mp3">Podigee Feed</a>
        <a href="/andere-seite">Kein Feed</a>
      </body>
    </html>
  `;
  const discovered = discoverFeeds(html, 'https://example.com/sub/');
  assert.equal(discovered.length, 2);
  assert.equal(discovered[0].feedUrl, 'https://example.com/feed/podcast.xml');
  assert.equal(discovered[1].feedUrl, 'https://example.podigee.io/feed/mp3');
});

test('PodcastService: Caching und In-Flight-Bündelung', async () => {
  let calls = 0;
  let clock = 100_000;
  const mockFetch = async () => {
    calls++;
    return {
      ok: true,
      text: async () => SAMPLE_FEED,
    };
  };

  const service = createPodcastService({
    fetchImpl: mockFetch,
    ttlMs: 60_000,
    now: () => clock,
  });

  const [a, b] = await Promise.all([
    service.getEpisodes('https://example.com/feed'),
    service.getEpisodes('https://example.com/feed'),
  ]);
  assert.equal(calls, 1);
  assert.equal(a.title, b.title);

  // Nach Ablauf von ttlMs wird neu geladen
  clock += 61_000;
  await service.getEpisodes('https://example.com/feed');
  assert.equal(calls, 2);
});
