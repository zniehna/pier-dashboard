import { readFileSync } from 'node:fs';
import { hasLocale } from './i18n.js';

// `message` ist ein Schlüssel aus public/locales/*.json (fehlt er dort, wird der Text selbst ausgegeben);
// `params` füllt die Platzhalter {name}, Werte mit „@“ am Anfang sind selbst Schlüssel (z. B. Feldnamen).
export class HttpError extends Error {
  constructor(status, message, params = {}, headers = {}) {
    super(message);
    this.status = status;
    this.params = params;
    this.headers = headers;
  }
}

// Obergrenzen je Benutzer (Schutz vor unbegrenztem Wachstum der Datenbank).
export const LIMITS = { apps: 500, categories: 200, bookmarks: 5000, pages: 20, podcasts: 100, feeds: 60, users: 100, note: 20000 };

const bad = (key, params = {}) => new HttpError(400, key, params);

const text = (max, required = false) => (v, label) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad('val.empty', { label });
  if (s.length > max) throw bad('val.tooLongMax', { label, max });
  return s;
};

const url = (v, label) => {
  let s = String(v ?? '').trim();
  if (!s) throw bad('val.empty', { label });
  if (s.length > 2000) throw bad('val.tooLong', { label });
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw bad('val.invalid', { label });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw bad('val.scheme', { label });
  return s;
};

// Zweite (externe) Adresse einer Anwendung: leer erlaubt, ohne Schema gilt https.
const urlExternal = (v, label) => {
  const s = String(v ?? '').trim();
  if (!s) return '';
  return url(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`, label);
};

const ICON_RE = /^(mdi:[a-z0-9-]+|di:[a-z0-9._-]+|https?:\/\/\S+)$/i;
const icon = (v, label) => {
  const s = String(v ?? '').trim();
  if (s.startsWith('/uploads/')) return ''; // eigene Bilder gibt es nicht mehr (alte Exporte bleiben importierbar)
  if (s && (s.length > 500 || !ICON_RE.test(s))) throw bad('val.format', { label });
  return s;
};

const int = (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw bad('val.invalid', { label });
  return n;
};

const bool = (v) => v === true || v === 'true' || v === 1;

const range = (min, max, unit) => (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad('val.range', { label, min, max, unit });
  return n;
};

const choice = (...allowed) => (v, label) => {
  if (!allowed.includes(v)) throw bad('val.invalid', { label });
  return v;
};

// Pro Tabelle: Feld -> [Label, Validator, Pflicht beim Anlegen]
export const RULES = {
  apps: {
    name: ['@field.name', text(100, true), true],
    url: ['@field.address', url, true],
    url_ext: ['@field.addressExt', urlExternal],
    icon: ['@field.icon', icon],
    description: ['@field.description', text(200)],
    page_id: ['@field.page', int],
  },
  categories: {
    name: ['@field.name', text(100, true), true],
    page_id: ['@field.page', int],
  },
  pages: {
    name: ['@field.name', text(100, true), true],
  },
  bookmarks: {
    name: ['@field.name', text(100, true), true],
    url: ['@field.address', url, true],
    icon: ['@field.icon', icon],
    category_id: ['@field.category', int, true],
  },
  podcasts: {
    name: ['@field.name', text(100)],
    feed_url: ['@field.feedUrl', url, true],
    page_id: ['@field.page', int],
  },
  feeds: {
    name: ['@field.name', text(100)],
    feed_url: ['@field.feedUrl', url, true],
    page_id: ['@field.page', int],
  },
};

// Persönliche Einstellungen je Benutzer.
export const SETTING_RULES = {
  language: [
    '@field.language',
    (v, label) => {
      if (v !== 'auto' && !hasLocale(String(v))) throw bad('val.invalid', { label });
      return String(v);
    },
  ],
  title: ['@field.title', text(60)],
  theme: ['@field.theme', choice('auto', 'dark', 'light')],
  accent: [
    '@field.accent',
    (v, label) => {
      if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw bad('val.invalid', { label });
      return String(v).toLowerCase();
    },
  ],
  searchEngine: [
    '@field.searchEngine',
    (v, label) => {
      const s = String(v ?? '').trim();
      if (!s.includes('%s') || !/^https?:\/\//i.test(s) || s.length > 500) {
        throw bad('val.searchEngine', { label });
      }
      return s;
    },
  ],
  newTab: ['@field.newTab', bool],
  showClock: ['@field.clock', bool],
  monochromeIcons: ['@field.monoIcons', bool],
  // 'auto' = an bei deutscher Oberfläche (der Knopf spielt einen deutschen Sender), sonst aus; true/false erzwingt es.
  newsButton: ['@field.newsButton', (v) => (v === 'auto' ? 'auto' : bool(v))],
  showStatus: ['@field.showStatus', bool],
  timeZone: [
    '@field.timeZone',
    (v, label) => {
      const s = String(v ?? '').trim();
      if (s === 'auto') return s;
      try {
        // Nur echte Zeitzonen (z. B. Europe/Berlin); Intl wirft bei allem anderen
        if (s.length > 64 || !s.includes('/') && s !== 'UTC') throw new RangeError();
        new Intl.DateTimeFormat('de-DE', { timeZone: s });
      } catch {
        throw bad('val.timeZone', { label });
      }
      return s;
    },
  ],
  feedColumns: ['@field.feedColumns', range(1, 6, '@unit.columns')],
  feedRows: ['@field.feedRows', range(2, 15, '@unit.messages')],
  fontFamily: ['@field.fontFamily', choice('system', 'times', 'arial', 'courier')],
  fontSize: [
    '@field.fontSize',
    (v, label) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 10 || n > 28) throw bad('val.fontSize', { label });
      return n;
    },
  ],
};

// Einstellungen, die für den ganzen Server gelten (nur Administratoren).
export const SERVER_SETTING_RULES = {
  allowedHosts: [
    '@field.allowedHosts',
    (v, label) => {
      const list = String(v ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
      if (list.some((h) => !/^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h))) {
        throw bad('val.hosts', { label });
      }
      const out = list.join(', ');
      if (out.length > 500) throw bad('val.tooLong', { label });
      return out;
    },
  ],
};

// Standardwerte liegen versioniert in config.default.json; eigene Werte stehen nur in der Datenbank (data/).
export const DEFAULT_SETTINGS = JSON.parse(
  readFileSync(new URL('../config.default.json', import.meta.url), 'utf8'),
);

// Prüft nur die übergebenen Felder; beim Anlegen (`partial = false`) müssen Pflichtfelder vorhanden sein.
export function clean(rules, body, { partial }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('err.badRequest');
  const out = {};
  for (const [key, [label, check, required]] of Object.entries(rules)) {
    if (body[key] === undefined) {
      if (required && !partial) throw bad('val.missing', { label });
      continue;
    }
    out[key] = check(body[key], label);
  }
  return out;
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/i;
export const username = (v) => {
  const s = String(v ?? '').trim();
  if (!USERNAME_RE.test(s)) throw bad('val.username');
  return s;
};
export const role = choice('admin', 'user');
