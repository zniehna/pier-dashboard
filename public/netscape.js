// Netscape-Lesezeichenformat (von Firefox, Chrome und Edge gelesen und geschrieben) mit Zusatzangaben für Pier.
// Reines JavaScript ohne DOM: der Server schreibt damit den Export, der Browser liest damit Importdateien (und die Tests prüfen beides).
//
// Zusätze, die Browser beim Import ignorieren:
//   <META NAME="dashboard-export" CONTENT="2">     Kennung und Formatversion unserer eigenen Dateien
//   <META NAME="dashboard-settings" CONTENT="{…}"> persönliche Einstellungen als JSON
//   <H3 DATA-DASHBOARD="apps">                     Ordner mit den Anwendungen
//   <H3 DATA-DASHBOARD="page">                     Seite: fasst die Kategorien darin zusammen (ohne Seitenordner: eine Seite)
//   <H3 DATA-DASHBOARD="podcasts"> / "feeds"       Ordner mit Podcast- bzw. Nachrichten-Feeds (Link = Feed-Adresse, Text = Name, leer erlaubt)
//   <A DATA-URL-EXT="https://…">                  Externe Adresse einer Anwendung (Tunnel), wenn vorhanden
//   <A DATA-ICON="di:proxmox">                      Icon (di:, mdi: oder https://…)
//   <DD>                                            Beschreibung einer Anwendung (Standardfeld des Formats)

export const FORMAT_VERSION = 2;

const LIMITS = { name: 100, description: 200, url: 2000, icon: 500 };
const ICON_RE = /^(mdi:[a-z0-9-]+|di:[a-z0-9._-]+|https?:\/\/\S+)$/i;

/* ---------- Schreiben ---------- */

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const linkLine = (item, indent) => {
  const icon = (item.icon ? ` DATA-ICON="${esc(item.icon)}"` : '') + (item.url_ext ? ` DATA-URL-EXT="${esc(item.url_ext)}"` : '');
  const dd = item.description ? `\n${indent}<DD>${esc(item.description)}` : '';
  return `${indent}<DT><A HREF="${esc(item.url)}"${icon}>${esc(item.name)}</A>${dd}\n`;
};

// data: { settings, apps: [{name, url, url_ext?, icon, description, page?}], podcasts?: [{name, feed_url, page?}], feeds?: [dito], pages?: [Name], categories: [{name, page?, bookmarks: [{name, url, icon}]}] }
// Mit `pages` (mehr als eine) entsteht je Seite ein Ordner in dieser Reihenfolge, auch für leere Seiten. Ohne `pages` fasst
// `category.page` aufeinanderfolgende Kategorien derselben Seite zusammen. Eine einzelne Seite wird nicht als Ordner geschrieben.
// labels: Namen der Ordner in der Datei (apps, podcasts, feeds), vom Server in der Sprache des Benutzers übergeben.
export function buildHtml(data, labels = {}) {
  const L = { apps: 'Applications', podcasts: 'Podcasts', feeds: 'News', ...labels };
  const out = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n',
    `<META NAME="dashboard-export" CONTENT="${FORMAT_VERSION}">\n`,
  ];
  if (data.pages?.length === 1) out.push(`<META NAME="dashboard-single" CONTENT="${esc(data.pages[0])}">\n`);
  if (data.settings && typeof data.settings === 'object') {
    out.push(`<META NAME="dashboard-settings" CONTENT="${esc(JSON.stringify(data.settings))}">\n`);
  }
  out.push('<TITLE>Pier</TITLE>\n<H1>Pier</H1>\n<DL><p>\n');
  const appsFolder = (apps, pad) => {
    if (!apps.length) return;
    out.push(`${pad}<DT><H3 DATA-DASHBOARD="apps">${L.apps}</H3>\n${pad}<DL><p>\n`);
    for (const a of apps) out.push(linkLine(a, `${pad}  `));
    out.push(`${pad}</DL><p>\n`);
  };
  const feedFolder = (kind, label, items, pad) => {
    if (!items.length) return;
    out.push(`${pad}<DT><H3 DATA-DASHBOARD="${kind}">${label}</H3>\n${pad}<DL><p>\n`);
    for (const f of items) out.push(`${pad}  <DT><A HREF="${esc(f.feed_url)}">${esc(f.name)}</A>\n`);
    out.push(`${pad}</DL><p>\n`);
  };
  const allPodcasts = data.podcasts ?? [];
  const allFeeds = data.feeds ?? [];
  const manyPages = data.pages?.length > 1;
  const allApps = data.apps ?? [];
  const knownPages = new Set(manyPages ? data.pages : []);
  // Ohne mehrere Seiten (oder ohne bekannte Seite) stehen die Anwendungen oben in der Datei.
  appsFolder(allApps.filter((a) => !knownPages.has(a.page)), '  ');
  feedFolder('podcasts', L.podcasts, allPodcasts.filter((f) => !knownPages.has(f.page)), '  ');
  feedFolder('feeds', L.feeds, allFeeds.filter((f) => !knownPages.has(f.page)), '  ');
  const category = (c, pad) => {
    out.push(`${pad}<DT><H3>${esc(c.name)}</H3>\n${pad}<DL><p>\n`);
    for (const b of c.bookmarks ?? []) out.push(linkLine(b, `${pad}  `));
    out.push(`${pad}</DL><p>\n`);
  };
  const categories = data.categories ?? [];
  if (manyPages) {
    // Mehrere Seiten: jede als Ordner in Seitenreihenfolge (auch leere), Kategorien ohne bekannte Seite zuerst.
    for (const c of categories) if (!knownPages.has(c.page)) category(c, '  ');
    for (const [index, name] of data.pages.entries()) {
      const belongs = (item) => (item.pageIndex ?? data.pages.indexOf(item.page)) === index;
      out.push(`  <DT><H3 DATA-DASHBOARD="page">${esc(name)}</H3>\n  <DL><p>\n`);
      appsFolder(allApps.filter(belongs), '    ');
      feedFolder('podcasts', L.podcasts, allPodcasts.filter(belongs), '    ');
      feedFolder('feeds', L.feeds, allFeeds.filter(belongs), '    ');
      for (const c of categories) if (belongs(c)) category(c, '    ');
      out.push('  </DL><p>\n');
    }
  } else {
    // Eine Seite (oder nur Seitenangaben an den Kategorien): aufeinanderfolgende Kategorien derselben Seite teilen sich einen Ordner.
    let page = null;
    const closePage = () => {
      if (page !== null) out.push('  </DL><p>\n');
      page = null;
    };
    for (const c of categories) {
      const wanted = !data.pages && c.page ? String(c.page) : null;
      if (wanted !== page) {
        closePage();
        if (wanted !== null) {
          out.push(`  <DT><H3 DATA-DASHBOARD="page">${esc(wanted)}</H3>\n  <DL><p>\n`);
          page = wanted;
        }
      }
      category(c, page === null ? '  ' : '    ');
    }
    closePage();
  }
  out.push('</DL><p>\n');
  return out.join('');
}

/* ---------- Lesen ---------- */

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });

const ATTR_RE = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
function parseAttrs(src) {
  const attrs = {};
  for (const m of src.matchAll(ATTR_RE)) attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

const squash = (s) => decode(s).replace(/\s+/g, ' ').trim();
const TOKEN_RE = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi;

// Liefert { dashboard, settings, pages, folders, podcasts, feeds, skipped }.
//   podcasts, feeds: [{ name, feed_url, page }] aus den Ordnern mit DATA-DASHBOARD="podcasts" / "feeds" (nicht in `folders`)
//   pages:     Namen der Seitenordner in Dateireihenfolge (leer, wenn die Datei keine Seiten kennt)
//   dashboard: Formatversion, wenn es eine eigene Datei ist, sonst null
//   folders:   [{ name, apps, page, links: [{ name, url, url_ext?, icon, description }] }] in Dateireihenfolge; verschachtelte Ordner heißen „Eltern / Kind“
//   skipped:   Anzahl der Links, die kein http(s) sind (javascript:, place:, file: …) oder zu lang
// noFolder: Name für Lesezeichen, die in keinem Ordner stehen (sprachabhängig, vom Aufrufer übergeben).
export function parseHtml(html, { noFolder = 'No folder' } = {}) {
  const result = { dashboard: null, settings: null, pages: [], folders: [], podcasts: [], feeds: [], skipped: 0 };
  const stack = []; // je geöffnetem <DL> der zugehörige Ordner (oder null für die Wurzel)
  let complete = false;
  let pending = null; // Ordner, dessen <H3> gelesen wurde und dessen <DL> noch folgt
  let capture = null; // { kind: 'h3' | 'a' | 'dd', attrs, text }
  let last = null; // zuletzt gelesener Link (für <DD>)
  let rootFolder = null;

  const label = (text) => result.dashboard ? decode(text).trim() : squash(text);
  const validUrl = (s) => {
    if (!result.dashboard) return /^https?:\/\/\S+$/i.test(s) && s.length <= LIMITS.url;
    if (s.length > LIMITS.url || !/^https?:\/\//i.test(s)) return false;
    try {
      new URL(s);
      return true;
    } catch {
      return false;
    }
  };

  const folderFor = (name, attrs) => {
    // Seitenordner sind nur Behälter: sie geben ihren Namen an die Kategorien darin weiter, erscheinen aber selbst nicht in der Liste.
    const parent = stack.findLast((f) => f && !f.container) ?? null;
    const container = stack.findLast((f) => f?.container);
    const page = container?.page ?? null;
    const position = container?.position ?? {};
    if (attrs['data-dashboard'] === 'page') {
      const index = result.pages.length;
      const repeated = result.pages.includes(name);
      result.pages.push(name);
      return { container: true, page: name, position: repeated ? { pageIndex: index } : {}, parts: parent?.parts ?? [] };
    }
    if (['podcasts', 'feeds'].includes(attrs['data-dashboard'])) return { kind: attrs['data-dashboard'], page, ...position, parts: [] };
    const skipLevel = /^(true|1)$/i.test(attrs.personal_toolbar_folder ?? '');
    const parts = [...(parent?.parts ?? []), ...(skipLevel ? [] : [name])];
    const folder = { name: parts.join(' / ') || name, parts, apps: attrs['data-dashboard'] === 'apps', page, ...position, links: [] };
    result.folders.push(folder);
    return folder;
  };

  const finish = () => {
    if (!capture) return;
    const { kind, attrs, text } = capture;
    capture = null;
    if (kind === 'h3') {
      pending = folderFor(label(text) || 'Ohne Namen', attrs);
    } else if (kind === 'a') {
      const folder = stack.findLast((f) => f && !f.container) ?? (rootFolder ??= (result.folders.push({ name: noFolder, loose: true, parts: [], apps: false, page: null, links: [] }), result.folders.at(-1)));
      const url = (attrs.href ?? '').trim();
      if (!validUrl(url)) {
        result.skipped += 1;
        last = null;
        return;
      }
      if (folder.kind) {
        result[folder.kind].push({ name: label(text).slice(0, LIMITS.name), feed_url: url, page: folder.page, ...(folder.pageIndex !== undefined && { pageIndex: folder.pageIndex }) });
        return;
      }
      let name = label(text);
      if (!name) {
        try {
          name = new URL(url).hostname;
        } catch {
          name = url;
        }
      }
      const icon = (attrs['data-icon'] ?? '').trim();
      last = { name: name.slice(0, LIMITS.name), url, icon: icon.length <= LIMITS.icon && ICON_RE.test(icon) ? icon : '', description: '' };
      const ext = (attrs['data-url-ext'] ?? '').trim();
      if (folder.apps && ext) {
        if (validUrl(ext)) last.url_ext = ext;
        else if (result.dashboard) result.skipped++;
      }
      folder.links.push(last);
    } else if (kind === 'dd' && last) {
      last.description = label(text).slice(0, LIMITS.description);
    }
  };

  for (const m of html.matchAll(TOKEN_RE)) {
    const [token, slash, rawTag, rawAttrs] = m;
    if (!rawTag) {
      if (capture && !token.startsWith('<!--')) capture.text += token;
      continue;
    }
    const tag = rawTag.toLowerCase();
    const closing = slash === '/';

    // Alles, was eine Beschreibung oder einen Namen beendet.
    if (capture?.kind === 'dd' && ['dt', 'dd', 'dl', 'h3', 'a'].includes(tag)) finish();
    if (capture && (capture.kind === 'h3' || capture.kind === 'a') && closing && tag === capture.kind) {
      finish();
      continue;
    }
    if (capture?.kind === 'h3' || capture?.kind === 'a') continue; // Formatierung im Namen (<b> …) zählt nur als Text

    if (tag === 'meta' && !closing) {
      const a = parseAttrs(rawAttrs);
      if (a.name === 'dashboard-export') {
        const v = Number(a.content);
        if (Number.isInteger(v) && v > 0) result.dashboard = v;
      } else if (a.name === 'dashboard-single' && a.content) {
        result.pages.push(a.content);
      } else if (a.name === 'dashboard-settings') {
        try {
          const parsed = JSON.parse(a.content);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) result.settings = parsed;
        } catch {
          result.incomplete = true;
        }
      }
    } else if (tag === 'dl') {
      if (closing) {
        stack.pop();
        if (!stack.length) complete = true;
      } else {
        stack.push(pending);
        pending = null;
      }
    } else if (!closing && tag === 'h3') {
      capture = { kind: 'h3', attrs: parseAttrs(rawAttrs), text: '' };
    } else if (!closing && tag === 'a') {
      capture = { kind: 'a', attrs: parseAttrs(rawAttrs), text: '' };
    } else if (!closing && tag === 'dd') {
      capture = { kind: 'dd', attrs: {}, text: '' };
    }
  }
  finish();
  if (result.dashboard && (!complete || stack.length)) result.incomplete = true;
  return result;
}

// Wandelt eine eigene Datei in das Importformat des Servers („Sicherung wiederherstellen“).
export function toDump(parsed) {
  const location = (f) => f.page ? { page: f.page, ...(f.pageIndex !== undefined && { pageIndex: f.pageIndex }) } : {};
  const apps = parsed.folders.filter((f) => f.apps).flatMap((f) => f.links.map((l) => ({ ...l, ...location(f) })));
  return {
    ...(parsed.settings && { settings: parsed.settings }),
    apps,
    pages: parsed.pages,
    categories: parsed.folders
      .filter((f) => !f.apps && !f.loose)
      .map((f) => ({ name: f.name, ...location(f), bookmarks: f.links.map(({ name, url, icon }) => ({ name, url, icon })) })),
    ...(parsed.podcasts.length && { podcasts: parsed.podcasts.map(({ page, ...po }) => ({ ...po, ...(page && { page }) })) }),
    ...(parsed.feeds.length && { feeds: parsed.feeds.map(({ page, ...f }) => ({ ...f, ...(page && { page }) })) }),
  };
}
