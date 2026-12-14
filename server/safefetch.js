// Abruf fremder Adressen (Feeds, Podcasts) nur ins öffentliche Internet.
// Benutzer können beliebige Feed-Adressen eintragen; ohne diese Sperre könnte der Server damit Geräte im Heimnetz
// (Proxmox, Home Assistant, Router) oder sich selbst abfragen (SSRF).
// - Geprüft wird jede Adresse, zu der wirklich verbunden wird (eigene DNS-Auflösung beim Verbindungsaufbau),
//   deshalb hilft auch ein DNS-Wechsel zwischen Prüfung und Verbindung (DNS-Rebinding) nicht.
// - Weiterleitungen werden selbst verfolgt (höchstens 5), jedes Ziel wird erneut geprüft.
// - Nur http und https. Komprimierte Antworten werden entpackt; die Größe begrenzt danach `readLimited`.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

const MAX_REDIRECTS = 5;

// Alles, was nicht ins öffentliche Internet gehört.
const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(addr, bits, 'ipv4');
for (const [addr, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked.addSubnet(addr, bits, 'ipv6');

// IPv6-Adressen, in denen eine IPv4-Adresse steckt (::ffff:a.b.c.d, 64:ff9b::a.b.c.d), werden zusätzlich als IPv4 geprüft.
// (Keine Regel für ::ffff:0:0/96 in der BlockList: Node wendet sie auch auf jede IPv4-Adresse an.)
function embeddedV4(addr) {
  const m = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(addr);
  if (!m) return null;
  if (m[1]) return m[1];
  const hi = parseInt(m[2], 16);
  const lo = parseInt(m[3], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

export function isPublicAddress(addr) {
  const type = net.isIP(addr);
  if (type === 4) return !blocked.check(addr, 'ipv4');
  if (type === 6) {
    const v4 = embeddedV4(addr);
    if (v4 && blocked.check(v4, 'ipv4')) return false;
    return !blocked.check(addr, 'ipv6');
  }
  return false;
}

export class BlockedAddressError extends Error {
  constructor() {
    super('Adressen im Heimnetz oder auf diesem Server sind für Feeds nicht erlaubt');
  }
}

// DNS-Auflösung für den Verbindungsaufbau: nur erlaubte (öffentliche) Adressen, sonst Fehler.
export const publicLookup = (allowed = isPublicAddress) => (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || !addresses.every((a) => allowed(a.address))) return callback(new BlockedAddressError());
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

function checkUrl(raw, allowed) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('err.fetch.invalidUrl');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('err.fetch.protocol');
  // IP-Adressen direkt in der Adresse laufen nicht über die DNS-Auflösung, deshalb hier prüfen.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !allowed(host)) throw new BlockedAddressError();
  if (allowed === isPublicAddress && (host === 'localhost' || host.endsWith('.localhost'))) throw new BlockedAddressError();
  return url;
}

function request(url, { headers, signal, allowed }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Dashboard-Feedreader', 'Accept-Encoding': 'gzip, deflate, br', ...headers }, lookup: publicLookup(allowed), signal, agent: false }, resolve);
    req.on('error', reject);
  });
}

function decoded(res) {
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  const unzip = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[enc];
  if (!unzip) return res;
  const out = unzip();
  res.on('error', (e) => out.destroy(e));
  return res.pipe(out);
}

// Wie fetch(url, { headers, signal }) für GET, liefert eine Response; folgt Weiterleitungen nur zu öffentlichen Zielen.
// `allowed` (Prüfung je IP-Adresse) ist nur für Tests austauschbar.
export async function safeFetch(raw, { headers = {}, signal, allowed = isPublicAddress } = {}) {
  let url = checkUrl(raw, allowed);
  for (let hop = 0; ; hop++) {
    const res = await request(url, { headers, signal, allowed });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      if (hop >= MAX_REDIRECTS) throw new Error('err.fetch.redirects');
      url = checkUrl(new URL(res.headers.location, url).href, allowed);
      continue;
    }
    const outHeaders = new Headers();
    // Die Länge gilt für die komprimierten Daten; nach dem Entpacken nicht mehr aussagekräftig.
    const compressed = Boolean(res.headers['content-encoding']);
    for (const [k, v] of Object.entries(res.headers)) {
      if (compressed && k === 'content-length') continue;
      try {
        if (v !== undefined) outHeaders.set(k, Array.isArray(v) ? v.join(', ') : String(v));
      } catch {
        // Kopfzeile mit ungültigen Zeichen: wird nicht gebraucht
      }
    }
    const ok = status >= 200 && status <= 599;
    const hasBody = ok && ![204, 205, 304].includes(status);
    if (!hasBody) res.resume();
    return new Response(hasBody ? Readable.toWeb(decoded(res)) : null, {
      status: ok ? status : 502,
      headers: outHeaders,
    });
  }
}
