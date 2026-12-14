// Nachrichten-Feeds: lädt die Meldungen jedes Feeds erst nach (nur Feeds der angezeigten Seite) und zeigt sie als
// scrollbare Liste. Wird erst geladen, wenn die aktive Seite Feeds enthält oder der Bearbeiten-Modus aktiv ist.
import { api, el } from './lib.js';
import { language, t } from './i18n.js';

const TTL = 5 * 60_000; // Serverseitig 5 Minuten gecached, hier genauso lange im Speicher
const cache = new Map(); // `${id}|${feed_url}` -> { at, data }

const load = (feed) => {
  const key = `${feed.id}|${feed.feed_url}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  return api('GET', `/api/feeds/${feed.id}/items`).then((data) => {
    cache.set(key, { at: Date.now(), data });
    return data;
  });
};

export function ago(iso, now = Date.now()) {
  const time = Date.parse(iso || '');
  if (!Number.isFinite(time)) return '';
  const min = Math.floor((now - time) / 60_000);
  if (min < 1) return t('time.justNow');
  if (min < 60) return t('time.minAgo', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('time.hoursAgo', { n: h });
  const d = Math.floor(h / 24);
  if (d < 7) return d === 1 ? t('time.yesterday') : t('time.daysAgo', { n: d });
  return new Date(time).toLocaleDateString(language(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function drawCard(card, feed, { data, error, editing, openEditor, newTab }) {
  const title = feed.name || data?.title || t('feed.default');
  card.dataset.search = title.toLowerCase();
  const edit = el('button', { class: 'edit-btn edit-only', type: 'button', title: t('feed.edit'), 'aria-label': t('common.edit') }, '✎');
  edit.addEventListener('click', () => openEditor(feed));
  card.replaceChildren(
    el('div', { class: 'feed-head' }, el('span', { class: 'drag edit-only', title: t('common.dragToSort'), 'aria-label': t('common.move') }, '⠿'), el('h3', { class: 'feed-title' }, title), edit),
  );
  if (error) return card.append(el('div', { class: 'feed-hint error' }, t('feed.loadFailed', { error })));
  if (!data) return card.append(el('div', { class: 'feed-hint' }, t('feed.loading')));
  if (!data.items?.length) return card.append(el('div', { class: 'feed-hint' }, t('feed.empty')));

  const link = (item) =>
    el(
      'a',
      { href: item.link, title: item.summary || false, ...(newTab && { target: '_blank', rel: 'noopener noreferrer' }), ...(!newTab && { rel: 'noopener noreferrer' }) },
      el('span', { class: 'feed-item-title' }, item.title),
      el('span', { class: 'feed-item-meta' }, ago(item.published)),
    );
  card.append(
    el('ul', { class: 'feed-list' }, data.items.map((item) => {
      const li = el('li', { class: 'feed-item' }, link(item));
      li.dataset.search = item.title.toLowerCase();
      return li;
    })),
  );
}

export function renderFeeds(container, feeds, { editing, openEditor, newTab, onLoaded }) {
  container.replaceChildren();
  if (!feeds.length) {
    container.append(el('div', { class: 'empty' }, t('feed.none')));
    return;
  }
  for (const feed of feeds) {
    const card = el('article', { class: 'feed-card', 'data-id': feed.id });
    container.append(card);
    const opts = { editing, openEditor, newTab };
    drawCard(card, feed, opts);
    load(feed).then(
      (data) => drawCard(card, feed, { ...opts, data }),
      (err) => drawCard(card, feed, { ...opts, error: err.message }),
    ).then(() => onLoaded?.());
  }
}
