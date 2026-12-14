// Notizseite: ein Dialog mit einem Textfeld. Esc (oder „Schließen“) schließt und speichert; zwischendurch wird nach kurzer Pause
// automatisch gespeichert. Ein Entwurf liegt im Browser, bis der Server ihn hat (Verbindung weg, Tab zu).
import { api, el, toast } from './lib.js';
import { t } from './i18n.js';

const DRAFT_KEY = 'dashboard.noteDraft';
const draft = {
  get() { try { return localStorage.getItem(DRAFT_KEY); } catch { return null; } },
  set(text) { try { localStorage.setItem(DRAFT_KEY, text); } catch { /* Speicher gesperrt */ } },
  clear() { try { localStorage.removeItem(DRAFT_KEY); } catch { /* Speicher gesperrt */ } },
};

let dlg = null;
let area = null;
let hint = null;
let saved = ''; // Stand auf dem Server
let ready = false; // erst nach dem Laden darf gespeichert werden (sonst würde ein leeres Feld die Notiz löschen)
let timer = null;
let onChange = null;
let saving = Promise.resolve();

function save() {
  clearTimeout(timer);
  if (!ready) return saving;
  const text = area.value;
  if (text === saved) {
    draft.clear();
    return saving;
  }
  saving = saving.then(() => api('PUT', '/api/note', { text })).then(
    (res) => {
      saved = text;
      if (area.value === text) draft.clear();
      hint.textContent = text.trim() ? t('notes.saved') : '';
      onChange?.(res.hasNote);
    },
    (err) => {
      hint.textContent = t('notes.notSaved');
      toast(t('notes.saveFailed', { reason: err.message }));
    },
  );
  return saving;
}

function build() {
  area = el('textarea', { class: 'notes-area', name: 'note', maxlength: '20000', placeholder: t('notes.placeholder'), spellcheck: 'true', 'aria-label': t('notes.title') });
  hint = el('span', { class: 'hint', role: 'status' });
  const remove = el('button', { class: 'btn danger small', type: 'button' }, t('common.delete'));
  const close = el('button', { class: 'btn small', type: 'button' }, t('notes.closeEsc'));
  dlg = el('dialog', { class: 'notes', 'aria-label': t('notes.title') }, el('div', { class: 'notes-head' }, el('h2', {}, t('notes.title')), hint, remove, close), area);
  document.body.append(dlg);

  area.addEventListener('input', () => {
    draft.set(area.value);
    hint.textContent = '';
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
  });
  close.addEventListener('click', () => dlg.close());
  remove.addEventListener('click', () => {
    if (area.value.trim() && !confirm(t('notes.confirmDelete'))) return;
    area.value = '';
    dlg.close(); // „close“ speichert den leeren Text, das löscht die Notiz
  });
  dlg.addEventListener('close', () => save());
  document.addEventListener('visibilitychange', () => document.hidden && dlg.open && save());
}

export async function openNote({ onChange: callback }) {
  onChange = callback;
  if (!dlg) build();
  if (dlg.open) return;
  ready = false;
  area.value = '';
  area.disabled = true;
  hint.textContent = t('common.loading');
  dlg.showModal();
  try {
    saved = (await api('GET', '/api/note')).text;
  } catch (err) {
    toast(err.message);
    dlg.close();
    return;
  }
  const pending = draft.get(); // ungesicherter Stand aus einer früheren Sitzung
  area.value = pending ?? saved;
  area.disabled = false;
  ready = true;
  hint.textContent = pending !== null && pending !== saved ? t('notes.draftRestored') : '';
  area.focus();
  if (pending !== null && pending !== saved) save();
}
