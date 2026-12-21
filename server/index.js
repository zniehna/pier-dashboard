import http from 'node:http';
import pkg from '../package.json' with { type: 'json' };
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './db.js';
import { localeList, pickLanguage, tr } from './i18n.js';
import { HttpError, SERVER_SETTING_RULES, USERNAME_RE, role as checkRole, username as checkUsername } from './validate.js';
import { hostAllowed, parseAllowedHosts } from './hosts.js';
import { buildHtml } from '../public/netscape.js';
import { buildEmergencyHtml } from './notfall.js';
import { createNews, DEFAULT_FEED } from './news.js';
import { createPodcastService } from './podcasts.js';
import { createFeedService } from './feeds.js';
import { createStatusService } from './status.js';
import { createHomeIp } from './homeip.js';
import {
  DUMMY_HASH, FailureTracker, RateLimiter, checkPassword, clientIp, hashPassword, hashToken, isLocalRequest, isSecure,
  newToken, parseCookies, temporaryPassword, verifyPassword,
} from './auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(root, 'data'));
const port = Number(process.env.PORT ?? 5005);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const MAX_JSON = 2 * 1024 * 1024;
const MAX_AUTH_BODY = 8 * 1024;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SESSION_IDLE_MS = 7 * DAY; // ohne Aktivität läuft eine Sitzung nach 7 Tagen ab
const SESSION_MAX_MS = 30 * DAY; // spätestens nach 30 Tagen ist eine neue Anmeldung nötig
const TEMP_PASSWORD_MS = 7 * DAY; // so lange ist ein Einmal-Passwort gültig

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' https: data:; connect-src 'self' https://cdn.jsdelivr.net http://127.0.0.1:* https://127.0.0.1:* http://localhost:* https://localhost:* http://[::1]:*; " + // Loopback: Erreichbarkeits-Punkte für Adressen auf dem eigenen Gerät
    "media-src 'self' https://*.dradio.de https://*.deutschlandfunk.de https:; " +
    "style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const store = openStore(dataDir);
const news = createNews({ feedUrl: process.env.NEWS_FEED_URL || DEFAULT_FEED }); // NEWS_FEED_URL nur für Tests
const podcasts = createPodcastService();
const feeds = createFeedService();
const status = createStatusService();
// Heim-IP (für Zugriffe von zu Hause über den Tunnel); PUBLIC_IP_URL nur für Tests oder um es auszuschalten
const homeIp = createHomeIp(process.env.PUBLIC_IP_URL !== undefined ? { url: process.env.PUBLIC_IP_URL } : {});
homeIp.start();
// „Lokal“: direkt aufgerufen (LAN, WireGuard) oder über den Tunnel vom eigenen Anschluss aus.
const isLocal = (req) => isLocalRequest(req) || (Boolean(req.headers['cf-connecting-ip']) && homeIp.matches(clientIp(req)));

const audit = (event, details = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));

/* ---------- Einrichtungscode ---------- */

// Solange es keinen Benutzer gibt, verlangt die Ersteinrichtung einen Code (SETUP_CODE oder zufällig, steht im Log).
// So wird nicht der Erste, der die Seite aufruft, Administrator.
const normalizeCode = (v) => String(v ?? '').replace(/\s/g, '').toUpperCase();
let setupCode = null;
if (store.userCount() === 0) {
  const fromEnv = normalizeCode(process.env.SETUP_CODE);
  if (process.env.SETUP_CODE && fromEnv.length < 8) console.warn('SETUP_CODE is too short (at least 8 characters), using a random code instead.');
  setupCode = fromEnv.length >= 8 ? fromEnv : normalizeCode(temporaryPassword());
  console.log(`Setup code for the first sign-in: ${setupCode}`);
}
const sha = (v) => createHash('sha256').update(v).digest();
const setupCodeMatches = (given) => timingSafeEqual(sha(normalizeCode(given)), sha(setupCode));

/* ---------- Begrenzungen ---------- */

const apiLimiter = new RateLimiter({ limit: 1200, windowMs: MINUTE }); // alle Anfragen je IP
const authLimiter = new RateLimiter({ limit: 40, windowMs: MINUTE }); // Anmelde- und Sitzungsabfragen je IP
const ipFail = new FailureTracker({ threshold: 20, baseLockMs: MINUTE, maxLockMs: 15 * MINUTE });
const nameFail = new FailureTracker({ threshold: 30, baseLockMs: MINUTE, maxLockMs: 5 * MINUTE });
const pairFail = new FailureTracker({ threshold: 5, baseLockMs: 30_000, maxLockMs: 15 * MINUTE });
const passwordFail = new FailureTracker({ threshold: 5, baseLockMs: 30_000, maxLockMs: 15 * MINUTE });

const tooMany = (seconds) => new HttpError(429, 'err.tooMany', {}, { 'Retry-After': String(seconds) });
const lockedFor = (checks) => Math.max(0, ...checks.map(([tracker, key]) => tracker.locked(key)));

setInterval(() => store.purgeSessions({ idleMs: SESSION_IDLE_MS }), 60 * MINUTE).unref();

/* ---------- Sitzungen ---------- */

const COOKIE = 'sid';

function sessionOf(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token || token.length > 200) return null;
  const hash = hashToken(token);
  const found = store.findSession(hash, { idleMs: SESSION_IDLE_MS });
  if (!found) return null;
  if (Date.now() - found.seen > 5 * MINUTE) store.touchSession(hash);
  return { user: found.user, hash };
}

function startSession(ctx, userId) {
  const token = newToken();
  store.createSession(userId, hashToken(token), { maxAgeMs: SESSION_MAX_MS });
  ctx.cookie = cookieHeader(ctx, token, SESSION_MAX_MS / 1000);
}

const cookieHeader = (ctx, value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${ctx.secure ? '; Secure' : ''}`;

/* ---------- Routen ---------- */

const routes = [];
// auth: 'none' = öffentlich, 'any' = angemeldet (auch vor der Passwortänderung), 'user' = angemeldet und Passwort gesetzt, 'admin' = Administrator
const route = (method, pattern, auth, handler, { max = MAX_JSON, body = 'json' } = {}) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
  routes.push({ method, re, auth, handler, max, body });
};

const toId = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'err.invalidId');
  return n;
};

// Die Oberfläche nennt die offene Seite mit ?page=ID; ohne (oder bei ungültiger ID) kommt die erste Seite.
const pageParam = (ctx) => Number(ctx.query.get('page')) || null;
const fullState = (ctx, pageId = pageParam(ctx)) => ({
  ...store.state(ctx.session.user.id, pageId),
  version: pkg.version,
  user: { username: ctx.session.user.username, role: ctx.session.user.role },
  local: isLocal(ctx.req),
  hasNote: store.hasNote(ctx.session.user.id),
  ...(ctx.session.user.role === 'admin' && { server: store.serverSettings() }),
});

const str = (v, max = 256) => (typeof v === 'string' && v.length <= max ? v : '');
const loginFailed = () => new HttpError(401, 'err.login');

route('GET', '/healthz', 'none', () => ({ ok: true }), { body: 'none' });
route('GET', '/api/locales', 'none', () => ({ locales: localeList() }), { body: 'none' });

route('GET', '/api/session', 'none', (ctx) => ({
  setupRequired: store.userCount() === 0,
  ...(setupCode && store.userCount() === 0 && { setupCodeRequired: true }),
  user: ctx.session?.user ?? null,
}), { body: 'none' });

route('POST', '/api/auth/setup', 'none', async (ctx) => {
  if (store.userCount() > 0) throw new HttpError(403, 'err.setupDone');
  if (setupCode) {
    const key = [[ipFail, `ip:${ctx.ip}`]];
    const wait = lockedFor(key);
    if (wait) throw tooMany(wait);
    if (!setupCodeMatches(ctx.json?.code)) {
      ipFail.fail(key[0][1]);
      audit('setup-code-wrong', { ip: ctx.ip });
      throw new HttpError(403, 'err.setupCode');
    }
  }
  const name = checkUsername(ctx.json?.username);
  const password = checkPassword(ctx.json?.password, name);
  const hash = await hashPassword(password);
  const id = store.createUser({ username: name, role: 'admin', hash }, { onlyFirst: true });
  // Daten aus der Zeit vor der Benutzerverwaltung gehören dem ersten Administrator.
  if (store.hasOrphans()) store.adoptLegacy(id);
  setupCode = null;
  audit('setup', { user: name, ip: ctx.ip });
  startSession(ctx, id);
  return { user: store.publicUser(store.getUser(id)) };
}, { max: MAX_AUTH_BODY });

route('POST', '/api/auth/login', 'none', async (ctx) => {
  const name = str(ctx.json?.username, 64).trim().toLowerCase();
  const password = str(ctx.json?.password, 512);
  const keys = [[ipFail, `ip:${ctx.ip}`], [nameFail, `u:${name}`], [pairFail, `p:${ctx.ip}|${name}`]];
  const wait = lockedFor(keys);
  if (wait) {
    audit('login-locked', { user: name, ip: ctx.ip });
    throw tooMany(wait);
  }
  const user = USERNAME_RE.test(name) ? store.findUser(name) : undefined;
  const expired = user?.temp_expires && user.temp_expires < Date.now();
  // Auch bei unbekanntem Benutzer wird gehasht, damit Antwort und Dauer nichts verraten.
  const ok = await verifyPassword(password, user && !expired ? user.password_hash : DUMMY_HASH);
  if (!user || expired || !ok) {
    for (const [tracker, key] of keys) tracker.fail(key);
    audit('login-failed', { user: name, ip: ctx.ip });
    throw loginFailed();
  }
  pairFail.reset(`p:${ctx.ip}|${name}`);
  nameFail.reset(`u:${name}`);
  if (ctx.session) store.deleteSession(ctx.session.hash);
  startSession(ctx, user.id);
  audit('login', { user: user.username, ip: ctx.ip });
  return { user: store.publicUser(user) };
}, { max: MAX_AUTH_BODY });

route('POST', '/api/auth/logout', 'any', (ctx) => {
  store.deleteSession(ctx.session.hash);
  ctx.cookie = cookieHeader(ctx, '', 0);
  return { ok: true };
}, { body: 'none' });

route('POST', '/api/auth/password', 'any', async (ctx) => {
  const { user } = ctx.session;
  const key = [[passwordFail, `pw:${user.id}`]];
  const wait = lockedFor(key);
  if (wait) throw tooMany(wait);
  const row = store.getUser(user.id);
  const current = str(ctx.json?.current, 512);
  if (!(await verifyPassword(current, row.password_hash))) {
    passwordFail.fail(key[0][1]);
    audit('password-change-failed', { user: user.username, ip: ctx.ip });
    throw new HttpError(401, 'err.pwCurrent');
  }
  const next = checkPassword(ctx.json?.next, user.username);
  if (next === current) throw new HttpError(400, 'err.pwSame');
  store.setPassword(user.id, await hashPassword(next));
  passwordFail.reset(key[0][1]);
  // Alle bisherigen Sitzungen (auch auf anderen Geräten) enden; diese bekommt eine frische.
  store.deleteSessionsOf(user.id);
  startSession(ctx, user.id);
  audit('password-changed', { user: user.username, ip: ctx.ip });
  return { user: store.publicUser(store.getUser(user.id)) };
}, { max: MAX_AUTH_BODY });

/* Benutzerverwaltung (nur Administratoren) */

route('GET', '/api/users', 'admin', () => ({ users: store.listUsers() }), { body: 'none' });

route('POST', '/api/users', 'admin', async (ctx) => {
  const name = checkUsername(ctx.json?.username);
  const userRole = checkRole(ctx.json?.role, 'Rolle');
  const temp = temporaryPassword();
  store.createUser({ username: name, role: userRole, hash: await hashPassword(temp), mustChange: true, tempExpires: Date.now() + TEMP_PASSWORD_MS });
  audit('user-created', { user: name, role: userRole, by: ctx.session.user.username, ip: ctx.ip });
  return { users: store.listUsers(), username: name, temporaryPassword: temp };
}, { max: MAX_AUTH_BODY });

route('POST', '/api/users/:id/reset', 'admin', async (ctx) => {
  const id = toId(ctx.params.id);
  const target = store.getUser(id);
  if (!target) throw new HttpError(404, 'err.userNotFound');
  if (id === ctx.session.user.id) throw new HttpError(400, 'err.pwOwnReset');
  const temp = temporaryPassword();
  store.setPassword(id, await hashPassword(temp), { mustChange: true, tempExpires: Date.now() + TEMP_PASSWORD_MS });
  store.deleteSessionsOf(id);
  audit('password-reset', { user: target.username, by: ctx.session.user.username, ip: ctx.ip });
  return { users: store.listUsers(), username: target.username, temporaryPassword: temp };
}, { body: 'none' });

route('DELETE', '/api/users/:id', 'admin', (ctx) => {
  const id = toId(ctx.params.id);
  if (id === ctx.session.user.id) throw new HttpError(400, 'err.deleteSelf');
  const target = store.getUser(id);
  store.deleteUser(id);
  audit('user-deleted', { user: target?.username, by: ctx.session.user.username, ip: ctx.ip });
  return { users: store.listUsers() };
}, { body: 'none' });

/* Eigene Daten */

route('GET', '/api/state', 'user', (ctx) => fullState(ctx), { body: 'none' });
// Der Export ist eine Lesezeichen-Datei (Netscape-Format), die auch Browser einlesen können, samt unseren Zusatzangaben.
class Download {
  constructor(body, type, filename) {
    this.body = body;
    this.type = type;
    this.filename = filename;
  }
}
// Neueste Nachrichtensendung (Deutschlandfunk): Titel, Zeit, Dauer und Adresse der MP3, die der Browser selbst abspielt.
route('GET', '/api/news', 'user', () => news.latest(), { body: 'none' });
// Episoden eines abonnierten Podcasts abrufen (vom Server gecached)
route('GET', '/api/podcasts/:id/episodes', 'user', async (ctx) => {
  const id = toId(ctx.params.id);
  const po = store.getPodcast(id, ctx.session.user.id);
  if (!po) throw new HttpError(404, 'err.podcastNotFound');
  const feed = await podcasts.getEpisodes(po.feed_url);
  return { podcast: po, ...feed };
}, { body: 'none' });
// Hörstand (Position je Folge, geräteübergreifend)
route('GET', '/api/podcasts/progress', 'user', (ctx) => store.getProgress(ctx.session.user.id), { body: 'none' });
route('POST', '/api/podcasts/progress', 'user', (ctx) => {
  const url = str(ctx.json?.url, 1000);
  const position = Number(ctx.json?.position);
  const duration = Number(ctx.json?.duration) || 0;
  if (!/^https?:\/\//i.test(url || '') || !Number.isFinite(position) || position < 0 || position > 1e6 || duration < 0 || duration > 1e6) {
    throw new HttpError(400, 'err.badPosition');
  }
  store.setProgress(ctx.session.user.id, url, position, duration);
  return { ok: true };
});
// Feeds auf einer Webseite entdecken oder Feed prüfen
route('POST', '/api/podcasts/discover', 'user', async (ctx) => {
  const rawUrl = str(ctx.json?.url, 2000);
  if (!rawUrl) throw new HttpError(400, 'err.addressMissing');
  return await podcasts.getEpisodes(rawUrl);
});
// Nachrichten-Feeds: Meldungen eines eigenen Feeds (vom Server gecached) und Prüfung einer Adresse beim Anlegen
route('GET', '/api/feeds/:id/items', 'user', async (ctx) => {
  const feed = store.getFeed(toId(ctx.params.id), ctx.session.user.id);
  if (!feed) throw new HttpError(404, 'err.feedNotFound');
  return { feed, ...(await feeds.getItems(feed.feed_url)) };
}, { body: 'none' });
route('POST', '/api/feeds/discover', 'user', async (ctx) => {
  const rawUrl = str(ctx.json?.url, 2000);
  if (!rawUrl) throw new HttpError(400, 'err.addressMissing');
  return await feeds.getItems(rawUrl);
});
// Erreichbarkeit interner Adressen. Das Frontend nennt nur IDs der sichtbaren Einträge; die Adressen schlägt der Server selbst
// nach, er verbindet sich also nie zu frei gewählten Zielen. Aus dem eigenen Netz wird geprüft; von außen gilt jede interne
// Adresse, die dort angezeigt wird (ohne externe Adresse), als nicht erreichbar – ohne Verbindung, nur nach der Adressart.
route('POST', '/api/status', 'user', async (ctx) => {
  const local = isLocal(ctx.req);
  const ids = (v) => (Array.isArray(v) ? v.filter(Number.isInteger).slice(0, 300) : []);
  const found = store.linkUrls(ctx.session.user.id, ids(ctx.json?.apps), ids(ctx.json?.bookmarks));
  const result = local
    ? await status.checkMany(found)
    : await status.awayMany(found.map((f) => ({ key: f.key, url: f.ext || f.url })));
  const split = { apps: {}, bookmarks: {} };
  for (const [key, up] of Object.entries(result)) split[key[0] === 'a' ? 'apps' : 'bookmarks'][key.slice(2)] = up;
  return { local, ...split };
});
// Notiz (eine je Benutzer): wird erst beim Öffnen der Notizseite geladen, im Zustand steht nur, ob es eine gibt.
route('GET', '/api/note', 'user', (ctx) => ({ text: store.getNote(ctx.session.user.id) }), { body: 'none' });
route('PUT', '/api/note', 'user', (ctx) => {
  store.setNote(ctx.session.user.id, ctx.json?.text);
  return { hasNote: store.hasNote(ctx.session.user.id) };
}, { max: 256 * 1024 });
route('GET', '/api/overview', 'user', (ctx) => store.overview(ctx.session.user.id), { body: 'none' });
route('GET', '/api/export', 'user', (ctx) =>
  new Download(buildHtml(store.exportAll(ctx.session.user.id), { apps: tr(ctx.lang, 'group.apps'), podcasts: tr(ctx.lang, 'group.podcasts'), feeds: tr(ctx.lang, 'group.news') }), 'text/html; charset=utf-8', `${new Date().toISOString().slice(2, 10)}-pier.html`),
{ body: 'none' });

// Notfall-Datei: erste Seite als eigenständige HTML-Datei (Anwendungen mit beiden Adressen, Kategorien mit Lesezeichen).
route('GET', '/api/export/notfall', 'user', (ctx) => {
  const s = store.state(ctx.session.user.id);
  const date = new Date().toISOString().slice(0, 10);
  const html = buildEmergencyHtml({
    title: s.settings.title,
    page: s.pages.length > 1 ? s.pages.find((p) => p.id === s.page)?.name : '',
    date,
    apps: s.apps,
    categories: s.categories,
  }, {
    lang: ctx.lang,
    suffix: tr(ctx.lang, 'emergency.suffix'),
    intro: tr(ctx.lang, 'emergency.intro'),
    apps: tr(ctx.lang, 'group.apps'),
    local: tr(ctx.lang, 'emergency.local'),
  });
  return new Download(html, 'text/html; charset=utf-8', `${date.slice(2)}-pier-notfall.html`);
}, { body: 'none' });

route('POST', '/api/import', 'user', (ctx) => {
  store.importAll(ctx.session.user.id, ctx.json);
  return fullState(ctx);
}, { max: 96 * 1024 * 1024 }); // Full restore only: up to 5,000 bookmarks plus apps, including JSON escaping.

// Fügt Anwendungen und Lesezeichen hinzu, ohne vorhandene Daten anzutasten (Browser-Import mit Zuordnung).
route('POST', '/api/import/bookmarks', 'user', (ctx) => {
  store.appendAll(ctx.session.user.id, ctx.json);
  return fullState(ctx);
});

route('PUT', '/api/settings', 'user', (ctx) => {
  store.updateSettings(ctx.session.user.id, ctx.json);
  return fullState(ctx);
});

route('PUT', '/api/server', 'admin', (ctx) => {
  // Der Host dieser Anfrage muss weiter erlaubt sein, sonst sperrt sich der Administrator aus (IP und localhost gehen immer).
  if (ctx.json?.allowedHosts !== undefined) {
    const [label, normalize] = SERVER_SETTING_RULES.allowedHosts;
    const next = parseAllowedHosts(normalize(ctx.json.allowedHosts, label));
    if (!hostAllowed(ctx.req.headers.host, next)) {
      throw new HttpError(400, 'err.hostSelf', { host: ctx.req.headers.host });
    }
  }
  store.updateServerSettings(ctx.json);
  audit('server-settings', { by: ctx.session.user.username, ip: ctx.ip, keys: Object.keys(SERVER_SETTING_RULES) });
  return fullState(ctx);
});

route('PUT', '/api/order/:table', 'user', (ctx) => {
  store.reorder(ctx.session.user.id, ctx.params.table, ctx.json?.ids, ctx.json?.categoryId);
  return fullState(ctx);
});

route('POST', '/api/:table', 'user', (ctx) => {
  store.create(ctx.session.user.id, ctx.params.table, ctx.json);
  return fullState(ctx);
});

route('PUT', '/api/:table/:id', 'user', (ctx) => {
  store.update(ctx.session.user.id, ctx.params.table, toId(ctx.params.id), ctx.json);
  return fullState(ctx);
});

route('DELETE', '/api/:table/:id', 'user', (ctx) => {
  store.remove(ctx.session.user.id, ctx.params.table, toId(ctx.params.id));
  return fullState(ctx);
}, { body: 'none' });

/* ---------- Anfragen ---------- */

async function readBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) throw new HttpError(413, 'err.tooBig');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'err.tooBig');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...res.extraHeaders, ...headers });
  res.end(body);
}

const sendJson = (res, status, data, headers = {}) =>
  send(res, status, JSON.stringify(data), { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...headers });

// Dateien aus public/ tragen einen ETag (Hash des Inhalts) und antworten mit 304, wenn der Browser (oder Cloudflare) den Stand schon hat:
// „no-cache“ heißt „nachfragen“, und ohne Validator hätte jede Zwischenstufe nur raten können, ob ihre Kopie noch stimmt.
async function serveFile(res, baseDir, relPath, headers = {}, req = null) {
  const file = path.join(baseDir, path.normalize(relPath));
  if (!file.startsWith(baseDir + path.sep)) return send(res, 404, 'Not found');
  try {
    const data = await readFile(file);
    const etag = `"${createHash('sha1').update(data).digest('base64url')}"`;
    if (req?.headers['if-none-match'] === etag) return send(res, 304, '', { ETag: etag, ...headers });
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', ETag: etag, ...headers });
  } catch {
    send(res, 404, 'Not found');
  }
}

// Schreibende Anfragen müssen vom eigenen Origin kommen (zusätzlich zu SameSite=Strict und dem X-Dashboard-Header).
function checkSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'err.forbidden');
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      /* ungültiger Origin */
    }
    if (host !== req.headers.host) throw new HttpError(403, 'err.forbidden');
  }
}

async function handleApi(req, res, url, ip) {
  const secure = isSecure(req);
  const ctx = { req, res, url, ip, secure, query: url.searchParams, cookie: null };
  // HEAD (Monitoring, curl -I) verhält sich wie GET; den Body lässt Node bei HEAD-Antworten weg.
  const method = req.method === 'HEAD' ? 'GET' : req.method;

  const limited = apiLimiter.take(ip);
  if (limited) throw tooMany(limited);
  if (url.pathname.startsWith('/api/auth/') || url.pathname === '/api/session') {
    const wait = authLimiter.take(ip);
    if (wait) throw tooMany(wait);
  }

  const match = routes.find((r) => r.method === method && r.re.test(url.pathname));
  ctx.session = sessionOf(req);
  req.lang = pickLanguage(ctx.session ? store.settings(ctx.session.user.id).language : 'auto', req.headers['accept-language']);
  ctx.lang = req.lang;

  // Ohne Anmeldung gibt es für alles außer den öffentlichen Routen nur „401“ – auch für Pfade, die es nicht gibt.
  if ((!match || match.auth !== 'none') && !ctx.session) throw new HttpError(401, 'err.authRequired');
  if (!match) throw new HttpError(404, 'err.notFound');

  if (match.auth === 'user' || match.auth === 'admin') {
    if (ctx.session.user.mustChange) throw new HttpError(403, 'err.pwFirst');
    if (match.auth === 'admin' && ctx.session.user.role !== 'admin') throw new HttpError(403, 'err.forbidden');
  }

  if (method !== 'GET') {
    if (req.headers['x-dashboard'] !== '1') throw new HttpError(403, 'err.forbidden');
    checkSameOrigin(req);
  }

  ctx.params = url.pathname.match(match.re).groups ?? {};
  if (match.body !== 'none' && method !== 'GET') {
    ctx.raw = await readBody(req, match.max);
    if (match.body === 'json') {
      try {
        ctx.json = JSON.parse(ctx.raw.toString('utf8') || 'null');
      } catch {
        throw new HttpError(400, 'err.badJson');
      }
    }
  }

  const result = await match.handler(ctx);
  if (result instanceof Download) {
    return send(res, 200, result.body, {
      'Content-Type': result.type,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Cache-Control': 'no-store',
    });
  }
  sendJson(res, 200, result, ctx.cookie ? { 'Set-Cookie': ctx.cookie } : {});
}

const server = http.createServer(async (req, res) => {
  const ip = clientIp(req);
  res.extraHeaders = isSecure(req) ? { 'Strict-Transport-Security': 'max-age=31536000' } : {};
  try {
    if (!hostAllowed(req.headers.host, parseAllowedHosts(store.serverSettings().allowedHosts))) {
      throw new HttpError(421, 'err.hostDenied');
    }
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') return await handleApi(req, res, url, ip);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'err.method');

    let rel;
    try {
      rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    } catch {
      throw new HttpError(400, 'err.badPath');
    }
    return await serveFile(res, publicDir, rel, {
      'Cache-Control': rel === 'index.html' ? 'no-cache, no-store, must-revalidate' : 'no-cache',
    }, req);
  } catch (err) {
    // Nach einem zu großen Body wird die Verbindung geschlossen, damit der Rest nicht weiter gelesen werden muss.
    const lang = req.lang ?? pickLanguage('auto', req.headers['accept-language']);
    if (err instanceof HttpError) return sendJson(res, err.status, { error: tr(lang, err.message, err.params) }, err.status === 413 ? { ...err.headers, Connection: 'close' } : err.headers);
    console.error(err);
    sendJson(res, 500, { error: tr(lang, 'err.internal') });
  }
});

// Schutz vor langsamen oder hängenden Verbindungen.
server.headersTimeout = 15_000;
server.requestTimeout = 60_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;
server.maxRequestsPerSocket = 1000;

server.listen(port, () => console.log(`Pier is running on http://localhost:${port} (data: ${dataDir})`));

// Notausgang gegen Aussperrung: SIGUSR2 hebt alle Sperren und Zähler sofort auf (ohne Neustart; ein Neustart tut dasselbe,
// weil alles nur im Arbeitsspeicher liegt). Beispiel: systemctl kill -s USR2 dashboard
process.on('SIGUSR2', () => {
  for (const t of [apiLimiter, authLimiter, ipFail, nameFail, pairFail, passwordFail]) t.clear();
  audit('locks-cleared');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    store.close();
    process.exit(0);
  });
}
