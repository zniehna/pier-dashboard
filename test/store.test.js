import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../server/db.js';
import { throwsDe } from './helpers.js';

const withStore = (fn) => () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dash-'));
  const store = openStore(dir);
  try {
    const uid = store.createUser({ username: 'tester', role: 'admin', hash: 'x' });
    fn(store, uid);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

test('Lesezeichen anlegen, verschieben und mit Kategorie löschen', withStore((store, uid) => {
  store.create(uid, 'categories', { name: 'A' });
  store.create(uid, 'categories', { name: 'B' });
  const [a, b] = store.state(uid).categories;
  store.create(uid, 'bookmarks', { name: 'x', url: 'example.com', category_id: a.id });
  store.create(uid, 'bookmarks', { name: 'y', url: 'https://example.org', category_id: a.id });

  let { categories } = store.state(uid);
  assert.equal(categories[0].bookmarks[0].url, 'http://example.com');
  const [x, y] = categories[0].bookmarks;

  store.reorder(uid, 'bookmarks', [y.id, x.id], a.id);
  assert.deepEqual(store.state(uid).categories[0].bookmarks.map((n) => n.name), ['y', 'x']);

  store.reorder(uid, 'bookmarks', [x.id], b.id);
  categories = store.state(uid).categories;
  assert.deepEqual(categories.map((c) => c.bookmarks.length), [1, 1]);

  store.remove(uid, 'categories', b.id);
  assert.equal(store.state(uid).categories.length, 1);
}));

test('ungültige Eingaben werden abgelehnt', withStore((store, uid) => {
  throwsDe(() => store.create(uid, 'apps', { name: 'x', url: 'javascript:alert(1)' }), /ungültig/);
  throwsDe(() => store.create(uid, 'apps', { name: '', url: 'a.b' }), /leer/);
  throwsDe(() => store.create(uid, 'apps', { name: 'x', url: 'a.b', icon: 'javascript:1' }), /Icon/);
  throwsDe(() => store.create(uid, 'bookmarks', { name: 'x', url: 'a.b', category_id: 99 }), /Kategorie/);
  throwsDe(() => store.updateSettings(uid, { accent: 'red' }), /Akzentfarbe/);
}));

test('Export und Import sind verlustfrei, fehlerhafte Importe ändern nichts', withStore((store, uid) => {
  store.create(uid, 'apps', { name: 'App', url: 'app.lan', icon: 'mdi:home' });
  store.create(uid, 'categories', { name: 'Cat' });
  store.create(uid, 'bookmarks', { name: 'BM', url: 'bm.lan', category_id: store.state(uid).categories[0].id });
  const dump = store.exportAll(uid);

  throwsDe(() => store.importAll(uid, { apps: [{ name: 'kaputt', url: 'ftp://x' }] }));
  assert.equal(store.state(uid).apps.length, 1);

  store.importAll(uid, dump);
  assert.deepEqual(store.exportAll(uid), dump);
}));

test('appendAll hängt an, ohne Vorhandenes zu ändern, und prüft alles vorab', withStore((store, uid) => {
  store.create(uid, 'categories', { name: 'Alt' });
  const alt = store.state(uid).categories[0].id;
  store.create(uid, 'bookmarks', { name: 'Vorhanden', url: 'a.lan', category_id: alt });

  store.appendAll(uid, {
    apps: [{ name: 'App', url: 'app.lan', icon: 'di:x' }],
    categories: [
      { id: alt, bookmarks: [{ name: 'Neu', url: 'b.lan' }] },
      { name: 'Frisch', bookmarks: [{ name: 'C', url: 'c.lan' }] },
    ],
  });
  const s = store.state(uid);
  assert.deepEqual(s.categories.map((c) => c.name), ['Alt', 'Frisch']);
  assert.deepEqual(s.categories[0].bookmarks.map((b) => b.name), ['Vorhanden', 'Neu']);
  assert.equal(s.apps.length, 1);

  // Fehler (hier: fremde/unbekannte Kategorie) lassen alles unverändert
  throwsDe(() => store.appendAll(uid, { apps: [{ name: 'Z', url: 'z.lan' }], categories: [{ id: 9999, bookmarks: [] }] }), /Kategorie/);
  assert.equal(store.state(uid).apps.length, 1);
}));

test('Standardwerte aus config.default.json sind gültig und werden überschrieben', withStore((store, uid) => {
  assert.equal(store.serverSettings().allowedHosts, '');
  store.updateServerSettings({ allowedHosts: ' Dash.Example.com ,*.example.org' });
  assert.equal(store.serverSettings().allowedHosts, 'dash.example.com, *.example.org');
  throwsDe(() => store.updateServerSettings({ allowedHosts: 'a/b' }));
  // Serverwerte lassen sich nicht als persönliche Einstellung setzen
  store.updateSettings(uid, { allowedHosts: 'evil.example' });
  assert.equal(store.settings(uid).allowedHosts, undefined);
}));

test('Benutzer sehen und ändern nur ihre eigenen Daten', withStore((store, a) => {
  const b = store.createUser({ username: 'zweiter', role: 'user', hash: 'x' });
  store.create(a, 'categories', { name: 'A-Kat' });
  const cat = store.state(a).categories[0];
  store.create(a, 'bookmarks', { name: 'geheim', url: 'a.lan', category_id: cat.id });
  store.create(a, 'apps', { name: 'A-App', url: 'a.lan' });
  const bm = store.state(a).categories[0].bookmarks[0];
  const app = store.state(a).apps[0];

  assert.deepEqual(store.state(b).categories, []);
  assert.deepEqual(store.state(b).apps, []);
  throwsDe(() => store.create(b, 'bookmarks', { name: 'x', url: 'b.lan', category_id: cat.id }), /Kategorie/);
  throwsDe(() => store.update(b, 'bookmarks', bm.id, { name: 'gekapert' }), /nicht gefunden/);
  throwsDe(() => store.update(b, 'apps', app.id, { name: 'gekapert' }), /nicht gefunden/);
  store.remove(b, 'apps', app.id);
  store.remove(b, 'categories', cat.id);
  store.reorder(b, 'apps', [app.id]);
  throwsDe(() => store.reorder(b, 'bookmarks', [bm.id], cat.id), /Kategorie/);
  assert.equal(store.state(a).apps.length, 1);
  assert.equal(store.state(a).categories[0].bookmarks[0].name, 'geheim');
  assert.equal(store.state(a).apps[0].name, 'A-App');

  store.importAll(b, { apps: [{ name: 'B-App', url: 'b.lan' }] });
  assert.equal(store.state(a).apps[0].name, 'A-App');
  assert.equal(store.state(b).apps[0].name, 'B-App');

  store.deleteUser(b);
  assert.equal(store.state(a).apps.length, 1);
}));

test('Benutzerverwaltung: eindeutige Namen, letzter Administrator bleibt', withStore((store, uid) => {
  throwsDe(() => store.createUser({ username: 'TESTER', role: 'user', hash: 'x' }), /vergeben/);
  throwsDe(() => store.createUser({ username: 'neu', role: 'user', hash: 'x' }, { onlyFirst: true }), /abgeschlossen/);
  throwsDe(() => store.deleteUser(uid), /letzte Administrator/);
  const b = store.createUser({ username: 'b', role: 'admin', hash: 'x' });
  store.deleteUser(uid);
  assert.equal(store.userCount(), 1);
  assert.equal(store.getUser(b).username, 'b');
}));

test('Sitzungen laufen ab und werden mit dem Benutzer gelöscht', withStore((store, uid) => {
  const now = Date.now();
  store.createSession(uid, 'h1', { now, maxAgeMs: 1000 });
  assert.ok(store.findSession('h1', { now: now + 500, idleMs: 10_000 }));
  assert.equal(store.findSession('h1', { now: now + 1500, idleMs: 10_000 }), undefined); // abgelaufen
  store.createSession(uid, 'h2', { now, maxAgeMs: 100_000 });
  assert.equal(store.findSession('h2', { now: now + 5000, idleMs: 1000 }), undefined); // zu lange inaktiv
  store.deleteSessionsOf(uid);
  assert.equal(store.findSession('h2', { now, idleMs: 10_000 }), undefined);
}));

test('Eigene Bilder gibt es nicht mehr: alte Upload-Pfade werden zu „kein Icon“, URLs bleiben', withStore((store, uid) => {
  store.create(uid, 'apps', { name: 'a', url: 'a.lan', icon: '/uploads/a.png' });
  store.create(uid, 'apps', { name: 'b', url: 'b.lan', icon: 'https://example.com/b.png' });
  store.create(uid, 'apps', { name: 'c', url: 'c.lan', icon: 'mdi:home' });
  assert.deepEqual(store.state(uid).apps.map((x) => x.icon).sort(), ['', 'https://example.com/b.png', 'mdi:home']);
  throwsDe(() => store.create(uid, 'apps', { name: 'd', url: 'd.lan', icon: '/etc/passwd' }));
}));

test('Monochrom-Schalter ist pro Benutzer einstellbar', withStore((store, uid) => {
  assert.equal(store.settings(uid).monochromeIcons, false);
  store.updateSettings(uid, { monochromeIcons: true });
  assert.equal(store.settings(uid).monochromeIcons, true);
  assert.equal(store.exportAll(uid).settings.monochromeIcons, true);
}));

test('Schriftart und Schriftgröße werden geprüft', withStore((store, uid) => {
  assert.equal(store.settings(uid).fontSize, 13);
  store.updateSettings(uid, { fontFamily: 'courier', fontSize: '16' });
  assert.equal(store.settings(uid).fontFamily, 'courier');
  assert.equal(store.settings(uid).fontSize, 16);
  throwsDe(() => store.updateSettings(uid, { fontFamily: 'Comic Sans' }), /Schriftart/);
  throwsDe(() => store.updateSettings(uid, { fontSize: 5 }), /Schriftgröße/);
  throwsDe(() => store.updateSettings(uid, { fontSize: 13.5 }), /Schriftgröße/);
}));

test('Seiten: Standardseite, Kategorien je Seite, Verschieben, Löschen', withStore((store, uid) => {
  let s = store.state(uid);
  assert.deepEqual(s.pages.map((p) => p.name), ['Start']);
  const start = s.page;

  store.create(uid, 'categories', { name: 'A' });
  const selten = store.state(uid).pages.length === 1 && (store.create(uid, 'pages', { name: 'Selten' }), store.state(uid).pages[1].id);
  store.create(uid, 'categories', { name: 'B', page_id: selten });
  store.create(uid, 'bookmarks', { name: 'bm', url: 'b.lan', category_id: store.state(uid, selten).categories[0].id });

  assert.deepEqual(store.state(uid, start).categories.map((c) => c.name), ['A']);
  assert.deepEqual(store.state(uid, selten).categories.map((c) => c.name), ['B']);
  assert.equal(store.state(uid, 9999).page, start); // ungültige Seite -> erste
  assert.equal(store.state(uid, selten).apps.length, 0);

  // Kategorie auf eine andere Seite verschieben: steht dort zuletzt
  const a = store.state(uid, start).categories[0].id;
  store.update(uid, 'categories', a, { page_id: selten });
  assert.deepEqual(store.state(uid, selten).categories.map((c) => c.name), ['B', 'A']);
  assert.equal(store.state(uid, start).categories.length, 0);
  throwsDe(() => store.update(uid, 'categories', a, { page_id: 9999 }), /Seite/);

  // Umbenennen, Reihenfolge, Löschen (samt Kategorien), letzte Seite bleibt
  store.update(uid, 'pages', selten, { name: 'Archiv' });
  store.reorder(uid, 'pages', [selten, start]);
  assert.deepEqual(store.state(uid).pages.map((p) => p.name), ['Archiv', 'Start']);
  store.remove(uid, 'pages', selten);
  assert.deepEqual(store.state(uid).pages.map((p) => p.name), ['Start']);
  assert.equal(store.overview(uid).categories.length, 0);
  throwsDe(() => store.remove(uid, 'pages', start), /letzte Seite/);
}));

test('Seiten gehören dem Benutzer: fremde Seiten sind unbenutzbar', withStore((store, uid) => {
  const other = store.createUser({ username: 'zweiter', role: 'user', hash: 'x' });
  const foreign = store.state(other).page;
  throwsDe(() => store.create(uid, 'categories', { name: 'X', page_id: foreign }), /Seite/);
  throwsDe(() => store.appendAll(uid, { categories: [{ name: 'X', page_id: foreign, bookmarks: [] }] }), /Seite/);
  store.create(uid, 'pages', { name: 'Zweite' });
  store.remove(uid, 'pages', foreign); // wirkt nicht auf fremde Daten
  assert.equal(store.state(other).pages.length, 1);
}));

test('Export und Import behalten Seiten (auch leere) und nehmen Dateien ohne Seiten an', withStore((store, uid) => {
  store.create(uid, 'categories', { name: 'A' });
  store.create(uid, 'pages', { name: 'Leer' });
  store.create(uid, 'pages', { name: 'Selten' });
  const selten = store.state(uid).pages[2].id;
  store.create(uid, 'categories', { name: 'B', page_id: selten });
  store.create(uid, 'bookmarks', { name: 'bm', url: 'b.lan', category_id: store.state(uid, selten).categories[0].id });
  const dump = store.exportAll(uid);
  assert.deepEqual(dump.pages, ['Start', 'Leer', 'Selten']);
  assert.deepEqual(dump.categories.map((c) => c.page), ['Start', 'Selten']);

  store.importAll(uid, dump);
  assert.deepEqual(store.exportAll(uid), dump);

  // alte Datei ohne Seiten -> eine Seite „Start“
  store.importAll(uid, { categories: [{ name: 'Alt', bookmarks: [{ name: 'x', url: 'x.lan' }] }] });
  const s = store.state(uid);
  assert.deepEqual(s.pages.map((p) => p.name), ['Start']);
  assert.deepEqual(s.categories.map((c) => c.name), ['Alt']);
  throwsDe(() => store.importAll(uid, { pages: Array.from({ length: 21 }, (_, i) => `S${i}`) }), /Seiten/);
}));

test('appendAll legt neue Kategorien auf der gewählten Seite an', withStore((store, uid) => {
  store.create(uid, 'pages', { name: 'Zwei' });
  const two = store.state(uid).pages[1].id;
  store.appendAll(uid, { categories: [{ name: 'N', page_id: two, bookmarks: [{ name: 'a', url: 'a.lan' }] }, { name: 'M', bookmarks: [] }] });
  assert.deepEqual(store.state(uid, two).categories.map((c) => c.name), ['N']);
  assert.deepEqual(store.state(uid).categories.map((c) => c.name), ['M']); // ohne Angabe: erste Seite
  assert.equal(store.overview(uid).categories.length, 2);
}));

test('Migration: ältere Datenbank ohne Seiten bekommt je Benutzer die Seite „Start“', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dash-mig-'));
  try {
    const old = new DatabaseSync(path.join(dir, 'dashboard.db'));
    old.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, password_hash TEXT NOT NULL,
        must_change INTEGER NOT NULL DEFAULT 0, temp_expires INTEGER, created_at INTEGER NOT NULL);
      CREATE TABLE categories (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE bookmarks (id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        name TEXT NOT NULL, url TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0);
      INSERT INTO users (id, username, role, password_hash, created_at) VALUES (1, 'a', 'admin', 'x', 1), (2, 'b', 'user', 'x', 1);
      INSERT INTO categories (id, user_id, name) VALUES (1, 1, 'Eins'), (2, 1, 'Zwei'), (3, 2, 'Drei');
      INSERT INTO bookmarks (category_id, name, url) VALUES (1, 'bm', 'http://x.lan');
    `);
    old.close();
    const store = openStore(dir);
    try {
      const a = store.state(1);
      assert.deepEqual(a.pages.map((p) => p.name), ['Start']);
      assert.deepEqual(a.categories.map((c) => c.name), ['Eins', 'Zwei']);
      assert.equal(a.categories[0].bookmarks.length, 1);
      assert.deepEqual(store.state(2).categories.map((c) => c.name), ['Drei']);
      assert.notEqual(store.state(1).page, store.state(2).page);
    } finally {
      store.close();
    }
    openStore(dir).close(); // zweites Öffnen ändert nichts
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Anwendungen gehören zu einer Seite: neue Seite ist leer, Verschieben, Export/Import', withStore((store, uid) => {
  store.create(uid, 'apps', { name: 'Eins', url: 'eins.lan' });
  store.create(uid, 'pages', { name: 'Handy' });
  const handy = store.state(uid).pages[1].id;
  assert.equal(store.state(uid, handy).apps.length, 0);

  store.create(uid, 'apps', { name: 'Zwei', url: 'zwei.lan', page_id: handy });
  assert.deepEqual(store.state(uid).apps.map((a) => a.name), ['Eins']);
  assert.deepEqual(store.state(uid, handy).apps.map((a) => a.name), ['Zwei']);

  const eins = store.state(uid).apps[0].id;
  store.update(uid, 'apps', eins, { page_id: handy });
  assert.deepEqual(store.state(uid, handy).apps.map((a) => a.name), ['Zwei', 'Eins']);
  assert.equal(store.state(uid).apps.length, 0);
  throwsDe(() => store.update(uid, 'apps', eins, { page_id: 9999 }), /Seite/);

  const dump = store.exportAll(uid);
  assert.deepEqual(dump.apps.map((a) => a.page), ['Handy', 'Handy']);
  store.importAll(uid, dump);
  assert.deepEqual(store.exportAll(uid), dump);

  // Seite löschen entfernt ihre Anwendungen; Datei ohne Seitenangabe bei Anwendungen -> erste Seite
  store.remove(uid, 'pages', store.state(uid, handy).page);
  assert.equal(store.state(uid).apps.length, 0);
  store.importAll(uid, { apps: [{ name: 'Alt', url: 'alt.lan' }] });
  assert.deepEqual(store.state(uid).apps.map((a) => a.name), ['Alt']);
}));

test('Migration: vorhandene Anwendungen landen auf der ersten Seite', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dash-mig-'));
  try {
    const old = new DatabaseSync(path.join(dir, 'dashboard.db'));
    old.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, password_hash TEXT NOT NULL,
        must_change INTEGER NOT NULL DEFAULT 0, temp_expires INTEGER, created_at INTEGER NOT NULL);
      CREATE TABLE apps (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, url TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0);
      INSERT INTO users (id, username, role, password_hash, created_at) VALUES (1, 'a', 'admin', 'x', 1);
      INSERT INTO apps (user_id, name, url) VALUES (1, 'App', 'http://app.lan');
    `);
    old.close();
    const store = openStore(dir);
    try {
      assert.deepEqual(store.state(1).apps.map((a) => a.name), ['App']);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Zeitzone: Standard Europe/Berlin, auto und echte Zonen erlaubt, Unsinn abgelehnt', withStore((store, uid) => {
  assert.equal(store.settings(uid).timeZone, 'Europe/Berlin');
  store.updateSettings(uid, { timeZone: 'auto' });
  assert.equal(store.settings(uid).timeZone, 'auto');
  store.updateSettings(uid, { timeZone: 'America/New_York' });
  assert.equal(store.settings(uid).timeZone, 'America/New_York');
  store.updateSettings(uid, { timeZone: 'UTC' });
  assert.equal(store.settings(uid).timeZone, 'UTC');
  for (const bad of ['Europe/Nirgendwo', 'Berlin', '', '../etc/passwd', 'x'.repeat(100)]) {
    throwsDe(() => store.updateSettings(uid, { timeZone: bad }), /Zeitzone/, bad);
  }
  assert.equal(store.settings(uid).timeZone, 'UTC');
}));

test('Podcasts: anlegen, umbenennen, verschieben, löschen und Seiten-Zuordnung', withStore((store, uid) => {
  store.create(uid, 'pages', { name: 'Podcasts' });
  const [p1, p2] = store.state(uid).pages;

  store.create(uid, 'podcasts', { name: 'P1', feed_url: 'https://example.com/p1.xml', page_id: p2.id });
  store.create(uid, 'podcasts', { name: 'P2', feed_url: 'https://example.com/p2.xml', page_id: p2.id });

  assert.equal(store.state(uid, p1.id).podcasts.length, 0);
  let onP2 = store.state(uid, p2.id).podcasts;
  assert.equal(onP2.length, 2);
  assert.equal(onP2[0].name, 'P1');
  assert.equal(onP2[1].name, 'P2');

  // Reorder
  store.reorder(uid, 'podcasts', [onP2[1].id, onP2[0].id]);
  assert.deepEqual(store.state(uid, p2.id).podcasts.map((p) => p.name), ['P2', 'P1']);

  // Update
  store.update(uid, 'podcasts', onP2[0].id, { name: 'P1 Neu' });
  assert.equal(store.getPodcast(onP2[0].id, uid).name, 'P1 Neu');

  // Export / Import
  const dump = store.exportAll(uid);
  assert.equal(dump.podcasts.length, 2);
  assert.equal(dump.podcasts[0].page, 'Podcasts');

  store.importAll(uid, dump);
  assert.deepEqual(store.exportAll(uid), dump);

  // Remove
  store.remove(uid, 'podcasts', onP2[0].id);
  assert.equal(store.state(uid, p2.id).podcasts.length, 1);
}));

test('Hörstand: speichern, fertig gehörte löschen, höchstens 100 Zeilen', withStore((store, uid) => {
  store.setProgress(uid, 'https://x.example/a.mp3', 120, 1000);
  assert.deepEqual(store.getProgress(uid).map((r) => ({ ...r })), [{ url: 'https://x.example/a.mp3', position: 120, duration: 1000 }]);
  store.setProgress(uid, 'https://x.example/a.mp3', 990, 1000);
  assert.equal(store.getProgress(uid).length, 0);
  for (let i = 0; i < 120; i++) store.setProgress(uid, `https://x.example/${i}.mp3`, 60, 1000);
  assert.equal(store.getProgress(uid).length, 100);
}));

test('Nachrichten-Feeds: je Seite, sortierbar, im Export und Import', withStore((store, uid) => {
  const [p1] = store.state(uid).pages;
  store.create(uid, 'pages', { name: 'News' });
  const p2 = store.state(uid).pages.find((p) => p.name === 'News');
  store.create(uid, 'feeds', { name: 'F1', feed_url: 'https://example.com/f1.xml', page_id: p2.id });
  store.create(uid, 'feeds', { feed_url: 'https://example.com/f2.xml', page_id: p2.id });
  assert.equal(store.state(uid, p1.id).feeds.length, 0);
  const [f1, f2] = store.state(uid, p2.id).feeds;
  assert.equal(f2.name, '');
  assert.equal(store.getFeed(f1.id, uid).feed_url, 'https://example.com/f1.xml');

  store.reorder(uid, 'feeds', [f2.id, f1.id]);
  assert.deepEqual(store.state(uid, p2.id).feeds.map((f) => f.id), [f2.id, f1.id]);
  store.update(uid, 'feeds', f1.id, { page_id: p1.id });
  assert.equal(store.state(uid, p1.id).feeds.length, 1);

  const dump = store.exportAll(uid);
  assert.deepEqual(dump.feeds.map((f) => f.page).sort(), ['News', p1.name].sort());
  store.importAll(uid, dump);
  assert.equal(store.state(uid).feeds.length + store.state(uid, store.state(uid).pages[1].id).feeds.length, 2);

  throwsDe(() => store.create(uid, 'feeds', { feed_url: 'ftp://x' }), /http/);
  store.remove(uid, 'feeds', f2.id);
  assert.equal(store.getFeed(f2.id, uid), undefined);
}));

test('Einstellungen für die Nachrichten-Spalten und -Zeilen', withStore((store, uid) => {
  assert.equal(store.settings(uid).feedColumns, 3);
  assert.equal(store.settings(uid).feedRows, 5);
  store.updateSettings(uid, { feedColumns: '4', feedRows: 8 });
  assert.equal(store.settings(uid).feedColumns, 4);
  assert.equal(store.settings(uid).feedRows, 8);
  throwsDe(() => store.updateSettings(uid, { feedColumns: 0 }), /Spalten/);
  throwsDe(() => store.updateSettings(uid, { feedRows: 16 }), /Nachrichten/);
}));

test('HTML-Export: Podcasts und Feeds überstehen Export und Wiederherstellung', async () => {
  const { buildHtml, parseHtml, toDump } = await import('../public/netscape.js');
  withStore((store, uid) => {
    store.create(uid, 'pages', { name: 'News' });
    const news = store.state(uid).pages.find((p) => p.name === 'News');
    store.create(uid, 'podcasts', { name: 'P', feed_url: 'https://example.com/p.xml', page_id: news.id });
    store.create(uid, 'feeds', { feed_url: 'https://example.com/f.xml', page_id: news.id });
    store.importAll(uid, toDump(parseHtml(buildHtml(store.exportAll(uid)))));
    const again = store.state(uid, store.state(uid).pages.find((p) => p.name === 'News').id);
    assert.deepEqual(again.podcasts.map((p) => p.name), ['P']);
    assert.deepEqual(again.feeds.map((f) => [f.name, f.feed_url]), [['', 'https://example.com/f.xml']]);
  })();
});

test('Anwendungen: optionale externe Adresse (Standard https), Export und Import', withStore((store, uid) => {
  store.create(uid, 'apps', { name: 'Proxmox', url: 'https://192.168.77.55:8006', url_ext: 'pve.example.com' });
  store.create(uid, 'apps', { name: 'Nur lokal', url: 'http://nas.lan' });
  const [pve, nas] = store.state(uid).apps;
  assert.equal(pve.url_ext, 'https://pve.example.com/'.replace(/\/$/, ''));
  assert.equal(nas.url_ext, '');
  store.update(uid, 'apps', nas.id, { url_ext: 'http://nas.example.com' });
  store.update(uid, 'apps', pve.id, { url_ext: '' });
  assert.deepEqual(store.state(uid).apps.map((a) => a.url_ext), ['', 'http://nas.example.com']);
  throwsDe(() => store.update(uid, 'apps', nas.id, { url_ext: 'ftp://x' }), /http/);

  const dump = store.exportAll(uid);
  assert.equal(dump.apps[1].url_ext, 'http://nas.example.com');
  store.importAll(uid, dump);
  assert.deepEqual(store.state(uid).apps.map((a) => a.url_ext), ['', 'http://nas.example.com']);
}));

test('Notiz: eine je Benutzer, Leerraum löscht, zu lange wird abgelehnt', withStore((store, uid) => {
  const other = store.createUser({ username: 'zweiter', role: 'user', hash: 'x' });
  assert.equal(store.hasNote(uid), false);
  assert.equal(store.getNote(uid), '');
  store.setNote(uid, 'Milch\nBrot');
  store.setNote(uid, 'Milch\nBrot\nEier');
  assert.equal(store.getNote(uid), 'Milch\nBrot\nEier');
  assert.equal(store.hasNote(uid), true);
  assert.equal(store.hasNote(other), false); // nicht die des anderen Benutzers
  throwsDe(() => store.setNote(uid, 'x'.repeat(20001)), /zu lang/);
  throwsDe(() => store.setNote(uid, 42), /zu lang/);
  assert.equal(store.getNote(uid), 'Milch\nBrot\nEier');
  store.setNote(uid, ' \n ');
  assert.equal(store.hasNote(uid), false);
}));

test('HTML: gleiche Seitennamen, Leerzeichen in Adressen und mehrzeilige Beschreibung', async () => {
  const { buildHtml, parseHtml, toDump } = await import('../public/netscape.js');
  withStore((store, uid) => {
    store.create(uid, 'pages', { name: 'Start' });
    for (const [i, page] of store.state(uid).pages.entries()) {
      const url = 'https://example.com/Meine Unterlagen/' + i;
      const name = 'Test  ' + i;
      const item = { name, page_id: page.id };
      store.create(uid, 'apps', { ...item, url, url_ext: url + ' extern', description: 'A  & B\n  C' });
      store.create(uid, 'categories', item);
      const category_id = store.state(uid, page.id).categories[0].id;
      store.create(uid, 'bookmarks', { category_id, name, url });
      for (const kind of ['feeds', 'podcasts']) store.create(uid, kind, { ...item, feed_url: url });
    }
    const original = store.exportAll(uid);
    const parsed = parseHtml(buildHtml(original));
    assert.equal(parsed.skipped, 0);
    const dump = toDump(parsed);
    store.importAll(uid, dump);
    assert.deepEqual(store.exportAll(uid), original);
    dump.apps[1].pageIndex = 99;
    assert.throws(() => store.importAll(uid, dump));
    assert.deepEqual(store.exportAll(uid), original);
  })();
});

test('HTML: einzelne umbenannte Seite, leere Kategorien und Einstellungen', async () => {
  const { buildHtml, parseHtml, toDump } = await import('../public/netscape.js');
  withStore((store, uid) => {
    store.update(uid, 'pages', store.state(uid).page, { name: 'Büro  &  Co' });
    store.updateSettings(uid, { title: 'Nur  Einstellungen' });
    for (const empty of [true, false]) {
      if (!empty) store.create(uid, 'categories', { name: 'Leer' });
      const original = store.exportAll(uid);
      const backup = buildHtml(original);
      store.importAll(uid, { pages: ['Andere'], settings: { title: 'Neu' } });
      store.importAll(uid, toDump(parseHtml(backup)));
      assert.deepEqual(store.exportAll(uid), original);
    }
  })();
});
