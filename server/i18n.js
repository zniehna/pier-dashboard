// Sprachdateien: public/locales/<code>.json (flach: "schluessel": "Text mit {platzhalter}").
// Eine neue Sprache entsteht, indem eine Datei dort liegt (mit "_name"); der Server findet sie beim Start von selbst.
// Fehlt ein Schlüssel, gilt der englische Text, fehlt auch der, der Schlüssel selbst.
import { readdirSync, readFileSync } from 'node:fs';

export const FALLBACK = 'en';
const dir = new URL('../public/locales/', import.meta.url);
const CODE_RE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

const locales = new Map(); // Code -> { name, messages }
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.json') || !CODE_RE.test(file.slice(0, -5))) continue;
  const code = file.slice(0, -5);
  const messages = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
  locales.set(code, { name: String(messages._name ?? code), messages });
}

export const localeList = () => [...locales].map(([code, l]) => ({ code, name: l.name })).sort((a, b) => a.name.localeCompare(b.name));
export const hasLocale = (code) => locales.has(code);

// Bestmögliche Sprache: ausdrückliche Wahl, sonst Accept-Language (z. B. "de-DE,de;q=0.9,en;q=0.8"), sonst Englisch.
export function pickLanguage(preferred, acceptLanguage = '') {
  if (preferred && preferred !== 'auto' && locales.has(preferred)) return preferred;
  const wanted = String(acceptLanguage)
    .slice(0, 300)
    .split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=');
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q) || 0 };
    })
    .filter((w) => w.tag && w.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of wanted) {
    if (locales.has(tag)) return tag;
    const base = tag.split('-')[0].toLowerCase();
    if (locales.has(base)) return base;
  }
  return locales.has(FALLBACK) ? FALLBACK : [...locales.keys()][0];
}

// Platzhalter {name}; Werte, die mit "@" beginnen, sind selbst Schlüssel (z. B. Feldnamen) und werden mit übersetzt.
export function tr(lang, key, params = {}) {
  const text = locales.get(lang)?.messages[key] ?? locales.get(FALLBACK)?.messages[key] ?? key;
  return String(text).replace(/\{(\w+)\}/g, (m, name) => {
    if (!(name in params)) return m;
    const v = params[name];
    return typeof v === 'string' && v.startsWith('@') ? tr(lang, v.slice(1)) : String(v);
  });
}
