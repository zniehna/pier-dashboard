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

async function pierReachable() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch('/healthz', {
      cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    return res.ok && (await res.json()).ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function api(method, url, body, { checkSave = false } = {}) {
  const options = {
    method,
    headers: { 'X-Dashboard': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  let res, data;
  try {
    res = await fetch(url, options);
    data = await res.json();
  } catch (err) {
    if (!res || res.ok) {
      if (checkSave) {
        const reachable = await pierReachable();
        throw new Error(t(reachable ? 'err.saveReachable' : 'err.saveUnconfirmed'));
      }
      if (!res) throw err;
    }
    data = {};
  }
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
