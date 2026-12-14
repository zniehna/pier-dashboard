// Sprachdateien laden und Texte übersetzen. Dateien: /locales/<code>.json (flach, Platzhalter {name}).
// Fehlt ein Schlüssel, gilt der englische Text, fehlt auch der, der Schlüssel selbst.
const FALLBACK = 'en';
let messages = {};
let fallback = {};
let current = FALLBACK;

async function loadFile(code) {
  try {
    const res = await fetch(`/locales/${encodeURIComponent(code)}.json`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// preferred: "auto" oder ein Sprachcode. Bei "auto" zählt die Reihenfolge der Browsersprachen.
export async function initI18n(preferred = 'auto') {
  const candidates = [];
  if (preferred && preferred !== 'auto') candidates.push(preferred);
  else for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language || FALLBACK]) candidates.push(tag, tag.split('-')[0]);
  fallback = (await loadFile(FALLBACK)) ?? {};
  messages = fallback;
  current = FALLBACK;
  for (const code of [...new Set(candidates)]) {
    if (code === FALLBACK) break;
    const found = await loadFile(code);
    if (found) {
      messages = found;
      current = code;
      break;
    }
  }
  document.documentElement.lang = current;
  applyStatic();
}

// Feste Texte in index.html: data-i18n-title / -aria-label / -placeholder nennen den Schlüssel.
function applyStatic() {
  for (const attr of ['title', 'aria-label', 'placeholder']) {
    for (const node of document.querySelectorAll(`[data-i18n-${attr}]`)) node.setAttribute(attr, t(node.getAttribute(`data-i18n-${attr}`)));
  }
}

export const language = () => current;

// t('schluessel', { name: 'Wert' }); Werte mit "@" am Anfang sind selbst Schlüssel.
export function t(key, params = {}) {
  const text = messages[key] ?? fallback[key] ?? key;
  return String(text).replace(/\{(\w+)\}/g, (m, name) => {
    if (!(name in params)) return m;
    const v = params[name];
    return typeof v === 'string' && v.startsWith('@') ? t(v.slice(1)) : String(v);
  });
}
