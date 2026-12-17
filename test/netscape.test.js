import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHtml, parseHtml, toDump } from '../public/netscape.js';

const dump = {
  settings: { title: 'Mein "Dash" <1>', accent: '#ff8800' },
  apps: [
    { name: 'Proxmox & Co', url: 'https://pve:8006/?a=1&b=2', icon: 'di:proxmox', description: 'VMs <und> Container' },
    { name: 'Ohne Icon', url: 'http://x.lan', icon: '', description: '' },
  ],
  categories: [
    { name: 'Server', bookmarks: [{ name: 'Router', url: 'http://192.168.1.1', icon: 'mdi:router' }] },
    { name: 'Leer', bookmarks: [] },
    { name: 'Ä/Ö "Test"', bookmarks: [{ name: 'Bild', url: 'https://a.b/c', icon: 'https://a.b/i.png' }] },
  ],
};

test('Export und Einlesen sind verlustfrei (Rundlauf)', () => {
  const html = buildHtml(dump);
  assert.match(html, /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
  const parsed = parseHtml(html);
  assert.equal(parsed.dashboard, 2);
  assert.deepEqual(parsed.settings, dump.settings);
  assert.deepEqual(toDump(parsed), { settings: dump.settings, ...dump, pages: [] });
});

test('Sonderzeichen werden nie als HTML ausgegeben', () => {
  const html = buildHtml({ apps: [], categories: [{ name: '<script>alert(1)</script>', bookmarks: [{ name: '"><img src=x onerror=1>', url: 'https://a.b', icon: '' }] }] });
  assert.ok(!/<script|<img/i.test(html));
  const back = toDump(parseHtml(html));
  assert.equal(back.categories[0].name, '<script>alert(1)</script>');
  assert.equal(back.categories[0].bookmarks[0].name, '"><img src=x onerror=1>');
});

// So ähnlich schreibt Firefox seine Lesezeichen (ungeschlossene <DT>/<p>, verschachtelte Ordner, Zusatzattribute).
const FIREFOX = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Lesezeichen-Menü</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" LAST_MODIFIED="2">Mozilla Firefox</H3>
    <DL><p>
        <DT><A HREF="https://www.mozilla.org/de/" ADD_DATE="1" ICON_URI="fake-favicon-uri:x" ICON="data:image/png;base64,AAAA">Hilfe &amp; Anleitungen</A>
    </DL><p>
    <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Lesezeichen-Symbolleiste</H3>
    <DL><p>
        <DT><A HREF="https://github.com/">GitHub</A>
        <DD>Code hosting
        <DT><H3>Arbeit</H3>
        <DL><p>
            <DT><A HREF="https://example.com/a">Eins</A>
            <DT><A HREF="javascript:alert(1)">Böse</A>
            <DT><A HREF="place:parent=1">Smart</A>
            <DT><A HREF="https://example.com/b"><b>Zwei</b> fett</A>
        </DL><p>
    </DL><p>
    <DT><A HREF="https://lose.example/">Lose</A>
</DL>`;

test('Firefox-Datei: Ordner, Abflachen, Beschreibung, unzulässige Links', () => {
  const p = parseHtml(FIREFOX, { noFolder: 'Ohne Ordner' });
  assert.equal(p.dashboard, null);
  const names = p.folders.map((f) => f.name);
  assert.deepEqual(names, ['Mozilla Firefox', 'Lesezeichen-Symbolleiste', 'Arbeit', 'Ohne Ordner']);
  assert.equal(p.folders[0].links[0].name, 'Hilfe & Anleitungen');
  assert.equal(p.folders[0].links[0].icon, ''); // fremde ICON-Daten werden nicht übernommen
  assert.equal(p.folders[1].links[0].description, 'Code hosting');
  assert.deepEqual(p.folders[2].links.map((l) => l.name), ['Eins', 'Zwei fett']);
  assert.equal(p.skipped, 2);
  assert.equal(p.folders[3].links[0].url, 'https://lose.example/');
});

test('Zu lange Namen und ungültige Icons werden begrenzt', () => {
  const p = parseHtml(`<DL><DT><H3>X</H3><DL><DT><A HREF="https://a.b" DATA-ICON="javascript:1">${'n'.repeat(300)}</A></DL></DL>`);
  const link = p.folders[0].links[0];
  assert.equal(link.name.length, 100);
  assert.equal(link.icon, '');
});

test('Seiten: Rundlauf, Seitenordner erscheinen nicht als Kategorie, ohne Seiten bleibt alles wie vorher', () => {
  const data = {
    apps: [],
    categories: [
      { name: 'A', bookmarks: [{ name: 'a', url: 'https://a.b', icon: '' }] },
      { name: 'B', page: 'Selten', bookmarks: [] },
      { name: 'C', page: 'Selten', bookmarks: [{ name: 'c', url: 'https://c.d', icon: '' }] },
      { name: 'D', page: 'Archiv & Co', bookmarks: [] },
    ],
  };
  const html = buildHtml(data);
  const parsed = parseHtml(html);
  assert.deepEqual(parsed.folders.map((f) => [f.name, f.page]), [['A', null], ['B', 'Selten'], ['C', 'Selten'], ['D', 'Archiv & Co']]);
  assert.deepEqual(toDump(parsed).categories, data.categories);
  assert.deepEqual(parsed.pages, ['Selten', 'Archiv & Co']);
  // Browser-Sicht: Seitenordner ist ein normaler Ordner, die Datei bleibt gültig verschachtelt
  assert.equal((html.match(/<DL>/g) ?? []).length, (html.match(/<\/DL>/g) ?? []).length);
  // ohne Seitenangabe enthält die Datei keinen Seitenordner
  assert.ok(!buildHtml({ categories: [{ name: 'X', bookmarks: [] }] }).includes('"page"'));
});

test('Seitenliste: Reihenfolge und leere Seiten bleiben erhalten, eine einzelne Seite wird flach geschrieben', () => {
  const data = {
    apps: [],
    pages: ['Start', 'Leer', 'Selten'],
    categories: [
      { name: 'S1', page: 'Start', bookmarks: [] },
      { name: 'X', page: 'Selten', bookmarks: [{ name: 'x', url: 'https://x.y', icon: '' }] },
    ],
  };
  const back = toDump(parseHtml(buildHtml(data)));
  assert.deepEqual(back.pages, ['Start', 'Leer', 'Selten']);
  assert.deepEqual(back.categories.map((c) => [c.name, c.page]), [['S1', 'Start'], ['X', 'Selten']]);

  const flat = buildHtml({ ...data, pages: ['Start'], categories: [{ name: 'S1', page: 'Start', bookmarks: [] }] });
  assert.ok(!flat.includes('"page"'));
  assert.deepEqual(parseHtml(flat).pages, ['Start']);
});

test('Anwendungen je Seite: stehen im Seitenordner und kommen mit ihrer Seite zurück', () => {
  const data = {
    pages: ['Start', 'Handy'],
    apps: [
      { name: 'A', url: 'https://a.b', icon: 'di:x', description: 'd', page: 'Start' },
      { name: 'H', url: 'https://h.i', icon: '', description: '', page: 'Handy' },
    ],
    categories: [],
  };
  const html = buildHtml(data);
  const back = toDump(parseHtml(html));
  assert.deepEqual(back.apps.map((a) => [a.name, a.page]), [['A', 'Start'], ['H', 'Handy']]);
  assert.deepEqual(back.pages, ['Start', 'Handy']);
  // Einzelne Seite: Anwendungen stehen flach oben, ohne Seitenangabe
  const flat = toDump(parseHtml(buildHtml({ ...data, pages: ['Start'], apps: [data.apps[0]] })));
  assert.equal(flat.apps[0].page, undefined);
});

test('Podcasts und Nachrichten-Feeds: Rundlauf mit Seiten, leerer Name bleibt leer, Browser sehen normale Ordner', () => {
  const full = {
    apps: [{ name: 'A', url: 'https://a.b', icon: '', description: '', page: 'Start' }],
    pages: ['Start', 'News'],
    categories: [{ name: 'K', page: 'Start', bookmarks: [] }],
    podcasts: [{ name: 'Pod & Co', feed_url: 'https://p.example/feed?a=1&b=2', page: 'News' }],
    feeds: [
      { name: 'Tagesschau', feed_url: 'https://f.example/rss', page: 'News' },
      { name: '', feed_url: 'https://g.example/atom', page: 'Start' },
    ],
  };
  const html = buildHtml(full);
  assert.match(html, /DATA-DASHBOARD="podcasts"/);
  const parsed = parseHtml(html);
  assert.equal(parsed.folders.some((f) => f.links.some((l) => l.url.includes('f.example'))), false); // nicht als Lesezeichen
  const back = toDump(parsed);
  assert.deepEqual(back.podcasts, full.podcasts);
  assert.deepEqual(back.feeds.sort((a, b) => a.name.localeCompare(b.name)), [full.feeds[1], full.feeds[0]]);
  assert.equal(back.categories.length, 1);
});

test('Ohne mehrere Seiten stehen Podcasts und Feeds oben; ohne beides bleibt der Dump unverändert', () => {
  const html = buildHtml({ apps: [], categories: [], feeds: [{ name: 'F', feed_url: 'https://f.example/rss' }] });
  assert.deepEqual(toDump(parseHtml(html)).feeds, [{ name: 'F', feed_url: 'https://f.example/rss' }]);
  assert.equal('feeds' in toDump(parseHtml(buildHtml({ apps: [], categories: [] }))), false);
});

test('Externe Adresse einer Anwendung übersteht den Rundlauf; bei Lesezeichen wird sie ignoriert', () => {
  const full = { apps: [{ name: 'A', url: 'http://192.168.1.2', url_ext: 'https://a.example.com', icon: '', description: '' }, { name: 'B', url: 'http://b.lan', icon: '', description: '' }], categories: [] };
  const html = buildHtml(full);
  assert.match(html, /DATA-URL-EXT="https:\/\/a\.example\.com"/);
  assert.deepEqual(toDump(parseHtml(html)).apps, full.apps);
  const sneaky = html.replace('<DT><H3 DATA-DASHBOARD="apps">Applications</H3>', '<DT><H3>Lesezeichen</H3>');
  assert.equal('url_ext' in toDump(parseHtml(sneaky)).categories[0].bookmarks[0], false);
});

test('Abgeschnittene Sicherungen und verworfene Links sind erkennbar', () => {
  const html = buildHtml(dump);
  assert.equal(parseHtml(html.slice(0, html.lastIndexOf('</DL>'))).incomplete, true);
  assert.equal(parseHtml(html.replace('http://x.lan', 'invalid')).skipped, 1);
  assert.ok(!parseHtml(html).incomplete);
});
