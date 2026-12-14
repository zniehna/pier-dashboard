// Podcast-Verwaltung und Feed-Parser: liest offizielle Podcast-RSS-Feeds und liefert Metadaten
// samt Episodenliste (Titel, Datum, Dauer, Audio-URL). Audio-Streams werden vom Browser direkt
// von den Servern/CDNs der Anbieter geladen.
import { HttpError } from './validate.js';
import { parseDuration } from './news.js';
import { safeFetch } from './safefetch.js';
import { attr, decodeXml, elements, openTags, readLimited, safeUrl, stripHtml, tag, tagAttr } from './xml.js';

// Grenzen für fremde Feeds: Größe beim Download, Tiefe beim Folgen von Feed-Links auf Webseiten.
// Podcast-Feeds mit langen Shownotes werden schnell groß, deshalb mehr als bei Nachrichten-Feeds.
export const MAX_FEED_BYTES = 5 * 1024 * 1024;
const MAX_DEPTH = 1;

// Für bestehende Importe (Tests, feeds.js) weiter von hier erreichbar.
export { attr, decodeXml, safeUrl, stripHtml, tag };

// Parst einen Podcast-Feed und liefert Metadaten und bis zu 30 aktuelle Episoden
export function parsePodcastFeed(xml, feedUrl = null) {
  const text = String(xml);
  const channel = elements(text, 'channel').next().value;
  const channelXml = channel ? channel.inner : text;

  const title = tag(channelXml, 'title') || 'Podcast';
  const description = stripHtml(tag(channelXml, 'description')).slice(0, 300);
  const image =
    safeUrl(attr(channelXml, 'itunes:image', 'href')) ||
    safeUrl(attr(channelXml, 'googleplay:image', 'href')) ||
    safeUrl(tag(channelXml, 'url')) ||
    '';

  const episodes = [];
  for (const { inner: item } of elements(text, 'item')) {
    const audio = safeUrl(attr(item, 'enclosure', 'url'));
    if (!audio) continue;

    const epTitle = tag(item, 'title') || 'Folge';
    const rawDate = tag(item, 'pubDate');
    const time = rawDate ? Date.parse(rawDate) : NaN;
    const duration = parseDuration(tag(item, 'itunes:duration'));
    const epDesc = stripHtml(tag(item, 'itunes:summary') || tag(item, 'description')).slice(0, 250);

    episodes.push({
      title: epTitle.slice(0, 250),
      published: Number.isFinite(time) ? new Date(time).toISOString() : null,
      duration,
      audioUrl: audio,
      description: epDesc,
    });
    if (episodes.length >= 30) break;
  }

  return {
    title,
    description,
    image,
    feedUrl,
    episodes,
  };
}

// Sucht auf einer HTML-Webseite nach verlinkten Podcast-Feeds (z. B. auf heise.de)
export function discoverFeeds(html, baseUrl) {
  const feeds = [];
  const seen = new Set();
  const add = (urlStr, label) => {
    const resolved = safeUrl(urlStr, baseUrl);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    feeds.push({ title: label.slice(0, 100), feedUrl: resolved });
  };

  // 1. <link rel="alternate" type="application/rss+xml" href="...">
  const text = String(html);
  for (const t of openTags(text, 'link')) {
    if (tagAttr(t.text, 'type').toLowerCase() !== 'application/rss+xml') continue;
    const href = tagAttr(t.text, 'href');
    if (href) add(href, tagAttr(t.text, 'title') || 'Podcast Feed');
  }

  // 2. <a href="..."> mit Hinweisen auf RSS/Feed
  for (const a of elements(text, 'a')) {
    const href = tagAttr(a.open, 'href');
    if (href && /(podigee\.io\/feed|\/feed\/?$|\.rss$|\/rss\/)/i.test(href)) {
      add(href, stripHtml(a.inner) || href);
    }
    if (feeds.length >= 50) break;
  }

  return feeds;
}

export function createPodcastService({ fetchImpl = safeFetch, ttlMs = 10 * 60_000, staleMs = 6 * 3600_000, now = Date.now } = {}) {
  const cache = new Map(); // url -> { at, value }
  const inFlight = new Map();

  async function fetchFeed(url, depth = 0) {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/rss+xml, application/xml, text/xml, text/html' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readLimited(res, MAX_FEED_BYTES);

    // Ist es direkt ein RSS/XML-Feed?
    if (/<(rss|feed|channel)\b/i.test(text)) {
      return parsePodcastFeed(text, url);
    }

    // Wenn HTML: Feeds entdecken
    const discovered = discoverFeeds(text, url);
    if (discovered.length === 1 && depth < MAX_DEPTH) {
      // Wenn genau ein Feed auf der Seite gefunden wurde, diesen direkt laden (nur eine Stufe: Seiten, die auf sich selbst zeigen, enden hier)
      return fetchFeed(discovered[0].feedUrl, depth + 1);
    }
    return { discovered, isWebpage: true };
  }

  return {
    async getEpisodes(url) {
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
        throw new HttpError(502, 'err.podcastLoad', { reason: `@${err.message}` });
      }
    },
    discover(html, baseUrl) {
      return discoverFeeds(html, baseUrl);
    },
  };
}
