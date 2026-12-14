import { t } from './i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(props)) {
    if (val == null || val === false) continue;
    if (key === 'class') node.className = val;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), val);
    else node.setAttribute(key, val === true ? '' : val);
  }
  node.append(...kids.flat().filter((k) => k != null && k !== false));
  return node;
};

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'X-Dashboard': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // Läuft die Sitzung ab, geht es zurück zur Anmeldung (nicht bei Anmeldeversuchen selbst).
  if (res.status === 401 && !url.startsWith('/api/auth/')) location.reload();
  if (!res.ok) throw new Error(data.error || t('err.http', { status: res.status }));
  return data;
}

let toastTimer;
export function toast(message, ms = 4000) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), ms);
}
