import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SETTINGS, HttpError, LIMITS, RULES, SERVER_SETTING_RULES, SETTING_RULES, clean,
} from './validate.js';

const FIELDS = {
  apps: ['name', 'url', 'url_ext', 'icon', 'description'],
  categories: ['name'],
  bookmarks: ['name', 'url', 'icon', 'category_id'],
  pages: ['name'],
  podcasts: ['name', 'feed_url', 'page_id'],
  feeds: ['name', 'feed_url', 'page_id'],
};
const PAGED = ['apps', 'categories', 'podcasts', 'feeds']; // Tabellen, deren Einträge zu einer Seite gehören
const LIMIT_OF = { apps: LIMITS.apps, categories: LIMITS.categories, bookmarks: LIMITS.bookmarks, pages: LIMITS.pages, podcasts: LIMITS.podcasts, feeds: LIMITS.feeds };
const DEFAULT_PAGE = 'Start';

const USER_KEYS = Object.keys(SETTING_RULES);
const SERVER_KEYS = Object.keys(SERVER_SETTING_RULES);
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

export function openStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'dashboard.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
      password_hash TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 0,
      temp_expires INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS apps (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS pages (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );
    CREATE TABLE IF NOT EXISTS server_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS podcasts (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      feed_url TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS feeds (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      feed_url TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS notes (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS podcast_progress (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ep_url TEXT NOT NULL,
      position REAL NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, ep_url)
    );
    DROP TABLE IF EXISTS uploads; -- eigene Bilder gibt es nicht mehr
    DELETE FROM server_settings WHERE key = 'maxUploadMb';
  `);

  // Ältere Datenbanken (vor der Benutzerverwaltung) bekommen die Besitzer-Spalte nachgerüstet.
  const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
  for (const t of ['apps', 'categories', 'podcasts']) {
    if (!hasColumn(t, 'user_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`);
  }
  if (!hasColumn('apps', 'url_ext')) db.exec("ALTER TABLE apps ADD COLUMN url_ext TEXT NOT NULL DEFAULT ''");
  for (const t of ['apps', 'categories', 'podcasts']) {
    if (!hasColumn(t, 'page_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS pages_user ON pages(user_id, position);
    CREATE INDEX IF NOT EXISTS categories_page ON categories(page_id, position);
    CREATE INDEX IF NOT EXISTS apps_page ON apps(page_id, position);
    CREATE INDEX IF NOT EXISTS apps_user ON apps(user_id, position);
    CREATE INDEX IF NOT EXISTS categories_user ON categories(user_id, position);
    CREATE INDEX IF NOT EXISTS bookmarks_cat ON bookmarks(category_id, position);
    CREATE INDEX IF NOT EXISTS podcasts_page ON podcasts(page_id, position);
    CREATE INDEX IF NOT EXISTS podcasts_user ON podcasts(user_id, position);
    CREATE INDEX IF NOT EXISTS feeds_page ON feeds(page_id, position);
  `);

  const table = (name) => {
    if (!FIELDS[name]) throw new HttpError(404, 'err.unknownResource');
    return name;
  };

  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const OWN_CATEGORIES = 'SELECT id FROM categories WHERE user_id = ?';

  // Jeder Benutzer hat mindestens eine Seite; fehlt sie (neuer Benutzer, ältere Datenbank), entsteht „Start“.
  const firstPageId = (userId) => {
    const row = db.prepare('SELECT id FROM pages WHERE user_id = ? ORDER BY position, id LIMIT 1').get(userId);
    if (row) return row.id;
    return Number(db.prepare('INSERT INTO pages (user_id, name, position) VALUES (?, ?, 0)').run(userId, DEFAULT_PAGE).lastInsertRowid);
  };

  // Migration: Anwendungen und Kategorien ohne Seite kommen auf die erste Seite ihres Benutzers.
  for (const u of db.prepare('SELECT id FROM users').all()) firstPageId(u.id);
  for (const t of ['apps', 'categories']) {
    db.exec(`UPDATE ${t} SET page_id = (SELECT p.id FROM pages p WHERE p.user_id = ${t}.user_id ORDER BY p.position, p.id LIMIT 1)
             WHERE page_id IS NULL AND user_id IS NOT NULL`);
  }

  const requirePage = (userId, id) => {
    if (!db.prepare('SELECT 1 FROM pages WHERE id = ? AND user_id = ?').get(id, userId)) throw new HttpError(400, 'err.noPage');
  };

  const count = (name, userId) =>
    name === 'bookmarks'
      ? db.prepare(`SELECT COUNT(*) AS n FROM bookmarks WHERE category_id IN (${OWN_CATEGORIES})`).get(userId).n
      : db.prepare(`SELECT COUNT(*) AS n FROM ${name} WHERE user_id = ?`).get(userId).n;

  const nextPosition = (name, userId, data) => {
    if (name === 'bookmarks') {
      return db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM bookmarks WHERE category_id = ?').get(data.category_id).p;
    }
    if (PAGED.includes(name)) {
      return db.prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM ${name} WHERE user_id = ? AND page_id = ?`).get(userId, data.page_id).p;
    }
    return db.prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM ${name} WHERE user_id = ?`).get(userId).p;
  };

  const requireCategory = (userId, id) => {
    if (!db.prepare('SELECT 1 FROM categories WHERE id = ? AND user_id = ?').get(id, userId)) {
      throw new HttpError(400, 'err.noCategory');
    }
  };

  const insert = (name, userId, data) => {
    if (count(name, userId) >= LIMIT_OF[name]) throw new HttpError(400, 'err.limitItems', { max: LIMIT_OF[name] });
    if (name === 'bookmarks') requireCategory(userId, data.category_id);
    if (PAGED.includes(name)) {
      const pageId = data.page_id ?? firstPageId(userId);
      requirePage(userId, pageId);
      const position = nextPosition(name, userId, { page_id: pageId });
      let res;
      if (name === 'apps') {
        res = db
          .prepare('INSERT INTO apps (name, url, url_ext, icon, description, user_id, page_id, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(data.name, data.url, data.url_ext ?? '', data.icon ?? '', data.description ?? '', userId, pageId, position);
      } else if (name === 'podcasts' || name === 'feeds') {
        res = db
          .prepare(`INSERT INTO ${name} (name, feed_url, user_id, page_id, position) VALUES (?, ?, ?, ?, ?)`)
          .run(data.name ?? '', data.feed_url, userId, pageId, position);
      } else {
        res = db.prepare('INSERT INTO categories (name, user_id, page_id, position) VALUES (?, ?, ?, ?)').run(data.name, userId, pageId, position);
      }
      return Number(res.lastInsertRowid);
    }
    const cols = FIELDS[name];
    const position = nextPosition(name, userId, data);
    if (name === 'bookmarks') {
      const res = db
        .prepare('INSERT INTO bookmarks (name, url, icon, category_id, position) VALUES (?, ?, ?, ?, ?)')
        .run(data.name, data.url ?? '', data.icon ?? '', data.category_id, position);
      return Number(res.lastInsertRowid);
    }
    const names = [...cols, 'user_id', 'position'];
    const values = [...cols.map((c) => data[c] ?? ''), userId, position];
    const res = db.prepare(`INSERT INTO ${name} (${names}) VALUES (${names.map(() => '?')})`).run(...values);
    return Number(res.lastInsertRowid);
  };

  /* ---------- Einstellungen ---------- */

  const parseJson = (value) => {
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  };

  const settings = (userId) => {
    const out = pick(DEFAULT_SETTINGS, USER_KEYS);
    for (const row of db.prepare('SELECT key, value FROM user_settings WHERE user_id = ?').all(userId)) {
      const v = parseJson(row.value);
      if (USER_KEYS.includes(row.key) && v !== undefined) out[row.key] = v;
    }
    return out;
  };

  let serverCache = null;
  const serverSettings = () => {
    if (serverCache) return serverCache;
    const out = pick(DEFAULT_SETTINGS, SERVER_KEYS);
    for (const row of db.prepare('SELECT key, value FROM server_settings').all()) {
      const v = parseJson(row.value);
      if (SERVER_KEYS.includes(row.key) && v !== undefined) out[row.key] = v;
    }
    serverCache = out;
    return out;
  };

  const pagesOf = (userId) => {
    firstPageId(userId);
    return db.prepare('SELECT id, name FROM pages WHERE user_id = ? ORDER BY position, id').all(userId);
  };

  // Kategorien samt Lesezeichen: einer Seite (pageId) oder aller Seiten (null), in der Reihenfolge der Seiten.
  const loadCategories = (userId, pageId) => {
    const only = pageId == null ? '' : ' AND c.page_id = ?';
    const args = pageId == null ? [userId] : [userId, pageId];
    const cats = db
      .prepare(
        `SELECT c.id, c.name, c.position, c.page_id FROM categories c JOIN pages p ON p.id = c.page_id
         WHERE c.user_id = ?${only} ORDER BY p.position, p.id, c.position, c.id`,
      )
      .all(...args);
    const byCategory = new Map(cats.map((c) => [c.id, []]));
    const rows = db
      .prepare(
        `SELECT b.id, b.category_id, b.name, b.url, b.icon, b.position FROM bookmarks b JOIN categories c ON c.id = b.category_id
         WHERE c.user_id = ?${only} ORDER BY b.position, b.id`,
      )
      .all(...args);
    for (const b of rows) byCategory.get(b.category_id)?.push(b);
    return cats.map((c) => ({ ...c, bookmarks: byCategory.get(c.id) }));
  };

  const loadApps = (userId, pageId) => {
    const only = pageId == null ? '' : ' AND a.page_id = ?';
    return db
      .prepare(
        `SELECT a.id, a.name, a.url, a.url_ext, a.icon, a.description, a.position, a.page_id FROM apps a JOIN pages p ON p.id = a.page_id
         WHERE a.user_id = ?${only} ORDER BY p.position, p.id, a.position, a.id`,
      )
      .all(...(pageId == null ? [userId] : [userId, pageId]));
  };

  const loadPodcasts = (userId, pageId) => {
    const only = pageId == null ? '' : ' AND po.page_id = ?';
    return db
      .prepare(
        `SELECT po.id, po.name, po.feed_url, po.position, po.page_id FROM podcasts po JOIN pages p ON p.id = po.page_id
         WHERE po.user_id = ?${only} ORDER BY p.position, p.id, po.position, po.id`,
      )
      .all(...(pageId == null ? [userId] : [userId, pageId]));
  };

  const loadFeeds = (userId, pageId) => {
    const only = pageId == null ? '' : ' AND f.page_id = ?';
    return db
      .prepare(
        `SELECT f.id, f.name, f.feed_url, f.position, f.page_id FROM feeds f JOIN pages p ON p.id = f.page_id
         WHERE f.user_id = ?${only} ORDER BY p.position, p.id, f.position, f.id`,
      )
      .all(...(pageId == null ? [userId] : [userId, pageId]));
  };

  // Zustand für die Oberfläche: Seitenliste immer, Anwendungen, Kategorien, Podcasts und Feeds nur der gewünschten Seite (sonst der ersten).
  const state = (userId, pageId = null) => {
    const pages = pagesOf(userId);
    const current = pages.find((p) => p.id === pageId) ?? pages[0];
    return {
      settings: settings(userId),
      apps: loadApps(userId, current.id),
      pages,
      page: current.id,
      categories: loadCategories(userId, current.id),
      podcasts: loadPodcasts(userId, current.id),
      feeds: loadFeeds(userId, current.id),
    };
  };

  // Alle Adressen und Kategorien aller Seiten (für die Duplikat-Erkennung und die Zuordnung beim Import).
  const overview = (userId) => ({
    pages: pagesOf(userId),
    apps: db.prepare('SELECT url FROM apps WHERE user_id = ?').all(userId),
    categories: loadCategories(userId, null).map((c) => ({ id: c.id, name: c.name, page_id: c.page_id, bookmarks: c.bookmarks.map((b) => ({ url: b.url })) })),
  });

  const saveUserSettings = (userId, data) => {
    const stmt = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value',
    );
    for (const [k, v] of Object.entries(data)) stmt.run(userId, k, JSON.stringify(v));
  };

  const listOf = (v, max, label) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > max) throw new HttpError(400, 'err.invalidOrTooMany', { label });
    return v;
  };

  // Prüft eine komplette Sicherung vorab; wirft bei jedem Fehler, bevor irgendetwas geschrieben wird.
  const parseDump = (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'err.importFile');
    let total = 0;
    const pageName = (v) => clean(RULES.pages, { name: v }, { partial: false }).name;
    const pages = listOf(body.pages, LIMITS.pages, '@group.pages').map(pageName);
    // New backups can distinguish identical titles by position. Legacy files use names.
    const pageOf = (item) => {
      const name = item?.page ? pageName(item.page) : null;
      const index = item?.pageIndex;
      if (index !== undefined) {
        if (!Number.isInteger(index) || !name || pages[index] !== name) throw new HttpError(400, 'err.importFile');
        return index;
      }
      if (!name) return 0;
      if (!pages.includes(name)) pages.push(name);
      return pages.indexOf(name);
    };
    const apps = listOf(body.apps, LIMITS.apps, '@group.apps').map((a) => {
      const { page_id: _ignored, ...rest } = clean(RULES.apps, a, { partial: false });
      const page = pageOf(a);
      return { ...rest, page };
    });
    const categories = listOf(body.categories, LIMITS.categories, '@group.categories').map((c) => {
      const bookmarks = listOf(c?.bookmarks, LIMITS.bookmarks, '@group.bookmarks').map((b) =>
        clean(RULES.bookmarks, { ...b, category_id: 0 }, { partial: false }),
      );
      total += bookmarks.length;
      const page = pageOf(c);
      return { name: clean(RULES.categories, c, { partial: false }).name, page, bookmarks };
    });
    const podcasts = listOf(body.podcasts, LIMITS.podcasts, '@group.podcasts').map((po) => {
      const { page_id: _ignored, ...rest } = clean(RULES.podcasts, po, { partial: false });
      const page = pageOf(po);
      return { ...rest, page };
    });
    const feeds = listOf(body.feeds, LIMITS.feeds, '@group.feeds').map((f) => {
      const { page_id: _ignored, ...rest } = clean(RULES.feeds, f, { partial: false });
      const page = pageOf(f);
      return { ...rest, page };
    });
    if (total > LIMITS.bookmarks) throw new HttpError(400, 'err.tooManyBookmarks');
    if (pages.length > LIMITS.pages) throw new HttpError(400, 'err.tooManyPages', { max: LIMITS.pages });
    const prefs = body.settings && typeof body.settings === 'object'
      ? clean(SETTING_RULES, pick(body.settings, USER_KEYS), { partial: true })
      : {};
    return { apps, categories, pages, podcasts, feeds, prefs };
  };

  const user = (row) =>
    row && {
      id: row.id,
      username: row.username,
      role: row.role,
      mustChange: Boolean(row.must_change),
    };

  return {
    state,
    overview,
    settings,
    serverSettings,

    /* ----- Daten (immer nur die des angegebenen Benutzers) ----- */

    create(userId, name, body) {
      const data = clean(RULES[table(name)], body, { partial: false });
      return transaction(() => insert(name, userId, data));
    },

    update(userId, name, id, body) {
      const data = clean(RULES[table(name)], body, { partial: true });
      if (data.category_id !== undefined) requireCategory(userId, data.category_id);
      if (PAGED.includes(name) && data.page_id !== undefined) {
        requirePage(userId, data.page_id);
        const current = db.prepare(`SELECT page_id FROM ${name} WHERE id = ? AND user_id = ?`).get(id, userId);
        // Wechselt der Eintrag die Seite, steht er dort zuletzt.
        if (current && current.page_id !== data.page_id) data.position = nextPosition(name, userId, data);
        else delete data.page_id;
      }
      const keys = Object.keys(data);
      if (!keys.length) return;
      const owner = name === 'bookmarks' ? `category_id IN (${OWN_CATEGORIES})` : 'user_id = ?';
      const res = db
        .prepare(`UPDATE ${name} SET ${keys.map((k) => `${k} = ?`)} WHERE id = ? AND ${owner}`)
        .run(...keys.map((k) => data[k]), id, userId);
      if (!res.changes) throw new HttpError(404, 'err.itemNotFound');
    },

    remove(userId, name, id) {
      if (table(name) === 'pages' && count('pages', userId) <= 1) throw new HttpError(400, 'err.lastPage');
      const owner = table(name) === 'bookmarks' ? `category_id IN (${OWN_CATEGORIES})` : 'user_id = ?';
      db.prepare(`DELETE FROM ${name} WHERE id = ? AND ${owner}`).run(id, userId);
    },

    // Setzt die Reihenfolge; bei Lesezeichen wird dabei auch die Kategorie übernommen.
    reorder(userId, name, ids, categoryId) {
      if (!Array.isArray(ids) || ids.length > LIMITS.bookmarks || !ids.every(Number.isInteger)) {
        throw new HttpError(400, 'err.badOrder');
      }
      transaction(() => {
        if (table(name) === 'bookmarks') {
          requireCategory(userId, categoryId);
          const stmt = db.prepare(
            `UPDATE bookmarks SET position = ?, category_id = ? WHERE id = ? AND category_id IN (${OWN_CATEGORIES})`,
          );
          ids.forEach((id, i) => stmt.run(i, categoryId, id, userId));
        } else {
          const stmt = db.prepare(`UPDATE ${name} SET position = ? WHERE id = ? AND user_id = ?`);
          ids.forEach((id, i) => stmt.run(i, id, userId));
        }
      });
    },

    updateSettings(userId, body) {
      saveUserSettings(userId, clean(SETTING_RULES, body, { partial: true }));
    },

    updateServerSettings(body) {
      const data = clean(SERVER_SETTING_RULES, body, { partial: true });
      const stmt = db.prepare(
        'INSERT INTO server_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      );
      for (const [k, v] of Object.entries(data)) stmt.run(k, JSON.stringify(v));
      serverCache = null;
    },

    exportAll(userId) {
      const s = state(userId);
      const pages = pagesOf(userId);
      const location = new Map(pages.map((p, pageIndex) => [p.id, { page: p.name, pageIndex }]));
      const cols = (row, keys) => Object.fromEntries(keys.map((c) => [c, row[c]]));
      return {
        version: 2,
        settings: s.settings,
        apps: loadApps(userId, null).map((a) => ({ ...cols(a, FIELDS.apps), ...location.get(a.page_id) })),
        pages: pages.map((p) => p.name),
        categories: loadCategories(userId, null).map((c) => ({
          name: c.name,
          ...location.get(c.page_id),
          bookmarks: c.bookmarks.map((b) => cols(b, ['name', 'url', 'icon'])),
        })),
        podcasts: loadPodcasts(userId, null).map((po) => ({ name: po.name, feed_url: po.feed_url, ...location.get(po.page_id) })),
        feeds: loadFeeds(userId, null).map((f) => ({ name: f.name, feed_url: f.feed_url, ...location.get(f.page_id) })),
      };
    },

    // Hörstand je Folge (höchstens 100 Zeilen je Benutzer, ältere fallen weg; fertig gehörte Folgen werden gelöscht).
    getProgress(userId) {
      return db.prepare('SELECT ep_url AS url, position, duration FROM podcast_progress WHERE user_id = ?').all(userId);
    },
    setProgress(userId, url, position, duration) {
      if (duration > 0 && (position >= duration * 0.95 || duration - position < 15)) {
        db.prepare('DELETE FROM podcast_progress WHERE user_id = ? AND ep_url = ?').run(userId, url);
        return;
      }
      if (position < 5) return;
      const now = Date.now();
      db.prepare(`INSERT INTO podcast_progress (user_id, ep_url, position, duration, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, ep_url) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated_at = excluded.updated_at`)
        .run(userId, url, position, duration, now);
      db.prepare('DELETE FROM podcast_progress WHERE user_id = ? AND updated_at < ?').run(userId, now - 90 * 86400000);
      db.prepare(`DELETE FROM podcast_progress WHERE user_id = ? AND ep_url NOT IN
        (SELECT ep_url FROM podcast_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100)`).run(userId, userId);
    },

    // Adressen der genannten Anwendungen und Lesezeichen des Benutzers: [{ key: 'a:ID' | 'b:ID', url, ext }] (ext = externe Adresse, nur Anwendungen)
    linkUrls(userId, appIds, bookmarkIds) {
      const marks = (list) => list.map(() => '?').join(',');
      const apps = appIds.length
        ? db.prepare(`SELECT id, url, url_ext FROM apps WHERE user_id = ? AND id IN (${marks(appIds)})`).all(userId, ...appIds)
        : [];
      const bookmarks = bookmarkIds.length
        ? db.prepare(`SELECT b.id, b.url FROM bookmarks b JOIN categories c ON c.id = b.category_id WHERE c.user_id = ? AND b.id IN (${marks(bookmarkIds)})`).all(userId, ...bookmarkIds)
        : [];
      return [...apps.map((r) => ({ key: `a:${r.id}`, url: r.url, ext: r.url_ext })), ...bookmarks.map((r) => ({ key: `b:${r.id}`, url: r.url }))];
    },

    // Eine Notiz je Benutzer (reiner Text, höchstens LIMITS.note Zeichen); leer oder nur Leerraum löscht sie.
    getNote(userId) {
      return db.prepare('SELECT text FROM notes WHERE user_id = ?').get(userId)?.text ?? '';
    },
    hasNote(userId) {
      return Boolean(db.prepare('SELECT 1 FROM notes WHERE user_id = ?').get(userId));
    },
    setNote(userId, text) {
      if (typeof text !== 'string' || text.length > LIMITS.note) throw new HttpError(400, 'err.noteTooLong', { max: LIMITS.note });
      if (!text.trim()) {
        db.prepare('DELETE FROM notes WHERE user_id = ?').run(userId);
        return;
      }
      db.prepare('INSERT INTO notes (user_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at')
        .run(userId, text, Date.now());
    },

    getFeed(id, userId) {
      return db.prepare('SELECT id, name, feed_url, page_id FROM feeds WHERE id = ? AND user_id = ?').get(id, userId);
    },

    getPodcast(id, userId) {
      return db.prepare('SELECT id, name, feed_url, page_id FROM podcasts WHERE id = ? AND user_id = ?').get(id, userId);
    },

    // Ersetzt den gesamten Datenbestand des Benutzers; alles wird vorab validiert, Fehler lassen die Daten unberührt.
    importAll(userId, body) {
      const { apps, categories, pages, podcasts, feeds, prefs } = parseDump(body);
      transaction(() => {
        db.prepare('DELETE FROM podcasts WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM feeds WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM categories WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM pages WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM apps WHERE user_id = ?').run(userId);
        const pageIds = (pages.length ? pages : [DEFAULT_PAGE]).map((name) => insert('pages', userId, { name }));
        apps.forEach((a) => insert('apps', userId, { ...a, page_id: pageIds[a.page] }));
        for (const c of categories) {
          const categoryId = insert('categories', userId, { name: c.name, page_id: pageIds[c.page] });
          c.bookmarks.forEach((b) => insert('bookmarks', userId, { ...b, category_id: categoryId }));
        }
        podcasts.forEach((po) => insert('podcasts', userId, { ...po, page_id: pageIds[po.page] }));
        feeds.forEach((f) => insert('feeds', userId, { ...f, page_id: pageIds[f.page] }));
        saveUserSettings(userId, prefs);
      });
    },

    // Hängt Anwendungen und Lesezeichen an, ohne etwas zu löschen. Eine Kategorie ist entweder vorhanden (`id`) oder neu (`name`).
    appendAll(userId, body) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'err.importData');
      const apps = listOf(body.apps, LIMITS.apps, '@group.apps').map((a) => clean(RULES.apps, a, { partial: false }));
      const categories = listOf(body.categories, LIMITS.categories, '@group.categories').map((c) => {
        const bookmarks = listOf(c?.bookmarks, LIMITS.bookmarks, '@group.bookmarks').map((b) =>
          clean(RULES.bookmarks, { ...b, category_id: 0 }, { partial: false }),
        );
        if (c?.id !== undefined) {
          const id = Number(c.id);
          if (!Number.isInteger(id) || id < 0) throw new HttpError(400, 'err.noCategory');
          return { id, bookmarks };
        }
        return { ...clean(RULES.categories, c, { partial: false }), bookmarks };
      });
      transaction(() => {
        apps.forEach((a) => insert('apps', userId, a));
        for (const c of categories) {
          if (c.id !== undefined) requireCategory(userId, c.id);
          const categoryId = c.id ?? insert('categories', userId, c);
          c.bookmarks.forEach((b) => insert('bookmarks', userId, { ...b, category_id: categoryId }));
        }
      });
    },

    /* ----- Benutzer ----- */

    userCount: () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
    adminCount: () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n,

    findUser: (name) => db.prepare('SELECT * FROM users WHERE username = ?').get(String(name)),
    getUser: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
    publicUser: user,

    // Legt den ersten Benutzer nur an, solange noch keiner existiert (verhindert Rennen bei der Ersteinrichtung).
    createUser({ username, role, hash, mustChange = false, tempExpires = null }, { onlyFirst = false } = {}) {
      return transaction(() => {
        const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
        if (onlyFirst && n > 0) throw new HttpError(403, 'err.setupDone');
        if (n >= LIMITS.users) throw new HttpError(400, 'err.limitUsers', { max: LIMITS.users });
        if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
          throw new HttpError(409, 'err.userTaken');
        }
        const res = db
          .prepare('INSERT INTO users (username, role, password_hash, must_change, temp_expires, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(username, role, hash, mustChange ? 1 : 0, tempExpires, Date.now());
        const id = Number(res.lastInsertRowid);
        firstPageId(id);
        return id;
      });
    },

    listUsers: () =>
      db
        .prepare(
          `SELECT u.id, u.username, u.role, u.must_change AS mustChange, u.created_at AS createdAt,
                  (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id) AS lastSeen
           FROM users u ORDER BY u.username COLLATE NOCASE`,
        )
        .all()
        .map((u) => ({ ...u, mustChange: Boolean(u.mustChange) })),

    deleteUser(id) {
      transaction(() => {
        const target = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
        if (!target) throw new HttpError(404, 'err.userNotFound');
        if (target.role === 'admin' && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n <= 1) {
          throw new HttpError(400, 'err.lastAdmin');
        }
        db.prepare('DELETE FROM users WHERE id = ?').run(id);
      });
    },

    setPassword(id, hash, { mustChange = false, tempExpires = null } = {}) {
      const res = db
        .prepare('UPDATE users SET password_hash = ?, must_change = ?, temp_expires = ? WHERE id = ?')
        .run(hash, mustChange ? 1 : 0, tempExpires, id);
      if (!res.changes) throw new HttpError(404, 'err.userNotFound');
    },

    /* ----- Sitzungen ----- */

    createSession(userId, tokenHash, { now = Date.now(), maxAgeMs }) {
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(tokenHash, userId, now, now, now + maxAgeMs);
    },

    findSession(tokenHash, { now = Date.now(), idleMs }) {
      const row = db
        .prepare(
          `SELECT u.*, s.last_seen AS seen FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND s.last_seen > ?`,
        )
        .get(tokenHash, now, now - idleMs);
      return row && { user: user(row), seen: row.seen };
    },

    touchSession: (tokenHash, now = Date.now()) =>
      db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now, tokenHash),
    deleteSession: (tokenHash) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash),
    deleteSessionsOf: (userId) => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId),
    purgeSessions: ({ now = Date.now(), idleMs }) =>
      db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_seen <= ?').run(now, now - idleMs),

    /* ----- Übernahme von Daten aus der Zeit vor der Benutzerverwaltung ----- */

    hasOrphans: () =>
      Boolean(db.prepare('SELECT 1 FROM apps WHERE user_id IS NULL UNION ALL SELECT 1 FROM categories WHERE user_id IS NULL LIMIT 1').get()),

    adoptLegacy(userId) {
      transaction(() => {
        db.prepare('UPDATE apps SET user_id = ? WHERE user_id IS NULL').run(userId);
        db.prepare('UPDATE categories SET user_id = ? WHERE user_id IS NULL').run(userId);
        const legacy = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
        if (legacy) {
          for (const row of db.prepare('SELECT key, value FROM settings').all()) {
            const v = parseJson(row.value);
            if (v === undefined) continue;
            if (USER_KEYS.includes(row.key)) saveUserSettings(userId, { [row.key]: v });
            else if (SERVER_KEYS.includes(row.key)) {
              db.prepare('INSERT OR REPLACE INTO server_settings (key, value) VALUES (?, ?)').run(row.key, JSON.stringify(v));
            }
          }
          serverCache = null;
        }
      });
    },

    backup(file) {
      db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
    },

    close: () => db.close(),
  };
}
