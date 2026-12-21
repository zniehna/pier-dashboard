// Ende-zu-Ende-Test: startet den echten Server mit leerer Datenbank.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(path.join(tmpdir(), 'dash-http-'));
let child;

async function call(method, url, { body, cookie, raw, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(method !== 'GET' && { 'X-Dashboard': '1' }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(cookie && { Cookie: cookie }),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { /* kein JSON */ }
  const set = res.headers.get('set-cookie');
  return { status: res.status, json, text, headers: res.headers, cookie: set ? set.split(';')[0] : undefined, setCookie: set };
}

let feedServer;
let ipServer;
let feedHits = 0;
before(async () => {
  // Nachrichten-Feed: ein kleiner Mock statt des echten Senders, damit die Tests ohne Netz laufen
  feedServer = http.createServer((req, res) => {
    feedHits += 1;
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    res.end(readFileSync(new URL('./fixtures/news-feed.xml', import.meta.url)));
  });
  await new Promise((resolve) => feedServer.listen(0, '127.0.0.1', resolve));
  const feedUrl = `http://127.0.0.1:${feedServer.address().port}/feed.xml`;
  // Heim-IP: ein Mock statt eines echten IP-Dienstes
  ipServer = http.createServer((req, res) => res.end('198.51.100.9'));
  await new Promise((resolve) => ipServer.listen(0, '127.0.0.1', resolve));
  const ipUrl = `http://127.0.0.1:${ipServer.address().port}/`;
  child = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(port), DATA_DIR: dir, SETUP_CODE: 'test-code-4711', NEWS_FEED_URL: feedUrl, PUBLIC_IP_URL: ipUrl }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server startet nicht');
});
after(() => {
  child?.kill();
  feedServer?.close();
  ipServer?.close();
  rmSync(dir, { recursive: true, force: true });
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const state = {};

test('ohne Anmeldung ist nichts erreichbar', async () => {
  for (const p of ['/api/state', '/api/news', '/api/export', '/api/export/notfall', '/api/users', '/api/gibtsnicht', '/api/apps/1']) {
    assert.equal((await call('GET', p)).status, 401, p);
  }
  assert.equal((await call('POST', '/api/apps', { body: { name: 'x', url: 'a.lan' } })).status, 401);
  const s = await call('GET', '/api/session');
  assert.deepEqual(s.json, { setupRequired: true, setupCodeRequired: true, user: null });
  assert.equal((await call('GET', '/')).status, 200); // App-Gerüst ist öffentlich
});

test('Ersteinrichtung: erster Benutzer wird Administrator, danach gesperrt', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'chef', password: '123456', code: 'test-code-4711' } })).status, 400);
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'ab', password: 'ein-gutes-Passwort', code: 'test-code-4711' } })).status, 400);
  // Ohne oder mit falschem Einrichtungscode wird niemand angelegt
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'Chef', password: 'ein-gutes-Passwort' } })).status, 403);
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'Chef', password: 'ein-gutes-Passwort', code: 'falsch-falsch' } })).status, 403);
  assert.equal((await call('GET', '/api/session')).json.user, null);
  const ok = await call('POST', '/api/auth/setup', { body: { username: 'Chef', password: 'ein-gutes-Passwort', code: ' TEST-code-4711 ' } });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/);
  assert.match(ok.setCookie, /SameSite=Strict/);
  state.admin = ok.cookie;
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'zweiter', password: 'ein-gutes-Passwort' } })).status, 403);
  const st = await call('GET', '/api/state', { cookie: state.admin });
  assert.equal(st.json.user.role, 'admin');
  assert.equal(st.json.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  assert.ok(st.json.server);
});

test('Anmeldung verrät nichts und sperrt nach Fehlversuchen', async () => {
  const wrong = await call('POST', '/api/auth/login', { body: { username: 'chef', password: 'falsch' } });
  const unknown = await call('POST', '/api/auth/login', { body: { username: 'niemand', password: 'falsch' } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.json, unknown.json);
  let last;
  for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { body: { username: 'chef', password: 'falsch' } });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  // Während der Sperre wird auch das richtige Passwort abgelehnt
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'chef', password: 'ein-gutes-Passwort' } })).status, 429);
});

test('Benutzer anlegen, Erstanmeldung mit Passwortzwang, Rollen', async () => {
  const created = await call('POST', '/api/users', { cookie: state.admin, body: { username: 'gast', role: 'user' } });
  assert.equal(created.status, 200);
  const temp = created.json.temporaryPassword;
  assert.match(temp, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  assert.equal((await call('POST', '/api/users', { cookie: state.admin, body: { username: 'GAST', role: 'user' } })).status, 409);
  assert.equal((await call('POST', '/api/users', { cookie: state.admin, body: { username: 'x y', role: 'user' } })).status, 400);
  assert.equal((await call('POST', '/api/users', { cookie: state.admin, body: { username: 'abc', role: 'root' } })).status, 400);

  const login = await call('POST', '/api/auth/login', { body: { username: 'gast', password: temp } });
  assert.equal(login.status, 200);
  assert.equal(login.json.user.mustChange, true);
  state.user = login.cookie;
  // Bis zur Passwortänderung ist sonst nichts erlaubt
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).status, 403);
  assert.equal((await call('GET', '/api/session', { cookie: state.user })).json.user.mustChange, true);

  assert.equal((await call('POST', '/api/auth/password', { cookie: state.user, body: { current: 'falsch', next: 'neues-langes-Passwort' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/password', { cookie: state.user, body: { current: temp, next: '123456' } })).status, 400);
  const changed = await call('POST', '/api/auth/password', { cookie: state.user, body: { current: temp, next: 'neues-langes-Passwort' } });
  assert.equal(changed.status, 200);
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).status, 401); // alte Sitzung beendet
  state.user = changed.cookie;
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).status, 200);

  // Normale Benutzer verwalten keine Benutzer und ändern keine Servereinstellungen
  assert.equal((await call('GET', '/api/users', { cookie: state.user })).status, 403);
  assert.equal((await call('POST', '/api/users', { cookie: state.user, body: { username: 'dritter', role: 'admin' } })).status, 403);
  assert.equal((await call('PUT', '/api/server', { cookie: state.user, body: { allowedHosts: 'x.example.com' } })).status, 403);
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).json.server, undefined);
});

test('Daten sind je Benutzer getrennt', async () => {
  const added = await call('POST', '/api/apps', { cookie: state.admin, body: { name: 'Geheim', url: 'a.lan' } });
  assert.equal(added.json.apps.length, 1);
  const other = await call('GET', '/api/state', { cookie: state.user });
  assert.deepEqual(other.json.apps, []);
  const id = added.json.apps[0].id;
  assert.equal((await call('PUT', `/api/apps/${id}`, { cookie: state.user, body: { name: 'gekapert' } })).status, 404);
  const exported = await call('GET', '/api/export', { cookie: state.user });
  assert.ok(!exported.text.includes('Geheim'));
  const mine = await call('GET', '/api/export', { cookie: state.admin });
  assert.ok(mine.text.includes('Geheim'));
  assert.match(mine.headers.get('content-disposition'), /^attachment; filename="\d{2}-\d{2}-\d{2}-pier\.html"$/);
  assert.match(mine.headers.get('content-type'), /^text\/html/);
  const emergency = await call('GET', '/api/export/notfall', { cookie: state.admin });
  assert.ok(emergency.text.includes('Geheim'));
  assert.match(emergency.headers.get('content-disposition'), /^attachment; filename="\d{2}-\d{2}-\d{2}-pier-notfall\.html"$/);
  assert.ok(!(await call('GET', '/api/export/notfall', { cookie: state.user })).text.includes('Geheim'));
  assert.equal((await call('GET', '/api/export/notfall')).status, 401);

  const appended = await call('POST', '/api/import/bookmarks', { cookie: state.admin, body: { categories: [{ name: 'Neu', bookmarks: [{ name: 'B', url: 'b.lan' }] }] } });
  assert.equal(appended.status, 200);
  assert.equal(appended.json.apps.length, 1);
  assert.equal(appended.json.categories.at(-1).name, 'Neu');
  // fremde Kategorie-IDs lassen sich nicht benutzen
  const foreign = await call('POST', '/api/import/bookmarks', { cookie: state.user, body: { categories: [{ id: appended.json.categories.at(-1).id, bookmarks: [{ name: 'X', url: 'x.lan' }] }] } });
  assert.equal(foreign.status, 400);
});

test('Seiten über die API: anlegen, ?page, verschieben, Übersicht, fremde Seiten', async () => {
  const first = (await call('GET', '/api/state', { cookie: state.admin })).json;
  assert.equal(first.pages.length, 1);
  const added = await call('POST', '/api/pages?page=' + first.page, { cookie: state.admin, body: { name: 'Selten' } });
  assert.equal(added.status, 200);
  assert.equal(added.json.pages.length, 2);
  assert.equal(added.json.page, first.page); // die offene Seite bleibt
  const selten = added.json.pages[1].id;

  const cat = await call('POST', `/api/categories?page=${selten}`, { cookie: state.admin, body: { name: 'Nur hier', page_id: selten } });
  assert.deepEqual(cat.json.categories.map((c) => c.name), ['Nur hier']);
  assert.ok(!(await call('GET', '/api/state', { cookie: state.admin })).json.categories.some((c) => c.name === 'Nur hier'));
  assert.deepEqual((await call('GET', `/api/state?page=${selten}`, { cookie: state.admin })).json.categories.map((c) => c.name), ['Nur hier']);
  assert.equal((await call('GET', '/api/state?page=999999', { cookie: state.admin })).json.page, first.page);

  const overview = (await call('GET', '/api/overview', { cookie: state.admin })).json;
  assert.ok(overview.categories.some((c) => c.name === 'Nur hier' && c.page_id === selten));

  // der andere Benutzer sieht und benutzt diese Seite nicht
  assert.equal((await call('GET', `/api/state?page=${selten}`, { cookie: state.user })).json.page === selten, false);
  assert.equal((await call('POST', '/api/categories', { cookie: state.user, body: { name: 'Fremd', page_id: selten } })).status, 400);

  // Export enthält beide Seiten als Ordner
  const html = (await call('GET', '/api/export', { cookie: state.admin })).text;
  assert.match(html, /DATA-DASHBOARD="page">Selten</);

  assert.equal((await call('DELETE', `/api/pages/${selten}?page=${selten}`, { cookie: state.admin })).json.page, first.page);
  assert.equal((await call('DELETE', `/api/pages/${first.page}`, { cookie: state.admin })).status, 400); // letzte Seite
});

test('Nachrichten: neueste Sendung, nur für Angemeldete, Feed wird gemerkt, Medien-Freigabe in der CSP', async () => {
  const res = await call('GET', '/api/news', { cookie: state.admin });
  assert.equal(res.status, 200);
  assert.equal(res.json.url, 'https://podcast-mp3.dradio.de/podcast/2026/11/05/nachrichten_1959.mp3?refId=nachrichten-108&x=1');
  assert.equal(res.json.duration, 600);
  assert.match(res.headers.get('content-security-policy'), /media-src 'self' https:\/\/\*\.dradio\.de https:\/\/\*\.deutschlandfunk\.de/);
  const hits = feedHits;
  await call('GET', '/api/news', { cookie: state.user });
  assert.equal(feedHits, hits); // zweite Anfrage kommt aus dem Speicher

  // Knopf ist per Einstellung abschaltbar
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).json.settings.newsButton, 'auto');
  const off = await call('PUT', '/api/settings', { cookie: state.user, body: { newsButton: false } });
  assert.equal(off.json.settings.newsButton, false);
  const back = await call('PUT', '/api/settings', { cookie: state.user, body: { newsButton: 'auto' } });
  assert.equal(back.json.settings.newsButton, 'auto');
  const on = await call('PUT', '/api/settings', { cookie: state.user, body: { newsButton: true } });
  assert.equal(on.json.settings.newsButton, true);
});

test('Erreichbarkeit: nur bei direktem Zugriff, nie für Loopback oder öffentliche Ziele', async () => {
  const direct = await call('GET', '/api/state', { cookie: state.admin });
  assert.equal(direct.json.local, true);
  const viaTunnel = await call('GET', '/api/state', { cookie: state.admin, headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  assert.equal(viaTunnel.json.local, false);
  // Über den Tunnel, aber von der Heim-IP (der Mock-IP-Dienst nennt 198.51.100.9): gilt als lokal
  let home;
  for (let i = 0; i < 40 && !home?.json.local; i++) {
    home = await call('GET', '/api/state', { cookie: state.admin, headers: { 'CF-Connecting-IP': '198.51.100.9' } });
    if (!home.json.local) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(home.json.local, true);

  const app = (await call('POST', '/api/apps', { cookie: state.admin, body: { name: 'Lokal', url: 'http://127.0.0.1:1/' } })).json.apps.find((a) => a.name === 'Lokal');
  const res = await call('POST', '/api/status', { cookie: state.admin, body: { apps: [app.id, 'x', 999999], bookmarks: [] } });
  assert.deepEqual(res.json, { local: true, apps: {}, bookmarks: {} }); // Loopback bekommt keinen Status
  const tunnel = await call('POST', '/api/status', { cookie: state.admin, body: { apps: [app.id], bookmarks: [] }, headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  assert.deepEqual(tunnel.json, { local: false, apps: {}, bookmarks: {} });
  const lan = (await call('POST', '/api/apps', { cookie: state.admin, body: { name: 'Intern', url: 'http://192.168.77.7:9/', url_ext: 'https://intern.example.com' } })).json.apps.find((x) => x.name === 'Intern');
  const lan2 = (await call('POST', '/api/apps', { cookie: state.admin, body: { name: 'Nur intern', url: 'http://192.168.77.8:9/' } })).json.apps.find((x) => x.name === 'Nur intern');
  // Von außen: ohne externe Adresse nicht erreichbar (rot), mit externer Adresse kein Punkt
  const away = await call('POST', '/api/status', { cookie: state.admin, body: { apps: [lan.id, lan2.id], bookmarks: [] }, headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  assert.deepEqual(away.json, { local: false, apps: { [lan2.id]: false }, bookmarks: {} });
  for (const x of [lan, lan2]) await call('DELETE', `/api/apps/${x.id}`, { cookie: state.admin });
  await call('DELETE', `/api/apps/${app.id}`, { cookie: state.admin });
});

test('Notiz: laden, speichern, im Zustand nur als Hinweis, zu lange abgelehnt', async () => {
  assert.equal((await call('GET', '/api/note')).status, 401);
  assert.equal((await call('GET', '/api/state', { cookie: state.admin })).json.hasNote, false);
  const put = await call('PUT', '/api/note', { cookie: state.admin, body: { text: 'Einkaufen' } });
  assert.deepEqual(put.json, { hasNote: true });
  assert.equal((await call('GET', '/api/note', { cookie: state.admin })).json.text, 'Einkaufen');
  const st = (await call('GET', '/api/state', { cookie: state.admin })).json;
  assert.equal(st.hasNote, true);
  assert.equal(st.note, undefined); // der Text kommt nicht mit dem Zustand
  assert.equal((await call('PUT', '/api/note', { cookie: state.admin, body: { text: 'x'.repeat(20001) } })).status, 400);
  assert.equal((await call('PUT', '/api/note', { cookie: state.admin, body: {} })).status, 400);
  assert.deepEqual((await call('PUT', '/api/note', { cookie: state.admin, body: { text: '' } })).json, { hasNote: false });
});

test('Statische Dateien: ETag, 304 bei unverändertem Stand; index.html nennt für app.js und style.css dieselbe Version', async () => {
  const first = await call('GET', '/app.js');
  const etag = first.headers.get('etag');
  assert.match(etag, /^"[\w-]+"$/);
  const again = await call('GET', '/app.js', { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  assert.equal(again.text, '');
  assert.equal((await call('GET', '/app.js', { headers: { 'If-None-Match': '"alt"' } })).status, 200);
  // Wird nur eine der beiden Versionen hochgezählt, bleibt die andere Datei in Browsern und im Tunnel stehen
  const html = (await call('GET', '/')).text;
  const versions = [...html.matchAll(/(?:app\.js|style\.css)\?v=([\w.]+)/g)].map((m) => m[1]);
  assert.equal(versions.length, 2);
  assert.equal(versions[0], versions[1]);
});

test('Bild-Upload ist entfernt', async () => {
  assert.notEqual((await call('POST', '/api/upload?name=x.png', { cookie: state.admin, raw: PNG })).status, 200);
  assert.equal((await call('GET', '/uploads/abc.png', { cookie: state.admin })).status, 404);
  assert.equal((await call('GET', '/api/state', { cookie: state.admin })).json.server.maxUploadMb, undefined);
});

test('Schreibende Anfragen: nur mit Header und eigenem Origin', async () => {
  const body = { name: 'x', url: 'a.lan' };
  const noHeader = await fetch(`${base}/api/apps`, { method: 'POST', headers: { Cookie: state.admin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(noHeader.status, 403);
  const foreign = await call('POST', '/api/apps', { cookie: state.admin, body, headers: { Origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  const own = await call('POST', '/api/apps', { cookie: state.admin, body, headers: { Origin: base } });
  assert.equal(own.status, 200);
  // Zu große Anfrage: Der Server antwortet 413 und schließt die Verbindung. Je nach Zeitablauf sieht der Client
  // die Antwort oder nur den Verbindungsabbruch (EPIPE/ECONNRESET); beides heißt „abgelehnt“.
  const big = await call('POST', '/api/apps', { cookie: state.admin, raw: 'x'.repeat(3 * 1024 * 1024), headers: { 'Content-Type': 'application/json' } })
    .then((r) => r.status, (err) => (['EPIPE', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(err.cause?.code) ? 413 : Promise.reject(err)));
  assert.equal(big, 413);
  assert.equal((await call('GET', '/api/state', { cookie: state.admin })).status, 200); // Server läuft weiter
});

test('Vollständige Wiederherstellung über 2 MiB mit allen 5000 Lesezeichen', async () => {
  const bookmarks = Array.from({ length: 5000 }, (_, i) => ({
    name: 'Link ' + i, url: 'https://example.com/' + i + '/' + 'a'.repeat(400),
  }));
  const body = { pages: ['Archiv'], categories: [{ name: 'Links', bookmarks }] };
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > 2 * 1024 * 1024);
  const restored = await call('POST', '/api/import', { cookie: state.admin, body });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.json.categories[0].bookmarks.map(({ name, url }) => ({ name, url })), bookmarks);
});

test('Zurücksetzen, Abmelden und Löschen', async () => {
  const users = (await call('GET', '/api/users', { cookie: state.admin })).json.users;
  const gast = users.find((u) => u.username === 'gast');
  const self = users.find((u) => u.username === 'Chef');
  const reset = await call('POST', `/api/users/${gast.id}/reset`, { cookie: state.admin });
  assert.equal(reset.status, 200);
  assert.equal((await call('GET', '/api/state', { cookie: state.user })).status, 401); // Sitzungen des Benutzers beendet
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'gast', password: 'neues-langes-Passwort' } })).status, 401);
  const again = await call('POST', '/api/auth/login', { body: { username: 'gast', password: reset.json.temporaryPassword } });
  assert.equal(again.json.user.mustChange, true);

  assert.equal((await call('POST', `/api/users/${self.id}/reset`, { cookie: state.admin })).status, 400);
  assert.equal((await call('DELETE', `/api/users/${self.id}`, { cookie: state.admin })).status, 400);
  assert.equal((await call('DELETE', `/api/users/${gast.id}`, { cookie: state.admin })).status, 200);
  assert.equal((await call('GET', '/api/session', { cookie: again.cookie })).json.user, null);

  assert.equal((await call('POST', '/api/auth/logout', { cookie: state.admin })).status, 200);
  assert.equal((await call('GET', '/api/state', { cookie: state.admin })).status, 401);
});

test('Erfolgreiche Anmeldung setzt den Fehlerzähler des Benutzernamens zurück', async () => {
  // Der Administrator wurde im Test davor abgemeldet; Anmeldung von eigener IP, damit die Sperre aus dem Sperrtest nicht greift.
  const admin = await call('POST', '/api/auth/login', { headers: { 'CF-Connecting-IP': '10.2.0.1' }, body: { username: 'chef', password: 'ein-gutes-Passwort' } });
  assert.equal(admin.status, 200);
  const created = await call('POST', '/api/users', { cookie: admin.cookie, body: { username: 'zaehler', role: 'user' } });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const pw = created.json.temporaryPassword;
  // 8 Runden mit je 4 Fehlversuchen und einer richtigen Anmeldung von jeweils anderer IP (= 32 Fehlversuche > Schwelle 30).
  // Ohne Zurücksetzen würde der Name gesperrt, die richtige Anmeldung bliebe dann bei 429 hängen.
  for (let i = 1; i <= 8; i++) {
    const headers = { 'CF-Connecting-IP': `10.1.0.${i}` };
    for (let j = 0; j < 4; j++) {
      assert.equal((await call('POST', '/api/auth/login', { headers, body: { username: 'zaehler', password: 'falsch' } })).status, 401);
    }
    assert.equal((await call('POST', '/api/auth/login', { headers, body: { username: 'zaehler', password: pw } })).status, 200, `Runde ${i}`);
  }
});

test('SIGUSR2 hebt Anmeldesperren sofort auf', async () => {
  const headers = { 'CF-Connecting-IP': '10.3.0.1' };
  const login = (password) => call('POST', '/api/auth/login', { headers, body: { username: 'chef', password } });
  let last;
  for (let i = 0; i < 6; i++) last = await login('falsch');
  assert.equal(last.status, 429);
  assert.equal((await login('ein-gutes-Passwort')).status, 429);
  child.kill('SIGUSR2');
  let status;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    status = (await login('ein-gutes-Passwort')).status;
    if (status !== 429) break;
  }
  assert.equal(status, 200);
});

test('Erlaubte Hostnamen: der aktuelle Host darf nicht ausgesperrt werden', async () => {
  const admin = await call('POST', '/api/auth/login', { headers: { 'CF-Connecting-IP': '10.4.0.1' }, body: { username: 'chef', password: 'ein-gutes-Passwort' } });
  assert.equal(admin.status, 200);
  // fetch ignoriert einen gesetzten Host-Header, daher hier node:http.
  const raw = (method, url, host, body) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port, path: url, method, headers: { Host: host ?? `127.0.0.1:${port}`, Cookie: admin.cookie, 'X-Dashboard': '1', ...(data && { 'Content-Type': 'application/json' }) } },
        (res) => {
          let text = '';
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  const put = (allowedHosts, host) => raw('PUT', '/api/server', host, { allowedHosts });
  // Zugriff über IP/localhost ist immer erlaubt, daher darf die Liste beliebig geändert werden
  assert.equal((await put('dash.example.com')).status, 200);
  // Über die Domain: eine Liste ohne diese Domain wird abgelehnt (Tippfehler), mit ihr (auch per Wildcard) angenommen
  const bad = await put('dash.exmaple.com', 'dash.example.com');
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /dash\.example\.com/);
  assert.equal((await put('', 'dash.example.com')).status, 400);
  assert.equal((await put('dash.example.com, andere.example.org', 'dash.example.com')).status, 200);
  assert.equal((await put('*.example.com', 'dash.example.com')).status, 200);
  // Nach der Ablehnung gilt weiter die alte Liste
  assert.equal((await raw('GET', '/api/state', 'dash.example.com')).status, 200);
  assert.equal((await raw('GET', '/api/state', 'fremd.example.net')).status, 421);
  assert.equal((await put('')).status, 200);
});

test('HEAD verhält sich wie GET (Monitoring), ohne Body und ohne Schreibrechte', async () => {
  const head = (url, cookie) => fetch(base + url, { method: 'HEAD', headers: cookie ? { Cookie: cookie } : {} });
  const health = await head('/healthz');
  assert.equal(health.status, 200);
  assert.equal(await health.text(), '');
  assert.equal((await head('/api/session')).status, 200);
  assert.equal((await head('/api/state')).status, 401); // geschützt wie bei GET
  assert.equal((await head('/api/gibtsnicht')).status, 401);
  const admin = await call('POST', '/api/auth/login', { headers: { 'CF-Connecting-IP': '10.5.0.1' }, body: { username: 'chef', password: 'ein-gutes-Passwort' } });
  assert.equal((await head('/api/state', admin.cookie)).status, 200);
  assert.equal((await head('/api/gibtsnicht', admin.cookie)).status, 404);
  // Schreibende Routen sind per HEAD nicht erreichbar
  assert.equal((await head('/api/auth/logout', admin.cookie)).status, 404);
  assert.equal((await call('GET', '/api/state', { cookie: admin.cookie })).status, 200);
});

test('Zu große Anfragen: 413 und die Verbindung wird geschlossen', async () => {
  const head = (extra) => `POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Dashboard: 1\r\nContent-Type: application/json\r\n${extra}\r\n`;
  const probe = (parts) =>
    new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1');
      let out = '';
      const timer = setTimeout(() => { s.destroy(); reject(new Error('Verbindung blieb offen')); }, 3000);
      s.on('data', (d) => (out += d));
      s.on('error', () => {});
      s.on('close', () => { clearTimeout(timer); resolve(out); });
      (async () => { for (const part of parts) { s.write(part); await new Promise((r) => setTimeout(r, 30)); } })();
    });
  const big = 'x'.repeat(200_000);
  // Zu große Content-Length, ohne dass der Body ankommt
  const declared = await probe([head('Content-Length: 5000000\r\n')]);
  assert.match(declared, /^HTTP\/1\.1 413 /);
  assert.match(declared, /connection: close/i);
  // Chunked-Body über dem Limit
  const chunked = await probe([head('Transfer-Encoding: chunked\r\n'), `${big.length.toString(16)}\r\n${big}\r\n`]);
  assert.match(chunked, /^HTTP\/1\.1 413 /);
  // Der Server bleibt danach normal erreichbar
  assert.equal((await call('GET', '/healthz')).status, 200);
});
