// Erreichbarkeits-Punkte für interne Adressen (nur wenn die Einstellung an ist). Im eigenen Netz prüft der Server die sichtbaren
// Einträge (grün/rot); von außen sind interne Adressen ohne externe Adresse nicht erreichbar und bekommen ohne Prüfung einen roten Punkt.
// Adressen auf diesem Gerät (127.0.0.1, localhost): nur der Browser selbst kann sagen, ob dort etwas auf dem Port lauscht;
// er prüft sie selbst (Laptop mit Syncthing: grün, Handy ohne: rot). Öffentliche Adressen bekommen nie einen Punkt.
import { api } from './lib.js';
import { t } from './i18n.js';

const INTERVAL = 60_000;
const known = new Map(); // 'a:ID' (Anwendung) / 'b:ID' (Lesezeichen) -> 'up' | 'down' | 'away' (von außen nicht erreichbar)
const device = new Map(); // dasselbe für Adressen auf diesem Gerät, vom Browser geprüft ('up' | 'devdown')
const TITLE_KEYS = { up: 'status.up', down: 'status.down', away: 'status.away', devdown: 'status.devdown', devunknown: 'status.devunknown' };
let timer = null;

const targets = () => [
  ...[...document.querySelectorAll('.tile[data-id]')].map((node) => ({ key: `a:${node.dataset.id}`, node })),
  ...[...document.querySelectorAll('.links > li[data-id]')].map((li) => ({ key: `b:${li.dataset.id}`, node: li.querySelector('.link') })),
];

const isLoopback = (href) => {
  try {
    const host = new URL(href).hostname;
    return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
  } catch {
    return false;
  }
};

// Ein Verbindungsaufbau zum Port (no-cors: die Antwort selbst ist egal, es zählt, dass jemand antwortet). Abgelehnt = nichts lauscht.
// Chrome/Brave fragen dafür einmal nach „Zugriff auf Geräte im lokalen Netzwerk“; ohne Erlaubnis schlägt der Aufruf genauso fehl wie bei
// einem nicht laufenden Dienst. Ist die Erlaubnis nicht erteilt, zeigt der Punkt deshalb grau „unklar“ statt rot.
async function permitted() {
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name })).state === 'granted';
    } catch {
      // Name unbekannt (anderer Browser/andere Version)
    }
  }
  return true; // Firefox/Safari: keine Abfrage möglich, kein Dialog
}

async function probe(href) {
  try {
    await fetch(new URL(href).origin + '/', { mode: 'no-cors', targetAddressSpace: 'loopback', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(1500) });
    return 'up';
  } catch {
    return (await permitted()) ? 'devdown' : 'devunknown';
  }
}

// Android/iOS (auch iPadOS, das sich als Mac meldet): dort läuft Syncthing & Co. als eigene App, der Browser prüft nichts
// und fragt damit auch nie nach der Berechtigung. Synchrone Prüfung, kein Netz, kein Warten.
const isMobileDevice = () =>
  navigator.userAgentData?.mobile === true ||
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function probeDevice() {
  if (isMobileDevice()) return;
  const mine = targets().filter(({ node }) => node && isLoopback(node.href));
  const byOrigin = new Map();
  await Promise.all(mine.map(async ({ key, node }) => {
    const origin = new URL(node.href).origin;
    if (!byOrigin.has(origin)) byOrigin.set(origin, probe(node.href));
    device.set(key, await byOrigin.get(origin));
  }));
  if (mine.length) paint();
}

function paint() {
  for (const { key, node } of targets()) {
    node?.querySelector(':scope > .status')?.remove();
    const value = device.get(key) ?? known.get(key);
    if (!value || !node) continue;
    const dot = document.createElement('span');
    dot.className = `status ${value === 'up' ? 'up' : value === 'devunknown' ? 'unknown' : 'down'}`;
    dot.title = t(TITLE_KEYS[value]);
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', dot.title);
    node.querySelector('.name')?.after(dot);
  }
  document.dispatchEvent(new Event('dashboard:status')); // die Punkte brauchen Platz: Spaltenbreite neu messen
}

export async function updateStatus() {
  timer ??= setInterval(() => !document.hidden && updateStatus(), INTERVAL);
  paint(); // zuerst der letzte Stand, damit nach dem Neuzeichnen nichts flackert
  const all = targets();
  const ids = (prefix) => all.filter((t) => t.key.startsWith(prefix)).map((t) => Number(t.key.slice(2)));
  try {
    const res = await api('POST', '/api/status', { apps: ids('a:'), bookmarks: ids('b:') });
    known.clear(); // das Netz kann gewechselt haben: nur die frische Antwort zählt
    for (const [kind, prefix] of [['apps', 'a:'], ['bookmarks', 'b:']]) {
      for (const [id, up] of Object.entries(res[kind])) known.set(prefix + id, !res.local ? 'away' : up ? 'up' : 'down');
    }
    paint();
  } catch {
    // Prüfung ist nur eine Zugabe: Fehler bleiben still
  }
  await probeDevice();
}

export function clearStatus() {
  clearInterval(timer);
  timer = null;
  known.clear();
  device.clear();
  document.querySelectorAll('.status').forEach((n) => n.remove());
  document.dispatchEvent(new Event('dashboard:status'));
}
