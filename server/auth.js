import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import { HttpError } from './validate.js';

/* ---------- Passwörter ---------- */

// scrypt (OWASP-konform: N=2^15, r=8, p=1), pro Passwort eigenes Salz. Läuft im Thread-Pool,
// blockiert also den Server nicht. Gleichzeitige Hashes sind begrenzt (Speicher: ca. 32 MB je Hash).
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64, maxmem: 96 * 1024 * 1024 };
const MAX_PARALLEL = 3;
const MAX_QUEUE = 20;
let running = 0;
const waiting = [];

async function slot() {
  if (running < MAX_PARALLEL) {
    running++;
    return;
  }
  if (waiting.length >= MAX_QUEUE) throw new HttpError(503, 'err.busy', {}, { 'Retry-After': '5' });
  await new Promise((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

const derive = (password, salt, params) =>
  new Promise((resolve, reject) => {
    scrypt(String(password).normalize('NFKC'), salt, params.keylen, { N: params.N, r: params.r, p: params.p, maxmem: SCRYPT.maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });

export async function hashPassword(password) {
  await slot();
  try {
    const salt = randomBytes(16);
    const key = await derive(password, salt, SCRYPT);
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
  } finally {
    release();
  }
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64');
  await slot();
  try {
    const actual = await derive(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p), keylen: expected.length });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  } finally {
    release();
  }
}

// Wird gegen unbekannte Benutzer geprüft, damit Antwortzeit und Antwort sich nicht von einem falschen Passwort unterscheiden.
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

const COMMON = new Set(
  ('123456 1234567 12345678 123456789 1234567890 12345678910 0123456789 password password1 passwort passwort1 ' +
    'qwertz qwerty qwertyuiop qwertzuiop asdfghjkl 1q2w3e4r 1qaz2wsx abc123 letmein welcome iloveyou admin administrator ' +
    'dashboard changeme geheim').split(' '),
);

export function checkPassword(password, username = '') {
  const pw = String(password ?? '');
  const bad = (m) => new HttpError(400, m);
  if ([...pw].length < 9) throw bad('val.pwShort');
  if (Buffer.byteLength(pw) > 512) throw bad('val.pwLong');
  const lower = pw.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(pw) || /^(0123456789|1234567890|abcdefghij)/.test(lower)) {
    throw bad('val.pwWeak');
  }
  if (username && lower.includes(String(username).toLowerCase())) throw bad('val.pwUser');
  return pw;
}

// Einmal-Passwort für neue und zurückgesetzte Benutzer (ohne verwechselbare Zeichen), z. B. K7MP-X2QD-9WNH-4TBR.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function temporaryPassword() {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

/* ---------- Sitzungen ---------- */

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/* ---------- Herkunft der Anfrage ---------- */

const stripV6 = (a = '') => a.replace(/^::ffff:/, '');
const isPrivate = (addr) => {
  const a = stripV6(addr);
  return (
    a === '::1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)
  );
};

// Optional: TRUSTED_PROXIES="127.0.0.1,::1,192.168.1.2" beschränkt das Vertrauen in Proxy-Header auf genau diese Adressen.
// Ohne die Variable gilt jeder Absender aus dem privaten Netz als vertrauenswürdig.
const trustedList = (process.env.TRUSTED_PROXIES ?? '').split(',').map((s) => stripV6(s.trim())).filter(Boolean);
const trustedProxy = (addr) => (trustedList.length ? trustedList.includes(stripV6(addr)) : isPrivate(addr));

// Hinter dem Cloudflare Tunnel kommt die echte Adresse in CF-Connecting-IP; dem Header wird nur von vertrauenswürdigen Proxys geglaubt.
export function clientIp(req) {
  const remote = stripV6(req.socket.remoteAddress);
  const forwarded = req.headers['cf-connecting-ip'];
  if (trustedProxy(remote) && typeof forwarded === 'string' && net.isIP(forwarded.trim())) return forwarded.trim();
  return remote;
}

// Direkt aufgerufen (LAN, WireGuard): kein Tunnel-Header und ein Absender aus dem privaten Netz. Über den Cloudflare Tunnel
// trägt jede Anfrage CF-Connecting-IP, dann gilt der Zugriff als „von außen“.
export const isLocalRequest = (req) => !req.headers['cf-connecting-ip'] && isPrivate(req.socket.remoteAddress);

export function isSecure(req) {
  if (req.socket.encrypted) return true;
  if (!trustedProxy(req.socket.remoteAddress)) return false;
  return req.headers['x-forwarded-proto'] === 'https' || /"?scheme"?\s*[:=]\s*"?https/i.test(String(req.headers['cf-visitor'] ?? ''));
}

/* ---------- Begrenzungen ---------- */

class BoundedMap extends Map {
  constructor(max) {
    super();
    this.max = max;
  }
  set(key, value) {
    if (!this.has(key) && this.size >= this.max) this.delete(this.keys().next().value);
    return super.set(key, value);
  }
}

// Anfragen pro Zeitfenster und Schlüssel (z. B. IP).
export class RateLimiter {
  constructor({ limit, windowMs, maxKeys = 20000 }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new BoundedMap(maxKeys);
  }
  // Liefert die Wartezeit in Sekunden, wenn das Limit erreicht ist, sonst 0.
  take(key, now = Date.now()) {
    let e = this.hits.get(key);
    if (!e || e.resetAt <= now) {
      e = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, e);
    }
    e.count++;
    return e.count > this.limit ? Math.max(1, Math.ceil((e.resetAt - now) / 1000)) : 0;
  }
  clear() {
    this.hits.clear();
  }
}

// Fehlversuche mit zunehmender Sperrzeit (verdoppelt sich je weiterem Fehlversuch, höchstens `maxLock`).
export class FailureTracker {
  constructor({ threshold, baseLockMs, maxLockMs, resetAfterMs = 15 * 60_000, maxKeys = 20000 }) {
    Object.assign(this, { threshold, baseLockMs, maxLockMs, resetAfterMs });
    this.map = new BoundedMap(maxKeys);
    this.lastPrune = 0;
  }
  // Entfernt Einträge, die nicht mehr gesperrt sind und deren Zähler ohnehin verfallen ist. Höchstens einmal pro Sekunde.
  prune(now) {
    if (now - this.lastPrune < 1000) return;
    this.lastPrune = now;
    for (const [key, e] of this.map) {
      if (e.lockedUntil <= now && now - e.last > this.resetAfterMs) this.map.delete(key);
    }
  }
  locked(key, now = Date.now()) {
    const e = this.map.get(key);
    return e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0;
  }
  fail(key, now = Date.now()) {
    let e = this.map.get(key);
    if (!e || now - e.last > this.resetAfterMs) e = { count: 0, lockedUntil: 0, last: now };
    e.count++;
    e.last = now;
    if (e.count >= this.threshold) {
      e.lockedUntil = now + Math.min(this.maxLockMs, this.baseLockMs * 2 ** (e.count - this.threshold));
    }
    // Ist die Map voll, werden zuerst abgelaufene Einträge entfernt, damit nicht ein aktiver Eintrag verdrängt wird.
    if (!this.map.has(key) && this.map.size >= this.map.max) this.prune(now);
    this.map.set(key, e);
  }
  reset(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}
