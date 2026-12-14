// Heim-IP: die öffentliche IPv4-Adresse des Anschlusses, an dem dieser Server hängt. Sie ändert sich beim Neuverbinden des
// Modems, deshalb fragt der Server sie regelmäßig selbst bei einem IP-Dienst ab (es geht nur die Adresse des Servers nach außen).
// Kommt ein Zugriff über den Tunnel von genau dieser Adresse, sitzt der Benutzer im Heimnetz.
// PUBLIC_IP_URL=off schaltet die Abfrage aus (dann gilt nur der direkte Zugriff als lokal); PUBLIC_IP_URL setzt einen anderen Dienst.
import net from 'node:net';

export const DEFAULT_IP_URL = 'https://api.ipify.org';

export function createHomeIp({
  url = DEFAULT_IP_URL, fetchImpl = fetch, intervalMs = 5 * 60_000, staleMs = 60 * 60_000, now = Date.now,
} = {}) {
  const enabled = Boolean(url) && url !== 'off';
  let ip = null;
  let at = 0;
  let timer = null;

  async function refresh() {
    if (!enabled) return;
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      const text = res.ok ? (await res.text()).trim() : '';
      if (net.isIPv4(text)) {
        ip = text;
        at = now();
      }
    } catch {
      // Dienst nicht erreichbar: der letzte Stand bleibt bis zu einer Stunde gültig
    }
  }

  return {
    refresh,
    start() {
      if (!enabled || timer) return;
      refresh();
      timer = setInterval(refresh, intervalMs);
      timer.unref();
    },
    stop: () => clearInterval(timer),
    current: () => (ip && now() - at < staleMs ? ip : null),
    matches(addr) {
      const a = String(addr ?? '').replace(/^::ffff:/, '');
      return Boolean(ip) && now() - at < staleMs && a === ip;
    },
  };
}
