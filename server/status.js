// Erreichbarkeit interner Adressen: ein TCP-Verbindungsaufbau zum Host und Port der Adresse (kein HTTP, daher auch bei
// selbstsignierten Zertifikaten sinnvoll). Geprüft werden nur Adressen, die ins eigene Netz auflösen; alles andere
// (öffentliche Seiten, localhost) bekommt keinen Status. Der Server verbindet sich zur geprüften IP-Adresse selbst,
// ein Namenswechsel zwischen Prüfung und Verbindung (DNS-Rebinding) ist damit ausgeschlossen.
import dns from 'node:dns/promises';
import net from 'node:net';

const stripV6 = (a = '') => a.replace(/^::ffff:/, '');

// Privates Netz: 10/8, 172.16/12, 192.168/16, 100.64/10 (Tailscale u. ä.) und fc00::/7. Loopback und Link-Local zählen nicht.
export const isInternalAddress = (addr) => {
  const a = stripV6(addr);
  return /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a);
};

const defaultResolve = async (host) => (await dns.lookup(host, { all: true })).map((r) => r.address);

const defaultConnect = (ip, port, timeoutMs) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: ip, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

export function createStatusService({
  resolve = defaultResolve, connect = defaultConnect, now = Date.now,
  timeoutMs = 1500, ttlMs = 30_000, internalTtlMs = 5 * 60_000, concurrency = 10,
} = {}) {
  const hostCache = new Map(); // Host -> { at, ip | null }   (null = nicht intern)
  const resultCache = new Map(); // ip:port -> { at, up }

  const internalIp = async (host) => {
    const hit = hostCache.get(host);
    if (hit && now() - hit.at < internalTtlMs) return hit.ip;
    let ip = null;
    try {
      const addrs = net.isIP(host) ? [host] : await resolve(host);
      if (addrs.length && addrs.every(isInternalAddress)) ip = stripV6(addrs[0]);
    } catch {
      // nicht auflösbar: kein Status
    }
    if (hostCache.size > 2000) hostCache.clear();
    hostCache.set(host, { at: now(), ip });
    return ip;
  };

  // Ziel einer internen Adresse ({ ip, port }), sonst null (öffentlich, localhost, nicht auflösbar, kein http).
  async function target(rawUrl) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const ip = await internalIp(url.hostname.replace(/^\[|\]$/g, ''));
    return ip && { ip, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80) };
  }

  // Liefert true/false für interne Adressen, null für alles andere.
  async function check(rawUrl) {
    const t = await target(rawUrl);
    if (!t) return null;
    const { ip, port } = t;
    const key = `${ip}:${port}`;
    const hit = resultCache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.up;
    const up = await connect(ip, port, timeoutMs);
    if (resultCache.size > 2000) resultCache.clear();
    resultCache.set(key, { at: now(), up });
    return up;
  }

  // Gemeinsame Abarbeitung mit begrenzter Parallelität: fn(item) liefert ein Ergebnis oder null (dann fehlt der Eintrag).
  const pool = async (items, fn) => {
    const out = {};
    const queue = [...items];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const value = await fn(item);
        if (value !== null) out[item.key] = value;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    return out;
  };

  return {
    check,
    // items: [{ key, url }] -> { key: boolean } (Einträge ohne interne Adresse fehlen), höchstens `concurrency` gleichzeitig
    checkMany: (items) => pool(items, (item) => check(item.url)),
    // Für Zugriffe von außerhalb: keine Verbindung, interne Adressen sind von dort schlicht nicht erreichbar (immer false).
    awayMany: (items) => pool(items, async (item) => ((await target(item.url)) ? false : null)),
  };
}
