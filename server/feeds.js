// Nachrichten-Feeds: liest RSS- und Atom-Feeds und liefert Titel und die letzten Meldungen (Titel, Link, Zeit).
// Die Artikel selbst öffnet der Browser direkt beim Anbieter, der Server speichert nichts davon.
import { HttpError } from './validate.js';
import { discoverFeeds } from './podcasts.js';
import { safeFetch } from './safefetch.js';
import { decodeXml, elements, openTags, readLimited, safeUrl, stripHtml, tag, tagAttr } from './xml.js';

export const MAX_FEED_BYTES = 2 * 1024 * 1024;
export const MAX_ITEMS = 30;

const toIso = (raw) => {
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

// Atom: bevorzugt <link rel="alternate" href="…">, sonst der erste Link ohne rel.
const atomLink = (entry) => {
  let fallback = '';
  for (const t of openTags(entry, 'link')) {
    const href = tagAttr(t.text, 'href');
    const rel = tagAttr(t.text, 'rel').toLowerCase();
    if (!href) continue;
    if (!rel || rel === 'alternate') return href;
    fallback ||= href;
  }
  return fallback;
};

export function parseNewsFeed(xml, feedUrl = null) {
  const text = String(xml);
  const firstItem = text.search(/<(item|entry)[\s>]/i);
  const header = firstItem === -1 ? text : text.slice(0, firstItem);
  const title = stripHtml(tag(header, 'title')).slice(0, 100) || 'Feed';

  const items = [];
  // RSS hat <item>, Atom <entry>; ein Feed nutzt eines von beiden (das zuerst vorkommende).
  const kind = firstItem === -1 ? 'item' : text.slice(firstItem + 1, firstItem + 6).toLowerCase() === 'entry' ? 'entry' : 'item';
  for (const { inner: body } of elements(text, kind)) {
    const isAtom = kind === 'entry';
    const itemTitle = stripHtml(tag(body, 'title')).slice(0, 250);
    const rawLink = isAtom ? atomLink(body) : tag(body, 'link') || atomLink(body) || tag(body, 'guid');
    const link = safeUrl(decodeXml(rawLink));
    if (!itemTitle || !link) continue;
    items.push({
      title: itemTitle,
      link,
      published: toIso(tag(body, 'pubDate') || tag(body, 'published') || tag(body, 'updated') || tag(body, 'dc:date')),
      summary: stripHtml(tag(body, 'description') || tag(body, 'summary')).slice(0, 200),
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return { title, feedUrl, items };
}

export function createFeedService({ fetchImpl = safeFetch, ttlMs = 5 * 60_000, staleMs = 6 * 3600_000, now = Date.now } = {}) {
  const cache = new Map(); // url -> { at, value }
  const inFlight = new Map();

  async function fetchFeed(url, depth = 0) {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html', 'User-Agent': 'Dashboard-Feedreader' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readLimited(res, MAX_FEED_BYTES);
    if (/<(rss|feed|rdf:RDF)\b/i.test(text)) return parseNewsFeed(text, url);

    // Eine Webseite: genau ein verlinkter Feed wird direkt genommen, sonst melden wir die Kandidaten.
    const discovered = discoverFeeds(text, url);
    if (discovered.length === 1 && depth < 1) return fetchFeed(discovered[0].feedUrl, depth + 1);
    return { discovered, isWebpage: true };
  }

  return {
    async getItems(url) {
      const cached = cache.get(url);
      if (cached && now() - cached.at < ttlMs) return cached.value;
      if (!inFlight.has(url)) {
        inFlight.set(
          url,
          fetchFeed(url)
            .then((data) => {
              if (!data.isWebpage) cache.set(url, { at: now(), value: data });
              return data;
            })
            .finally(() => inFlight.delete(url)),
        );
      }
      try {
        return await inFlight.get(url);
      } catch (err) {
        if (cached && now() - cached.at < staleMs) return cached.value;
        throw new HttpError(502, 'err.feedLoad', { reason: `@${err.message}` });
      }
    },
  };
}
