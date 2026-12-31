import { $, api, el, toast } from './lib.js';
import { accountSection, authScreen } from './auth.js';
import { serialQueue } from './queue.js';
import { initI18n, language, t } from './i18n.js';

const MDI_URL = 'https://cdn.jsdelivr.net/npm/@mdi/svg@7.4.47/svg/';
const DI_URL = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/';

const FONTS = {
  system: { label: null, css: null }, // Beschriftung: t('font.system')
  times: { label: 'Times', css: '"Times New Roman", Times, serif' },
  arial: { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  courier: { label: 'Courier', css: '"Courier New", Courier, monospace' },
};

let state = null;
let editing = false;
let query = '';
let sortables = [];
let availableLocales = [];

/* ---------- API ---------- */

// Jede Änderung liefert den kompletten neuen Zustand zurück (Kategorien der offenen Seite; ?page sagt dem Server, welche).
const withPage = (url) => (state?.page ? `${url}${url.includes('?') ? '&' : '?'}page=${state.page}` : url);

async function mutate(method, url, body, { rerender = true, checkSave = false } = {}) {
  state = await api(method, withPage(url), body, { checkSave });
  pageCache.clear(); // eine Änderung kann auch andere Seiten betreffen (Verschieben, Löschen)
  pageCache.set(state.page, pageContent());
  rememberPage();
  if (rerender) render();
}

/* ---------- Seiten ---------- */

// Weitere Seiten werden erst beim Aufruf geladen und dann bis zur nächsten Änderung im Speicher gehalten.
const pageCache = new Map();
const pageContent = () => ({ apps: state.apps, categories: state.categories, podcasts: state.podcasts, feeds: state.feeds });
let switchToken = 0;
const PAGE_KEY = 'dashboard.page';

const savedPage = () => {
  try {
    return Number(localStorage.getItem(PAGE_KEY)) || null;
  } catch {
    return null;
  }
};
const rememberPage = () => {
  try {
    localStorage.setItem(PAGE_KEY, String(state.page));
  } catch {
    // Speicher gesperrt: die Seite wird dann nur nicht gemerkt
  }
};

async function goPage(id) {
  if (!state || id === state.page) return;
  const token = ++switchToken; // schnelle Wechsel hintereinander: nur der letzte zählt
  try {
    if (pageCache.has(id)) {
      state = { ...state, page: id, ...pageCache.get(id) };
    } else {
      const next = await api('GET', `/api/state?page=${id}`);
      if (token !== switchToken) return;
      state = next;
      pageCache.set(state.page, pageContent());
    }
  } catch (err) {
    toast(err.message);
    return;
  }
  rememberPage();
  query = '';
  $('#search').value = '';
  render();
  scrollTo(0, 0);
}

function stepPage(direction) {
  const index = state.pages.findIndex((p) => p.id === state.page) + direction;
  if (index < 0 || index >= state.pages.length) return;
  toast(state.pages[index].name, 1200);
  return goPage(state.pages[index].id);
}

// Reiter (Desktop, Tablet quer) und Linie am oberen Rand (Handy, Tablet hochkant) – welche sichtbar sind, entscheidet das CSS.
function renderPages() {
  const many = state.pages.length > 1;
  const tabs = $('#pageTabs');
  tabs.hidden = !many;
  tabs.replaceChildren(
    ...(many
      ? state.pages.map((p) => {
          const tab = el('button', { class: 'tab', type: 'button', ...(p.id === state.page && { 'aria-current': 'page' }) }, p.name);
          tab.addEventListener('click', () => goPage(p.id));
          return tab;
        })
      : []),
  );
  const line = $('#pageLine');
  line.hidden = !many;
  if (many) {
    const bar = line.firstElementChild;
    bar.style.width = `${100 / state.pages.length}%`;
    bar.style.transform = `translateX(${state.pages.findIndex((p) => p.id === state.page) * 100}%)`;
  }
}

// Wischen nur im mittleren Bereich (weder oben bei den Bedienelementen noch unten bei der Browserleiste noch an den Rändern,
// wo die Zurück-Geste sitzt) und nur auf Touch-Geräten im Hochformat, also dort, wo es keine Reiter gibt.
const swipeMode = matchMedia('(pointer: coarse) and ((orientation: portrait) or (max-height: 500px))');
let swipe = null;
document.addEventListener(
  'touchstart',
  (e) => {
    swipe = null;
    if (!swipeMode.matches || !state || state.pages.length < 2 || editing || dialog.open || e.touches.length !== 1) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const edge = 24;
    if (y < innerHeight * 0.25 || y > innerHeight * 0.75 || x < edge || x > innerWidth - edge) return;
    swipe = { x, y, at: Date.now() };
  },
  { passive: true },
);
document.addEventListener(
  'touchend',
  (e) => {
    const start = swipe;
    swipe = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    // deutlich waagerecht und zügig, damit normales Scrollen nie die Seite wechselt
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || Date.now() - start.at > 600) return;
    stepPage(dx < 0 ? 1 : -1);
  },
  { passive: true },
);
document.addEventListener('touchcancel', () => (swipe = null), { passive: true });
// Wer Pier länger im Hintergrund hatte, bekommt die Seiten beim Zurückkehren frisch (Änderungen von anderen Geräten).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  pageCache.clear();
  refreshLocal();
});

// Wechselt das Netz (WLAN → Mobilfunk), ändern sich die Adressen der Anwendungen: den Zustand der offenen Seite neu holen.
async function refreshLocal() {
  if (!state) return;
  try {
    const next = await api('GET', withPage('/api/state'));
    if (next.local === state.local) return;
    state = next;
    pageCache.clear();
    pageCache.set(state.page, pageContent());
    render();
  } catch {
    // offline: die Links bleiben, wie sie sind
  }
}

/* ---------- Icons ---------- */

const hue = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

function letterIcon(name) {
  const node = el('span', { class: 'icon letter' }, (name.trim()[0] ?? '?').toUpperCase());
  node.style.background = `hsl(${hue(name)} 45% 42%)`;
  return node;
}

// Ohne Icon-Angabe gibt es kein Icon (null), damit kein Platz verbraucht wird.
function iconEl(item) {
  const spec = item.icon || '';
  let match;
  if ((match = /^mdi:([a-z0-9-]+)$/i.exec(spec))) {
    const node = el('span', { class: 'icon mask', 'aria-hidden': 'true' });
    node.style.setProperty('--mask', `url(${MDI_URL}${match[1]}.svg)`);
    return node;
  }
  let src = null;
  let fallbackSrc = null;
  if ((match = /^di:([a-z0-9._-]+)$/i.exec(spec))) {
    src = `${DI_URL}svg/${match[1]}.svg`;
    fallbackSrc = `${DI_URL}png/${match[1]}.png`;
  } else if (/^https?:\/\//i.test(spec)) {
    src = spec;
  }
  if (!src) return null;

  const wrap = el('span', { class: 'icon', 'aria-hidden': 'true' });
  const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => {
    if (fallbackSrc && img.getAttribute('src') !== fallbackSrc) img.src = fallbackSrc;
    else wrap.replaceWith(letterIcon(item.name));
  });
  wrap.append(img);
  return wrap;
}

// Namen der Dashboard Icons für die Autovervollständigung. Parallele Aufrufe teilen sich einen Abruf; schlägt er fehl,
// gibt es beim nächsten Mal einen neuen Versuch (die Autovervollständigung ist optional).
let iconNamesRequest = null;
function loadIconNames() {
  iconNamesRequest ??= (async () => {
    const res = await fetch(`${DI_URL}tree.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tree = await res.json();
    const files = Array.isArray(tree) ? tree : (tree.svg ?? tree.png ?? []);
    return files.map((f) => String(f).replace(/\.(svg|png|webp)$/i, ''));
  })().catch(() => {
    iconNamesRequest = null;
    return [];
  });
  return iconNamesRequest;
}

// Schlägt ein Dashboard-Icon vor, wenn Name oder Host der Adresse exakt zu einem Icon-Namen passen (sonst ''). Bewusst streng:
// lieber kein Vorschlag als ein falsches Icon. Wird nur beim Anlegen und beim Import benutzt, die Liste lädt erst dann.
const GENERIC_LABELS = new Set(['www', 'com', 'de', 'net', 'org', 'io', 'local', 'lan', 'home', 'intern', 'app', 'web', 'localhost']);
const slug = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function suggestIconFrom(names, name, url) {
  const known = new Set(names);
  const candidates = [slug(name), slug(name).replace(/-/g, ''), slug(String(name).split(/\s+/)[0] ?? '')];
  try {
    const host = new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname;
    if (!/^[\d.]+$/.test(host) && !host.includes(':')) {
      candidates.push(...host.split('.').filter((l) => l.length >= 3 && !GENERIC_LABELS.has(l)));
    }
  } catch {
    // keine gültige Adresse: nur der Name zählt
  }
  const hit = candidates.find((c) => c && known.has(c));
  return hit ? `di:${hit}` : '';
}

async function suggestIcon(name, url) {
  if (!String(name).trim() && !String(url).trim()) return '';
  return suggestIconFrom(await loadIconNames(), name, url);
}

// Eine einzige Datalist für alle Dialoge. Sie hängt am body, damit sie das Austauschen der Dialoginhalte überlebt.
async function fillIconNames() {
  let list = $('#iconNames');
  if (!list) {
    list = el('datalist', { id: 'iconNames' });
    document.body.append(list);
  }
  if (list.childElementCount || list.dataset.loading) return;
  list.dataset.loading = '1';
  try {
    const names = await loadIconNames();
    list.replaceChildren(...names.map((n) => el('option', { value: `di:${n}` })));
  } finally {
    delete list.dataset.loading;
  }
}

/* ---------- Rendering ---------- */

// Gelbes „N“ neben der Uhr, solange es eine Notiz gibt.
// Geräte ohne Maus/Tastatur (Handy, Tablet) haben keine Taste N: dort steht das „N“ immer da (ohne Notiz nur als Umriss).
// Dieselbe Erkennung wie beim Autofokus der Suche: „Desktop“ = Maus mit Hover; alles andere gilt als Touch.
const desktop = matchMedia('(hover: hover) and (pointer: fine)');
function renderNoteMark() {
  const mark = $('#noteMark');
  mark.hidden = !state.hasNote && desktop.matches;
  mark.classList.toggle('empty', !state.hasNote);
  mark.title = state.hasNote ? t('note.open') : t('note.new');
}

// Notizseite (Taste N, auch Alt+N im Suchfeld; Esc schließt und speichert): Code und Inhalt werden erst beim Öffnen geladen.
let notesModule = null;
async function openNotes() {
  if (!state) return;
  notesModule ??= import('./notes.js');
  const m = await notesModule;
  m.openNote({ onChange: (has) => { state.hasNote = has; renderNoteMark(); } });
}
$('#noteMark').addEventListener('click', openNotes);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.repeat || document.querySelector('dialog[open]')) return;
  const active = document.activeElement;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(active?.tagName) || active?.isContentEditable;
  if ((e.key === 'n' && !e.altKey && !e.shiftKey && !inField) || (e.altKey && e.code === 'KeyN')) {
    e.preventDefault();
    openNotes();
  }
});

function applySettings() {
  const { theme, accent, title } = state.settings;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--accent', accent);
  document.title = title;
  $('#clock').hidden = !state.settings.showClock;
  const root = document.documentElement.style;
  root.setProperty('--font-size', `${state.settings.fontSize}px`);
  root.setProperty('--feed-cols', state.settings.feedColumns);
  root.setProperty('--feed-rows', state.settings.feedRows);
  if (FONTS[state.settings.fontFamily]) root.setProperty('--font', FONTS[state.settings.fontFamily].css);
  else root.removeProperty('--font');
  document.documentElement.classList.toggle('mono-icons', Boolean(state.settings.monochromeIcons));
  applyNews();
  renderNoteMark();
  tickClock();
}

// Nachrichten-Knopf: sein Code wird erst geladen, wenn der Knopf eingeschaltet ist (und nach dem Seitenaufbau).
let newsModule = null;
// 'auto' (Standard): nur bei deutscher Oberfläche an, der Knopf spielt den Deutschlandfunk.
function newsEnabled() {
  const v = state.settings.newsButton;
  return v === 'auto' ? language().split('-')[0] === 'de' : Boolean(v);
}
function applyNews() {
  const on = newsEnabled();
  $('#newsBtn').hidden = !on;
  if (on) {
    newsModule ??= import('./news.js').then((m) => (m.initNews($('#newsBtn')), m));
  } else {
    newsModule?.then((m) => m.stopNews());
  }
}

// Anwendungen mit externer Adresse: Wer nicht im Heimnetz ist (der Server meldet `local`), bekommt die externe Adresse.
const hrefOf = (item) => (!state.local && item.url_ext ? item.url_ext : item.url);

function linkAttrs(item) {
  return {
    href: hrefOf(item),
    ...(state.settings.newTab && { target: '_blank', rel: 'noopener noreferrer' }),
  };
}

const dragHandle = () => el('span', { class: 'drag', title: t('common.dragToSort'), 'aria-label': t('common.move') }, '⠿');
const editButton = (label) => el('button', { class: 'edit-btn', type: 'button', 'aria-label': label, title: label }, '✎');

function appTile(app) {
  const tile = el(
    'a',
    {
      class: 'tile',
      ...linkAttrs(app),
      ...(app.description && { title: app.description }),
      'data-id': app.id,
      'data-search': `${app.name} ${app.url} ${app.url_ext ?? ''} ${app.description}`.toLowerCase(),
    },
    iconEl(app),
    el('span', { class: 'name' }, app.name),
    dragHandle(),
    editButton(t('edit.app')),
  );
  tile.addEventListener('click', (e) => {
    if (!editing) return;
    e.preventDefault();
    openEditor('apps', app);
  });
  return tile;
}

function bookmarkRow(bookmark) {
  const row = el(
    'a',
    { class: 'link', ...linkAttrs(bookmark), 'data-search': `${bookmark.name} ${bookmark.url}`.toLowerCase() },
    iconEl(bookmark),
    el('span', { class: 'name' }, bookmark.name),
    dragHandle(),
    editButton(t('edit.bookmark')),
  );
  row.addEventListener('click', (e) => {
    if (!editing) return;
    e.preventDefault();
    openEditor('bookmarks', bookmark);
  });
  return el('li', { 'data-id': bookmark.id }, row);
}

function categoryCard(category) {
  const edit = editButton(t('edit.category'));
  edit.addEventListener('click', () => openEditor('categories', category));
  const add = el('button', { class: 'edit-btn', type: 'button', title: t('add.bookmark'), 'aria-label': t('add.bookmark') }, '＋');
  add.addEventListener('click', () => openEditor('bookmarks', null, { category_id: category.id }));

  return el(
    'article',
    { class: 'cat', 'data-id': category.id, 'data-search': category.name.toLowerCase() },
    el('div', { class: 'cat-head' }, dragHandle(), el('h3', {}, category.name), add, edit),
    el('ul', { class: 'links', 'data-category': category.id }, category.bookmarks.map(bookmarkRow)),
  );
}

function sectionHead(title, addLabel, onAdd) {
  const add = el('button', { class: 'btn small edit-only', type: 'button' }, `＋ ${addLabel}`);
  add.addEventListener('click', onAdd);
  return el('div', { class: 'section-head' }, el('h2', {}, title), add);
}

function render() {
  applySettings();
  renderPages();
  document.body.classList.toggle('editing', editing);
  $('#editBtn').setAttribute('aria-pressed', String(editing));
  $('#editBtn').title = editing ? t('edit.stop') : t('common.edit');

  const main = $('#main');
  main.replaceChildren();

  const podcasts = state.podcasts || [];
  const feeds = state.feeds || [];
  const empty = !state.apps.length && !state.categories.length && !podcasts.length && !feeds.length;
  if (empty && !editing) {
    main.append(
      el('div', { class: 'empty' }, t('empty.nothing')),
    );
  } else {
    const sections = [];
    if (state.apps.length || editing) {
      sections.push(
        el(
          'section',
          { class: 'section', id: 'appsSection' },
          sectionHead(t('group.apps'), t('type.app'), () => openEditor('apps')),
          el('div', { class: 'tiles', id: 'tiles' }, state.apps.map(appTile)),
        ),
      );
    }
    if (state.categories.length || editing) {
      sections.push(
        el(
          'section',
          { class: 'section', id: 'catsSection' },
          sectionHead(t('group.bookmarks'), t('type.category'), () => openEditor('categories')),
          el('div', { class: 'cats', id: 'cats' }, state.categories.map(categoryCard)),
        ),
      );
    }
    if (podcasts.length || editing) {
      const podcastContainer = el('div', { class: 'podcasts', id: 'podcasts' });
      sections.push(
        el(
          'section',
          { class: 'section', id: 'podcastsSection' },
          sectionHead(t('group.podcasts'), t('type.podcast'), () => openEditor('podcasts')),
          podcastContainer,
        ),
      );
      import('./podcasts.js').then((m) => {
        m.renderPodcasts(podcastContainer, podcasts, {
          editing,
          openEditor: (po) => openEditor('podcasts', po),
        });
        setupSorting();
      });
    }
    if (feeds.length || editing) {
      const feedContainer = el('div', { class: 'feeds', id: 'feeds' });
      sections.push(
        el(
          'section',
          { class: 'section', id: 'feedsSection' },
          sectionHead(t('group.news'), t('type.feed'), () => openEditor('feeds')),
          feedContainer,
        ),
      );
      import('./feeds.js').then((m) => {
        m.renderFeeds(feedContainer, feeds, {
          editing,
          newTab: Boolean(state.settings.newTab),
          openEditor: (f) => openEditor('feeds', f),
          onLoaded: applyFilter,
        });
        setupSorting();
        applyFilter();
      });
    }
    main.append(...sections);
  }
  setupSorting();
  fitCategoryWidth();
  applyFilter();
  applyStatus();
}

// Erreichbarkeits-Punkte (Einstellung `showStatus`); im eigenen Netz wird geprüft, von außen sind interne Adressen rot.
let statusModule = null;
function applyStatus() {
  if (state.settings.showStatus) {
    statusModule ??= import('./status.js?v=0.2.6');
    statusModule.then((m) => m.updateStatus());
  } else {
    statusModule?.then((m) => m.clearStatus());
  }
}

// Mindestbreite von Kategorie-Karten und Anwendungs-Feldern = breitester Eintrag, begrenzt auf einen sinnvollen Bereich.
// Das steht als Inline-Style auf #tiles/#cats und gilt auch im Bearbeitungsmodus (Griff und Stift sind dann schon gemessen);
// Mindestbreiten per CSS (--cat/--app) würden davon überschrieben und gehören deshalb nicht ins Stylesheet.
const APP_MIN = 110;
const APP_MAX = 240;
const CAT_MIN = 150;
const CAT_MAX = 460;
const clampApp = (w) => `${Math.min(APP_MAX, Math.max(APP_MIN, Math.ceil(w) + 2))}px`;
const clampCat = (w) => `${Math.min(CAT_MAX, Math.max(CAT_MIN, Math.ceil(w) + 2))}px`;

// Natürliche Textbreite, unabhängig von der aktuellen Boxbreite (scrollWidth wäre nie kleiner als die Box).
const range = document.createRange();
function textWidth(node) {
  range.selectNodeContents(node);
  return Math.ceil(range.getBoundingClientRect().width);
}
const rowWidth = (row, name) => row.offsetWidth - name.offsetWidth + textWidth(name);

function fitCategoryWidth() {
  const tiles = $('#tiles');
  // Während der Suche sind ausgeblendete Kacheln nicht messbar.
  if (tiles && !tiles.querySelector('.tile[hidden]')) {
    let widest = 0;
    // Auch beim ersten Rendern Platz für später eintreffende Statuspunkte messen.
    tiles.classList.toggle('measure-status', state.settings.showStatus);
    for (const tile of tiles.children) widest = Math.max(widest, rowWidth(tile, tile.querySelector('.name')));
    tiles.classList.remove('measure-status');
    tiles.style.setProperty('--app', clampApp(widest));
  }
  const cats = $('#cats');
  if (!cats) return;
  let widest = 0;
  for (const card of cats.children) {
    const links = card.querySelector('.links');
    const chrome = card.offsetWidth - links.offsetWidth;
    const head = card.querySelector('.cat-head');
    let inner = rowWidth(head, head.querySelector('h3'));
    for (const link of links.querySelectorAll('.link')) inner = Math.max(inner, rowWidth(link, link.querySelector('.name')));
    widest = Math.max(widest, chrome + inner);
  }
  cats.style.setProperty('--cat', clampCat(widest));
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fitCategoryWidth, 100);
});
document.fonts?.ready?.then(fitCategoryWidth);
document.addEventListener('dashboard:status', fitCategoryWidth);

/* ---------- Drag & Drop ---------- */

function setupSorting() {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  if (!editing || typeof Sortable === 'undefined') return;

  const common = { animation: 150, ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen', handle: '.drag', forceFallback: false };
  const ids = (container) => [...container.children].map((n) => Number(n.dataset.id));

  const tiles = $('#tiles');
  if (tiles) {
    sortables.push(
      new Sortable(tiles, { ...common, onEnd: () => saveOrder('apps', ids(tiles)) }),
    );
  }
  const cats = $('#cats');
  if (cats) {
    sortables.push(
      new Sortable(cats, { ...common, onEnd: () => saveOrder('categories', ids(cats)) }),
    );
  }
  const podcasts = $('#podcasts');
  if (podcasts) {
    sortables.push(
      new Sortable(podcasts, { ...common, onEnd: () => saveOrder('podcasts', ids(podcasts)) }),
    );
  }
  const feeds = $('#feeds');
  if (feeds) {
    sortables.push(
      new Sortable(feeds, { ...common, onEnd: () => saveOrder('feeds', ids(feeds)) }),
    );
  }
  for (const list of document.querySelectorAll('.links')) {
    sortables.push(
      new Sortable(list, {
        ...common,
        group: 'bookmarks',
        onEnd: (evt) => {
          for (const target of new Set([evt.from, evt.to])) {
            saveOrder('bookmarks', ids(target), Number(target.dataset.category));
          }
        },
      }),
    );
  }
}

// Speichern der Reihenfolge strikt nacheinander: Beim Verschieben zwischen Kategorien gehen zwei Requests raus, und die Antwort
// des letzten ersetzt den lokalen Zustand. Parallel könnte ein älterer Zwischenstand zuletzt ankommen.
const queueOrder = serialQueue();
function saveOrder(type, ids, categoryId) {
  return queueOrder(async () => {
    try {
      await mutate('PUT', `/api/order/${type}`, { ids, categoryId }, { rerender: false });
    } catch (err) {
      toast(err.message);
      render();
    }
  });
}

/* ---------- Suche ---------- */

function applyFilter() {
  const q = query.trim().toLowerCase();
  const match = (node) => !q || node.dataset.search.includes(q);

  let visible = 0;
  for (const tile of document.querySelectorAll('.tile')) {
    const show = match(tile);
    tile.hidden = !show;
    visible += show;
  }
  for (const card of document.querySelectorAll('.cat')) {
    const rows = [...card.querySelectorAll('.links > li')];
    const categoryMatches = match(card);
    let shown = 0;
    for (const row of rows) {
      const show = categoryMatches || match(row.firstElementChild);
      row.hidden = !show;
      shown += show;
    }
    card.hidden = q && !shown && !categoryMatches;
    visible += shown;
  }
  for (const card of document.querySelectorAll('.podcast-card')) {
    const show = !q || (card.dataset.search || card.textContent).toLowerCase().includes(q);
    card.hidden = !show;
    visible += show;
  }
  for (const card of document.querySelectorAll('.feed-card')) {
    const titleMatches = !q || (card.dataset.search || '').includes(q);
    let shown = 0;
    for (const li of card.querySelectorAll('.feed-list > li')) {
      const show = titleMatches || (li.dataset.search || '').includes(q);
      li.hidden = !show;
      shown += show;
    }
    // Ein Feed ohne geladene Meldungen bleibt nur bei Treffer im Namen sichtbar.
    card.hidden = Boolean(q) && !titleMatches && !shown;
    visible += shown || (titleMatches && q ? 1 : 0);
  }
  for (const [id, selector] of [['appsSection', '.tile'], ['catsSection', '.cat'], ['podcastsSection', '.podcast-card'], ['feedsSection', '.feed-card']]) {
    const section = document.getElementById(id);
    if (section) section.hidden = Boolean(q) && ![...section.querySelectorAll(selector)].some((n) => !n.hidden);
  }
}

function searchOnWeb(text) {
  const target = state.settings.searchEngine.replace('%s', encodeURIComponent(text));
  if (state.settings.newTab) window.open(target, '_blank', 'noopener');
  else location.href = target;
}

$('#search').addEventListener('input', (e) => {
  query = e.target.value;
  applyFilter();
});

$('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.target.value = query = '';
    applyFilter();
    e.target.blur();
  } else if (e.key === 'Enter' && query.trim() && !editing) {
    const first = [...document.querySelectorAll('.tile, .links > li > a')].find((n) => !n.closest('[hidden]'));
    if (first) first.click();
    else searchOnWeb(query.trim());
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    $('#search').focus();
  }
});

/* ---------- Begrüßung ---------- */

// Uhr und Begrüßung in der gewählten Zeitzone („auto“ = die des Browsers). Manche Browser (Firefox mit Fingerabdruckschutz) melden
// fälschlich UTC; deshalb ist Europe/Berlin voreingestellt. Eine Zone, die der Browser nicht kennt, fällt auf seine eigene zurück.
function clockZone() {
  const zone = state?.settings.timeZone;
  if (!zone || zone === 'auto') return undefined;
  try {
    new Intl.DateTimeFormat(language(), { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

function tickClock() {
  const now = new Date();
  const timeZone = clockZone();
  $('#clock').textContent = now.toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit', timeZone });
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).formatToParts(now).find((p) => p.type === 'hour').value);
  const hello = t(hour < 5 ? 'greet.night' : hour < 11 ? 'greet.morning' : hour < 17 ? 'greet.day' : 'greet.evening');
  const date = now.toLocaleDateString(language(), { weekday: 'long', day: 'numeric', month: 'long', timeZone });
  $('#greeting').textContent = `${hello} · ${date}`;
}
setInterval(tickClock, 15_000);

/* ---------- Dialoge ---------- */

const dialog = $('#dialog');
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close();
});

function field(label, input, hint) {
  return el('label', {}, label, input, hint && el('span', { class: 'hint' }, hint));
}

function textInput(name, value, extra = {}) {
  return el('input', { id: extra.id || `field-${name}`, class: 'field', name, value: value ?? '', autocomplete: 'off', ...extra });
}

function iconField(initial, getName) {
  const input = textInput('icon', initial, { list: 'iconNames', placeholder: t('icon.placeholder'), autocapitalize: 'off', spellcheck: 'false' });
  const preview = el('span', { class: 'preview' });
  const refresh = () => preview.replaceChildren(...[iconEl({ icon: input.value.trim(), name: getName() || '?' })].filter(Boolean));
  let touched = false; // vom Nutzer selbst angefasst: nie mehr automatisch überschreiben
  input.addEventListener('input', () => {
    touched = true;
    refresh();
  });
  input.addEventListener('focus', fillIconNames);
  refresh();

  // Beim Anlegen: leeres Feld mit passendem di:-Icon vorbelegen.
  const autofill = async (name, url) => {
    if (touched || input.value) return;
    const hit = await suggestIcon(name, url);
    if (hit && !touched && !input.value) {
      input.value = hit;
      refresh();
    }
  };

  const node = el(
    'label',
    {},
    t('field.icon'),
    el('div', { class: 'row' }, preview, input),
    el('span', { class: 'hint' }, t('icon.hint')),
  );
  return { node, input, autofill };
}

const TYPES = {
  apps: { title: '@type.app', icon: true, url: true, url_ext: true, description: true, page: true },
  bookmarks: { title: '@type.bookmark', icon: true, url: true, category: true },
  categories: { title: '@type.category', page: true },
  podcasts: { title: '@type.podcast', feed_url: true, page: true },
  feeds: { title: '@type.feed', feed_url: true, page: true },
};

function openEditor(type, item = null, defaults = {}) {
  const cfg = TYPES[type];
  const data = item ?? defaults;
  const error = el('div', { class: 'error', role: 'alert' });

  const name = textInput('name', data.name, { required: !cfg.feed_url, maxlength: 100, autocapitalize: 'sentences', placeholder: cfg.feed_url ? t('dlg.nameFromFeed') : '' });
  const urlExt = cfg.url_ext && textInput('url_ext', data.url_ext, { type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://… (optional)' });
  const url = cfg.url && textInput('url', data.url, { required: true, type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://…' });
  const feedUrl = cfg.feed_url && textInput('feed_url', data.feed_url, { required: true, type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://…' });
  const description = cfg.description && textInput('description', data.description, { maxlength: 200 });
  const icon = cfg.icon && iconField(data.icon, () => name.value);
  const category =
    cfg.category &&
    el(
      'select',
      { id: 'field-category_id', class: 'field', name: 'category_id' },
      state.categories.map((c) => el('option', { value: c.id, selected: c.id === data.category_id }, c.name)),
    );

  if (icon && !item) {
    const suggest = () => icon.autofill(name.value, url ? url.value : '');
    name.addEventListener('change', suggest);
    url?.addEventListener('change', suggest);
  }

  if (cfg.feed_url && !item) {
    feedUrl.addEventListener('change', async () => {
      const val = feedUrl.value.trim();
      if (!val) return;
      try {
        const res = await api('POST', `/api/${type}/discover`, { url: val });
        if (res.title && !name.value.trim()) name.value = res.title;
        if (res.feedUrl && res.feedUrl !== val) feedUrl.value = res.feedUrl;
      } catch {
        // Feed-Erkennung ist optional
      }
    });
  }

  const page =
    cfg.page &&
    state.pages.length > 1 &&
    el(
      'select',
      { class: 'field', name: 'page_id' },
      state.pages.map((p) => el('option', { value: p.id, selected: p.id === (item?.page_id ?? state.page) }, p.name)),
    );

  if (cfg.category && !state.categories.length) {
    toast(t('dlg.needCategory'));
    return;
  }

  const cancel = el('button', { class: 'btn', type: 'button' }, t('common.cancel'));
  cancel.addEventListener('click', () => dialog.close());
  const remove =
    item &&
    el('button', { class: 'btn danger', type: 'button' }, t('common.delete'));
  remove?.addEventListener('click', async () => {
    const withBookmarks = type === 'categories' ? item.bookmarks.length : 0;
    const label = item.name || t(type === 'podcasts' ? 'confirm.thisPodcast' : type === 'feeds' ? 'confirm.thisFeed' : 'confirm.entry');
    if (!confirm(t(withBookmarks ? 'confirm.deleteWith' : 'confirm.delete', { label, n: withBookmarks }))) return;
    try {
      await mutate('DELETE', `/api/${type}/${item.id}`);
      dialog.close();
    } catch (err) {
      error.textContent = err.message;
    }
  });

  const form = el(
    'form',
    { method: 'dialog' },
    el('h2', {}, t(item ? 'dlg.editTitle' : 'dlg.addTitle', { type: cfg.title })),
    field(cfg.feed_url ? t('dlg.nameOpt') : t('field.name'), name),
    url && field(cfg.url_ext ? t('dlg.addrLocal') : t('field.address'), url),
    urlExt && field(t('dlg.addrExt'), urlExt, t('dlg.addrExtHint')),
    feedUrl && field(t('dlg.feedUrl'), feedUrl),
    description && field(t('dlg.descOpt'), description),
    icon?.node,
    category && field(t('field.category'), category),
    page && field(t('field.page'), page),
    error,
    el('div', { class: 'actions' }, remove, el('span', { class: 'spacer' }), cancel, el('button', { class: 'btn primary', type: 'submit' }, t('common.save'))),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { name: name.value };
    if (url) body.url = url.value;
    if (urlExt) body.url_ext = urlExt.value;
    if (feedUrl) body.feed_url = feedUrl.value;
    if (description) body.description = description.value;
    if (icon) body.icon = icon.input.value;
    if (category) body.category_id = Number(category.value);
    if (page) body.page_id = Number(page.value);
    const save = form.querySelector('button[type="submit"]');
    if (save.disabled) return;
    save.disabled = true;
    error.textContent = '';
    try {
      const before = state.page;
      await mutate(item ? 'PUT' : 'POST', item ? `/api/${type}/${item.id}` : `/api/${type}`, body, { checkSave: true });
      dialog.close();
      if (page && before === state.page && Number(page.value) !== state.page) toast(t('toast.movedTo', { name: state.pages.find((p) => p.id === Number(page.value))?.name }));
    } catch (err) {
      error.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });

  dialog.replaceChildren(form);
  dialog.showModal();
  if (!item) name.focus();
}

// Seiten anlegen, umbenennen, ordnen und löschen. Jede Änderung wird sofort gespeichert.
function openPages() {
  const error = el('div', { class: 'error', role: 'alert' });
  const list = el('div', { class: 'dialog-body-list', style: 'display:grid;gap:8px' });

  const run = async (action) => {
    error.textContent = '';
    try {
      await action();
      draw();
    } catch (err) {
      error.textContent = err.message;
      draw();
    }
  };

  const draw = () => {
    const ids = state.pages.map((p) => p.id);
    list.replaceChildren(
      ...state.pages.map((p, i) => {
        const name = textInput('name', p.name, { maxlength: 100, 'aria-label': t('pages.nameLabel') });
        name.addEventListener('change', () => run(() => mutate('PUT', `/api/pages/${p.id}`, { name: name.value })));
        const move = (by) => () => {
          const next = [...ids];
          [next[i], next[i + by]] = [next[i + by], next[i]];
          return run(() => mutate('PUT', '/api/order/pages', { ids: next }));
        };
        const up = el('button', { class: 'btn small', type: 'button', 'aria-label': t('pages.up'), disabled: i === 0 }, '↑');
        const down = el('button', { class: 'btn small', type: 'button', 'aria-label': t('pages.down'), disabled: i === ids.length - 1 }, '↓');
        const del = el('button', { class: 'btn small danger', type: 'button', 'aria-label': t('pages.delete'), disabled: ids.length < 2 }, '✕');
        up.addEventListener('click', move(-1));
        down.addEventListener('click', move(1));
        del.addEventListener('click', () => {
          if (!confirm(t('pages.confirmDelete', { name: p.name }))) return;
          run(() => mutate('DELETE', `/api/pages/${p.id}`));
        });
        return el('div', { class: 'page-row' }, name, up, down, del);
      }),
    );
  };

  const fresh = textInput('new', '', { maxlength: 100, placeholder: t('pages.newPlaceholder') });
  const add = el('button', { class: 'btn small', type: 'button' }, t('pages.add'));
  add.addEventListener('click', () => {
    if (!fresh.value.trim()) return;
    run(async () => {
      await mutate('POST', '/api/pages', { name: fresh.value });
      fresh.value = '';
    });
  });
  const done = el('button', { class: 'btn primary', type: 'button' }, t('common.done'));
  done.addEventListener('click', () => dialog.close());

  draw();
  dialog.replaceChildren(
    el(
      'div',
      { class: 'dialog-body' },
      el('h2', {}, t('group.pages')),
      el('p', { class: 'hint' }, t('pages.intro')),
      list,
      el('div', { class: 'page-row' }, fresh, add),
      error,
      el('div', { class: 'actions' }, done),
    ),
  );
  if (!dialog.open) dialog.showModal();
}

function openSettings() {
  const s = state.settings;
  const title = textInput('title', s.title, { maxlength: 60 });
  title.autofocus = true;
  const theme = el(
    'select',
    { id: 'setting-theme', name: 'theme', class: 'field' },
    [['auto', t('theme.auto')], ['dark', t('theme.dark')], ['light', t('theme.light')]].map(([v, label]) => el('option', { value: v, selected: v === s.theme }, label)),
  );
  const accent = el('input', { id: 'setting-accent', name: 'accent', class: 'color-input', type: 'color', value: s.accent });
  const accentVal = el('span', { class: 'color-val' }, s.accent);
  accent.addEventListener('input', () => { accentVal.textContent = accent.value; });
  const accentPicker = el('div', { class: 'color-picker' }, accent, accentVal);
  const engine = textInput('searchEngine', s.searchEngine, { inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
  const newTab = el('input', { id: 'setting-newTab', name: 'newTab', type: 'checkbox', checked: s.newTab });
  const clock = el('input', { id: 'setting-showClock', name: 'showClock', type: 'checkbox', checked: s.showClock });
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'UTC'];
  const zoneList = ['Europe/Berlin', ...zones.filter((z) => z !== 'Europe/Berlin' && z.includes('/'))];
  if (s.timeZone !== 'auto' && !zoneList.includes(s.timeZone)) zoneList.push(s.timeZone);
  const timeZone = el(
    'select',
    { id: 'setting-timeZone', name: 'timeZone', class: 'field' },
    el('option', { value: 'auto', selected: s.timeZone === 'auto' }, t('settings.tzAuto')),
    zoneList.map((z) => el('option', { value: z, selected: z === s.timeZone }, z.replace(/_/g, ' '))),
  );
  const languageSelect = el(
    'select',
    { id: 'setting-language', name: 'language', class: 'field' },
    el('option', { value: 'auto', selected: s.language === 'auto' }, t('settings.langAuto')),
    availableLocales.map((l) => el('option', { value: l.code, selected: l.code === s.language }, l.name)),
  );
  const fontFamily = el(
    'select',
    { id: 'setting-fontFamily', name: 'fontFamily', class: 'field' },
    Object.entries(FONTS).map(([v, f]) => el('option', { value: v, selected: v === s.fontFamily }, f.label ?? t('font.system'))),
  );
  const fontSize = el('input', { id: 'setting-fontSize', name: 'fontSize', class: 'field', type: 'number', min: '10', max: '28', step: '1', inputmode: 'numeric', value: String(s.fontSize) });
  const feedColumns = el('input', { id: 'setting-feedColumns', name: 'feedColumns', class: 'field', type: 'number', min: '1', max: '6', step: '1', inputmode: 'numeric', value: String(s.feedColumns) });
  const feedRows = el('input', { id: 'setting-feedRows', name: 'feedRows', class: 'field', type: 'number', min: '2', max: '15', step: '1', inputmode: 'numeric', value: String(s.feedRows) });
  const mono = el('input', { id: 'setting-monochromeIcons', name: 'monochromeIcons', type: 'checkbox', checked: s.monochromeIcons });
  const showStatus = el('input', { id: 'setting-showStatus', name: 'showStatus', type: 'checkbox', checked: s.showStatus });
  const newsBtn = el(
    'select',
    { id: 'setting-newsButton', name: 'newsButton', class: 'field' },
    ['auto', 'true', 'false'].map((v) => el('option', { value: v, selected: v === String(s.newsButton) }, t(`settings.news.${v}`))),
  );
  const server = state.server;
  const hosts = server && textInput('allowedHosts', server.allowedHosts, { autocapitalize: 'off', spellcheck: 'false', placeholder: 'pier.example.com, *.example.com' });
  const error = el('div', { class: 'error', role: 'alert' });

  const noteBtn = el('button', { class: 'btn small', type: 'button' }, t('settings.openNote'));
  noteBtn.addEventListener('click', () => {
    dialog.close();
    openNotes();
  });
  const pagesBtn = el('button', { class: 'btn small', type: 'button' }, t('settings.managePages'));
  pagesBtn.addEventListener('click', openPages);
  const exportLink = el('a', { class: 'btn small', href: '/api/export', download: '' }, t('settings.export'));
  const importFile = el('input', { id: 'setting-importFile', name: 'importFile', type: 'file', accept: '.html,.htm,text/html,.json,application/json', hidden: true });
  const importBtn = el('button', { class: 'btn small', type: 'button' }, t('settings.importBtn'));
  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async () => {
    const [file] = importFile.files;
    importFile.value = '';
    if (!file) return;
    error.textContent = '';
    try {
      // Der Import-Code wird erst jetzt geladen, der Seitenaufruf bleibt davon unberührt.
      const { runImport } = await import('./import.js?v=0.2.3');
      await runImport(await file.text(), { dialog, getState: () => state, getOverview: () => api('GET', '/api/overview'), mutate, toast, loadIconNames, suggestIconFrom });
    } catch (err) {
      const message = t('imp.failed', { reason: err.message });
      if (error.isConnected && dialog.open) error.textContent = message;
      else toast(message);
    } finally {
      importFile.value = '';
    }
  });

  const cancel = el('button', { class: 'btn', type: 'button' }, t('common.cancel'));
  cancel.addEventListener('click', () => dialog.close());

  const form = el(
    'form',
    { method: 'dialog' },
    el('h2', {}, t('settings.title'), state.version && el('a', {
      class: 'settings-version',
      href: `https://github.com/zniehna/pier-dashboard/releases/tag/v${encodeURIComponent(state.version)}`,
      target: '_blank', rel: 'noopener noreferrer',
      title: t('settings.releaseNotes'),
    }, `v${state.version}`)),
    field(t('field.title'), title),
      field(t('field.language'), languageSelect),
    el('div', { class: 'grid-fields' }, field(t('field.theme'), theme), field(t('field.accent'), accentPicker)),
    el(
      'div',
      { class: 'grid-fields' },
      field(t('field.fontFamily'), fontFamily),
      field(t('settings.fontSizePx'), fontSize, t('settings.fontSizeHint')),
    ),
    el(
      'div',
      { class: 'grid-fields' },
      field(t('settings.feedCols'), feedColumns, t('settings.feedColsHint')),
      field(t('settings.feedRows'), feedRows, t('settings.feedRowsHint')),
    ),
    field(t('settings.search'), engine, t('settings.searchHint')),
    el(
      'div',
      { class: 'check-list' },
      el('label', { class: 'check' }, newTab, t('settings.newTab')),
      el('label', { class: 'check' }, clock, t('settings.clock')),
      el('label', { class: 'check' }, mono, t('settings.mono')),
      el('label', { class: 'check' }, showStatus, t('settings.status')),
      field(t('settings.newsBtn'), newsBtn),
    ),
    field(t('field.timeZone'), timeZone, t('settings.tzHint')),
    el('hr', { class: 'divider' }),
    server && el('strong', {}, t('settings.server')),
    server && field(t('field.allowedHosts'), hosts, t('settings.hostsHint')),
    el('hr', { class: 'divider' }),
    accountSection(state, openSettings),
    el('hr', { class: 'divider' }),
    el('div', { class: 'row' }, el('span', { class: 'hint' }, t('group.pages')), pagesBtn),
    el('div', { class: 'row' }, el('span', { class: 'hint' }, t('settings.noteKey')), noteBtn),
    el('strong', {}, t('settings.backup')),
    el('div', { class: 'grid-2' }, exportLink, importBtn, importFile),
    el('div', { class: 'row' }, el('a', { class: 'btn small', href: '/api/export/notfall', download: '' }, t('settings.emergency'))),
    el('p', { class: 'hint' }, t('settings.emergencyHint')),
    el('p', { class: 'hint' }, t('settings.exportHint')),
    error,
    el('div', { class: 'actions' }, cancel, el('button', { class: 'btn primary', type: 'submit' }, t('common.save'))),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      // Zuerst die Servereinstellung (kann an der Hostnamen-Prüfung scheitern, dann ist noch nichts gespeichert); gezeichnet wird einmal am Ende.
      if (server) await mutate('PUT', '/api/server', { allowedHosts: hosts.value }, { rerender: false });
      await mutate('PUT', '/api/settings', {
        title: title.value,
        language: languageSelect.value,
        theme: theme.value,
        accent: accent.value,
        searchEngine: engine.value,
        newTab: newTab.checked,
        showClock: clock.checked,
        timeZone: timeZone.value,
        monochromeIcons: mono.checked,
        newsButton: newsBtn.value,
        showStatus: showStatus.checked,
        fontFamily: fontFamily.value,
        fontSize: fontSize.value,
        feedColumns: feedColumns.value,
        feedRows: feedRows.value,
      });
      dialog.close();
      if (languageSelect.value !== language() && !(languageSelect.value === 'auto' && s.language === 'auto')) location.reload(); // neue Sprache: Texte neu laden
    } catch (err) {
      error.textContent = err.message;
    }
  });
  dialog.replaceChildren(form);
  dialog.showModal();
}

/* ---------- Start ---------- */

$('#editBtn').addEventListener('click', () => {
  editing = !editing;
  render();
});
$('#settingsBtn').addEventListener('click', openSettings);

async function boot() {
  await initI18n(); // vor der Anmeldung zählt die Sprache des Browsers
  let session = await api('GET', '/api/session');
  // Anmelden, einrichten oder das erzwungene Passwort setzen, bis ein vollwertiger Zugang besteht.
  while (!session.user || session.user.mustChange) session = await authScreen(session);
  const wanted = savedPage();
  state = await api('GET', wanted ? `/api/state?page=${wanted}` : '/api/state');
  if (state.settings.language !== 'auto') await initI18n(state.settings.language);
  availableLocales = (await api('GET', '/api/locales').catch(() => ({ locales: [] }))).locales;
  pageCache.set(state.page, pageContent());
  rememberPage();
  render();
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('#search').focus();
}

try {
  await boot();
} catch (err) {
  $('.wrap').hidden = false;
  $('#main').append(el('div', { class: 'empty' }, t('boot.failed', { reason: err.message })));
}
