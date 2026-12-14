// Notfall-Datei: die erste Seite als eigenständige HTML-Datei zum Ablegen auf Handy und Tablet.
// Ohne Skripte, ohne Netzzugriffe, ohne Icons; nur http(s)-Adressen werden zu Links.
// data: { title, page, date, apps: [{name, url, url_ext, description}], categories: [{name, bookmarks: [{name, url}]}] }

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Adressen ohne Schema gelten als https (wie in Pier); alles außer http(s) wird verworfen.
function safeUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const full = /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`;
  return /^https?:\/\/\S+$/i.test(full) ? full : '';
}

const CSS = `
:root{color-scheme:light dark;--fg:#1d2024;--bg:#fff;--mut:#6b7280;--line:#d6d9de;--acc:#2563eb}
@media(prefers-color-scheme:dark){:root{--fg:#e6e8eb;--bg:#16181c;--mut:#9aa1ab;--line:#33373e;--acc:#7aa7ff}}
*{box-sizing:border-box}
body{margin:0;padding:12px;font:15px/1.4 system-ui,sans-serif;color:var(--fg);background:var(--bg)}
h1{font-size:1.2em;margin:0 0 2px}
.stand{color:var(--mut);font-size:.85em;margin:0 0 12px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:4px 20px}
section{break-inside:avoid;margin-bottom:10px}
h2{font-size:1em;margin:0 0 4px;padding-bottom:3px;border-bottom:1px solid var(--line)}
ul{list-style:none;margin:0;padding:0}
li{padding:5px 0}
section.apps{margin-bottom:14px}
.apps ul{display:flex;flex-wrap:wrap;gap:0 22px}
.apps li{white-space:nowrap}
a{color:var(--acc);text-decoration:none}
svg{vertical-align:-2px;margin-right:6px}
a.o{margin-left:10px;color:var(--mut)}
a.o svg{margin:0}
`.replace(/\n/g, '');

const SVG = (d) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  lokal: SVG('<path d="M4 11 12 4l8 7M6 10v10h12V10"/>'), // Haus: nur im Heimnetz
  ext: SVG('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'), // Weltkugel: übers Internet
};

// text: übersetzte Texte { lang, title, intro, apps, local } (siehe route in index.js); Standard Deutsch für Tests.
export function buildEmergencyHtml(data, text = {}) {
  const T = { lang: 'de', suffix: 'Notfall', intro: 'Notfall-Datei, Stand {date}. Spätere Änderungen in Pier stehen hier nicht.', apps: 'Anwendungen', local: 'lokal (Heimnetz)', ...text };
  const title = esc(data.title || 'Pier');
  const out = [
    `<!DOCTYPE html>\n<html lang="${esc(T.lang)}">\n<head>\n<meta charset="utf-8">\n`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n',
    `<title>${title} (${esc(T.suffix)})</title>\n<style>${CSS}</style>\n</head>\n<body>\n`,
    `<h1>${title}${data.page ? ` – ${esc(data.page)}` : ''}</h1>\n`,
    `<p class="stand">${esc(T.intro.replace('{date}', data.date))}</p>\n`,
  ];
  const apps = (data.apps ?? []).filter((a) => safeUrl(a.url) || safeUrl(a.url_ext));
  if (apps.length) {
    out.push('<section class="apps">\n<h2>${esc(T.apps)}</h2>\n<ul>\n');
    for (const a of apps) {
      const local = safeUrl(a.url);
      const ext = safeUrl(a.url_ext);
      const title = a.description ? ` title="${esc(a.description)}"` : '';
      // Hauptlink: extern, sonst lokal; mit beiden Adressen folgt die andere als kleiner Symbol-Link.
      const [main, kind] = ext ? [ext, 'ext'] : [local, 'lokal'];
      const other = ext && local ? `<a class="o" href="${esc(local)}" title="${esc(T.local)}" aria-label="${esc(T.local)}">${ICON.lokal}</a>` : '';
      out.push(`<li><a href="${esc(main)}"${title}>${ICON[kind]}${esc(a.name)}</a>${other}</li>\n`);
    }
    out.push('</ul>\n</section>\n');
  }
  out.push('<main>\n');
  for (const c of data.categories ?? []) {
    const items = (c.bookmarks ?? []).filter((b) => safeUrl(b.url));
    if (!items.length) continue;
    out.push(`<section>\n<h2>${esc(c.name)}</h2>\n<ul>\n`);
    for (const b of items) out.push(`<li><a href="${esc(safeUrl(b.url))}">${esc(b.name)}</a></li>\n`);
    out.push('</ul>\n</section>\n');
  }
  out.push('</main>\n</body>\n</html>\n');
  return out.join('');
}
