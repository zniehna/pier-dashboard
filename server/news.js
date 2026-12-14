// Aktuelle Nachrichtensendung des Deutschlandfunks: liest den offiziellen Podcast-Feed „Die Nachrichten“ und liefert die neueste
// Sendung (Titel, Zeit, Dauer, MP3-Adresse). Der Browser spielt die MP3 selbst vom Sender ab; dieser Server holt nur den kleinen Feed
// (höchstens einmal pro Minute) und gibt keine fremden Adressen weiter, sondern nur solche der Sender-Domains.
import { HttpError } from './validate.js';
import { attr, elements, readLimited, tag } from './xml.js';

export const DEFAULT_FEED = 'https://www.deutschlandfunk.de/nachrichten-108.xml';
const MAX_FEED_BYTES = 1024 * 1024;
const HOST_RE = /(^|\.)(dradio\.de|deutschlandfunk\.de)$/i;

// "10:00" / "1:02:03" / "600" -> Sekunden (0 = unbekannt)
export function parseDuration(text) {
  const parts = String(text).trim().split(':').map(Number);
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  return Math.round(parts.reduce((total, n) => total * 60 + n, 0));
}

function audioUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && HOST_RE.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

// Neueste Sendung des Feeds oder null. Verlässt sich nicht auf die Reihenfolge, sondern nimmt das jüngste Veröffentlichungsdatum.
export function parseFeed(xml) {
  let best = null;
  for (const { inner: item } of elements(String(xml), 'item')) {
    const url = audioUrl(attr(item, 'enclosure', 'url'));
    const time = Date.parse(tag(item, 'pubDate'));
    if (!url || !Number.isFinite(time)) continue;
    if (!best || time > best.time) {
      best = { time, title: tag(item, 'title').slice(0, 200), duration: parseDuration(tag(item, 'itunes:duration')), url };
    }
  }
  return best && { title: best.title, published: new Date(best.time).toISOString(), duration: best.duration, url: best.url };
}

// feedUrl und fetchImpl sind für Tests austauschbar. Ergebnis wird `ttlMs` gemerkt; bei Fehlern gilt der letzte Stand noch `staleMs`.
export function createNews({ feedUrl = DEFAULT_FEED, fetchImpl = fetch, ttlMs = 60_000, staleMs = 6 * 3600_000, now = Date.now } = {}) {
  let cache = null; // { at, value }
  let pending = null;

  async function load() {
    const res = await fetchImpl(feedUrl, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readLimited(res, MAX_FEED_BYTES);
    const value = parseFeed(text);
    if (!value) throw new Error('err.fetch.noEpisode');
    return value;
  }

  return {
    async latest() {
      if (cache && now() - cache.at < ttlMs) return cache.value;
      pending ??= load()
        .then((value) => {
          cache = { at: now(), value };
          return value;
        })
        .finally(() => {
          pending = null;
        });
      try {
        return await pending;
      } catch (err) {
        if (cache && now() - cache.at < staleMs) return cache.value;
        throw new HttpError(502, 'err.newsDown');
      }
    },
  };
}
