import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attr, decodeXml, elements, readLimited, stripHtml, tag } from '../server/xml.js';
import { createPodcastService, discoverFeeds, parsePodcastFeed } from '../server/podcasts.js';
import { parseNewsFeed } from '../server/feeds.js';
import { parseFeed } from '../server/news.js';
import { rejectsDe } from './helpers.js';

test('tag/attr/elements: Grundfälle, Groß-/Kleinschreibung, selbstschließend, ähnliche Namen', () => {
  assert.equal(tag('<TITLE>A &amp; B</TITLE>', 'title'), 'A & B');
  assert.equal(tag('<titles>nein</titles><title>ja</title>', 'title'), 'ja');
  assert.equal(tag('<title/><title>ja</title>', 'title'), 'ja');
  assert.equal(tag('<title>offen', 'title'), '');
  assert.equal(attr('<link rel="x"><link href="https://e.example/">', 'link', 'href'), 'https://e.example/');
  assert.deepEqual([...elements('<i>1</i><i a="b">2</i><i>3', 'i')].map((e) => e.inner), ['1', '2']);
  assert.equal(decodeXml('<![CDATA[a<b]]> &lt; <![CDATA[offen'), 'a<b < <![CDATA[offen');
  assert.equal(stripHtml('a <b>fett</b> c < d'), 'a fett c < d');
});

// Bösartige Eingaben in der erlaubten Größe: Jede muss schnell durchlaufen (vorher wuchs die Zeit quadratisch).
const MB = 1024 * 1024;
const fill = (unit, bytes) => unit.repeat(Math.ceil(bytes / unit.length));
const EVIL = {
  'offene <item>': '<rss>' + fill('<item>x', 2 * MB),
  'offene <entry>': '<feed>' + fill('<entry>x', 2 * MB),
  'offene <title>': '<rss><channel>' + fill('<title>', 2 * MB),
  '<title ohne >': '<rss><channel>' + fill('<title ', 2 * MB),
  'viele <link vor einem >': fill('<link ', 2 * MB) + '>',
  'offene <a href>': fill('<a href="/feed/">', 2 * MB),
  'offene CDATA': '<rss><channel><title>' + fill('<![CDATA[', 2 * MB) + '</title>',
  'viele < ohne >': '<rss><channel><description>' + fill('&lt;', 2 * MB) + '</description>',
  'offene <enclosure': '<rss><item>' + fill('<enclosure url="', 2 * MB) + '</item>',
};

for (const [name, input] of Object.entries(EVIL)) {
  test(`Feindlicher Feed (${name}, ${(input.length / MB).toFixed(1)} MB) läuft schnell durch`, () => {
    const start = performance.now();
    parseNewsFeed(input);
    parsePodcastFeed(input);
    parseFeed(input);
    discoverFeeds(input, 'https://example.com/');
    const ms = performance.now() - start;
    assert.ok(ms < 3000, `zu langsam: ${ms.toFixed(0)} ms`);
  });
}

const streamResponse = (bytes, headers = {}) => {
  let sent = 0;
  const body = new ReadableStream({
    pull(ctrl) {
      if (sent >= bytes) return ctrl.close();
      const n = Math.min(64 * 1024, bytes - sent);
      sent += n;
      ctrl.enqueue(new Uint8Array(n).fill(120));
    },
  });
  return { res: new Response(body, { headers }), sent: () => sent };
};

test('readLimited: bricht beim Lesen ab, nicht erst danach', async () => {
  const big = streamResponse(50 * MB);
  await rejectsDe(readLimited(big.res, 1 * MB), /Feed zu groß/);
  assert.ok(big.sent() < 2 * MB, `gelesen: ${big.sent()} Bytes`);

  const declared = streamResponse(10, { 'content-length': String(5 * MB) });
  await rejectsDe(readLimited(declared.res, 1 * MB), /Feed zu groß/);

  const ok = streamResponse(1000);
  assert.equal((await readLimited(ok.res, 1 * MB)).length, 1000);
  assert.equal(await readLimited(new Response('Grüße ✓'), 100), 'Grüße ✓');
});

test('Podcasts: Webseite, die auf sich selbst zeigt, wird höchstens zweimal geholt', async () => {
  let calls = 0;
  const page = '<html><link rel="alternate" type="application/rss+xml" href="https://a.example.com/"></html>';
  const service = createPodcastService({ fetchImpl: async () => (calls++, new Response(page)) });
  const result = await service.getEpisodes('https://a.example.com/');
  assert.equal(calls, 2);
  assert.equal(result.isWebpage, true);
});

test('Podcasts: zu großer Feed wird abgelehnt', async () => {
  const service = createPodcastService({ fetchImpl: async () => streamResponse(20 * MB).res });
  await rejectsDe(service.getEpisodes('https://b.example.com/'), /Feed zu groß/);
});
