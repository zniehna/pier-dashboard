// Werkzeuge für fremde Feeds und Webseiten (RSS, Atom, HTML). Alles hier gilt als feindlich:
// - Download mit fester Obergrenze, abgebrochen wird schon beim Lesen (nicht erst danach).
// - Die Suche nach Tags läuft linear: keine Regex mit Rückverfolgung über den ganzen Text. Fehlt ein schließendes
//   Tag oder ein `>`, wird die Suche beendet statt ab jeder weiteren Fundstelle neu bis zum Textende zu laufen.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const MAX_TAG = 4000; // längere öffnende Tags werden nicht ausgewertet (Text leer)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const finders = new Map();

// Position von `needle` ab `from` ohne Rücksicht auf Groß-/Kleinschreibung, sonst -1 (Regex ohne Quantoren: linear).
function findCI(s, needle, from) {
  let re = finders.get(needle);
  if (!re) {
    re = new RegExp(escapeRe(needle), 'gi');
    if (finders.size > 200) finders.clear();
    finders.set(needle, re);
  }
  re.lastIndex = from;
  const m = re.exec(s);
  return m ? m.index : -1;
}

// CDATA auspacken und Entities auflösen.
export function decodeXml(s) {
  let text = String(s ?? '');
  if (text.includes('<![CDATA[')) {
    let out = '';
    let pos = 0;
    for (;;) {
      const start = text.indexOf('<![CDATA[', pos);
      if (start === -1) break;
      const end = text.indexOf(']]>', start + 9);
      if (end === -1) break; // nicht geschlossen: Rest bleibt wie er ist
      out += text.slice(pos, start) + text.slice(start + 9, end);
      pos = end + 3;
    }
    text = out + text.slice(pos);
  }
  return text
    .replace(/&(#x[0-9a-f]{1,8}|#\d{1,9}|[a-z]{1,10});/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .trim();
}

// HTML-Tags entfernen (ohne Regex über ungeschlossene `<`), Leerraum zusammenfassen.
export function stripHtml(html) {
  const s = decodeXml(html);
  let out = '';
  let pos = 0;
  for (;;) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    const gt = s.indexOf('>', lt + 1);
    if (gt === -1) break; // kein Tag mehr: Rest ist Text
    out += s.slice(pos, lt) + ' ';
    pos = gt + 1;
  }
  return (out + s.slice(pos)).replace(/\s+/g, ' ').trim();
}

// Öffnende Tags `<name …>` der Reihe nach: { start, end (Index nach `>`), text, selfClosing }.
// Nach dem Namen muss Leerraum, `>` oder `/` folgen (`<titles>` ist kein `<title>`).
// Das zuletzt gefundene `>` wird gemerkt, damit viele `<name` vor einem einzigen `>` nicht je bis dorthin suchen.
export function* openTags(s, name, from = 0) {
  const open = `<${name}`;
  let pos = from;
  let gt = -1;
  for (;;) {
    const i = findCI(s, open, pos);
    if (i === -1) return;
    pos = i + open.length;
    if (!/[\s>/]/.test(s[pos] ?? '')) continue;
    if (gt < pos) gt = s.indexOf('>', pos);
    if (gt === -1) return; // kein `>` mehr im Text
    yield { start: i, end: gt + 1, text: gt + 1 - i > MAX_TAG ? '' : s.slice(i, gt + 1), selfClosing: s[gt - 1] === '/' };
  }
}

// Elemente `<name …>Inhalt</name>` der Reihe nach: { start, end, open, inner }.
export function* elements(s, name, from = 0) {
  const close = `</${name}>`;
  let pos = from;
  for (;;) {
    const tags = openTags(s, name, pos);
    const t = tags.next().value;
    if (!t) return;
    if (t.selfClosing) {
      pos = t.end;
      continue;
    }
    const c = findCI(s, close, t.end);
    if (c === -1) return; // nicht geschlossen: auch spätere Tags gleichen Namens finden kein Ende mehr
    yield { start: t.start, end: c + close.length, open: t.text, inner: s.slice(t.end, c) };
    pos = c + close.length;
  }
}

// Inhalt des ersten Elements `name`, dekodiert; sonst ''.
export const tag = (xml, name) => {
  const e = elements(String(xml), name).next().value;
  return e ? decodeXml(e.inner) : '';
};

// Attribut eines öffnenden Tags (Text `<name …>`), dekodiert; sonst ''.
export const tagAttr = (tagText, attrName) => {
  const m = new RegExp(`\\s${escapeRe(attrName)}\\s*=\\s*"([^"]*)"`, 'i').exec(tagText);
  return m && m[1] ? decodeXml(m[1]) : '';
};

// Attribut des ersten Tags `name`, das es trägt; sonst ''.
export const attr = (xml, name, attrName) => {
  for (const t of openTags(String(xml), name)) {
    const v = tagAttr(t.text, attrName);
    if (v) return v;
  }
  return '';
};

export function safeUrl(raw, baseUrl = null) {
  try {
    const url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

// Liest den Text einer fetch-Antwort, höchstens `maxBytes`. Zu große Antworten werden schon beim Lesen abgebrochen.
export async function readLimited(res, maxBytes) {
  const tooBig = () => new Error('err.fetch.feedTooBig');
  if (Number(res.headers?.get?.('content-length')) > maxBytes) {
    await res.body?.cancel?.().catch(() => {});
    throw tooBig();
  }
  if (!res.body?.getReader) {
    // Nur Test-Attrappen ohne Datenstrom
    const text = await res.text();
    if (Buffer.byteLength(text) > maxBytes) throw tooBig();
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
