// Knopf „Nachrichten abspielen“: spielt die neueste Nachrichtensendung des Deutschlandfunks. Wird erst nach dem Seitenaufbau geladen.
// Der Server liefert nur Titel und MP3-Adresse (/api/news), abgespielt wird direkt vom Sender. Die Adresse holen wir schon im Leerlauf,
// damit der Tipp auf den Knopf play() sofort aufrufen kann (iPhone/Safari erlaubt Wiedergabe nur direkt aus dem Tipp heraus).
import { api, toast } from './lib.js';
import { t } from './i18n.js';

const PLAY = 'M8,5.14V19.14L19,12.14L8,5.14Z';
const PAUSE = 'M14,19H18V5H14M6,19H10V5H6V19Z';
const FRESH_MS = 10 * 60_000; // so lange gilt die geladene Adresse, danach wird vor dem Abspielen neu gefragt

let button;
let info = null;
let infoAt = 0;
let audio = null;

const minutes = (seconds) => (seconds ? ` (${Math.max(1, Math.round(seconds / 60))} Min.)` : '');

window.addEventListener('dashboard:audioplay', (e) => {
  if (e.detail?.source !== 'news' && audio && !audio.paused) {
    audio.pause();
  }
});

function show({ playing = false, busy = false } = {}) {
  button.querySelector('path').setAttribute('d', playing ? PAUSE : PLAY);
  button.setAttribute('aria-label', playing ? t('news.pause') : t('news.play'));
  button.setAttribute('aria-busy', String(busy));
  button.title = info ? `${playing ? t('common.pause') : t('common.play')}: ${info.title}${minutes(info.duration)}` : t('news.play');
}

function progress() {
  const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : info?.duration;
  button.style.setProperty('--p', total ? Math.min(100, (audio.currentTime / total) * 100).toFixed(1) : '0');
}

async function loadInfo() {
  info = await api('GET', '/api/news');
  infoAt = Date.now();
  return info;
}

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'none';
  audio.addEventListener('playing', () => show({ playing: true }));
  audio.addEventListener('pause', () => show());
  audio.addEventListener('waiting', () => show({ playing: true, busy: true }));
  audio.addEventListener('ended', () => {
    show();
    button.style.setProperty('--p', '0');
  });
  audio.addEventListener('timeupdate', progress);
  audio.addEventListener('error', () => {
    show();
    toast(t('news.playFailed'));
  });
  return audio;
}

function start(item) {
  const player = ensureAudio();
  if (player.dataset.url !== item.url) {
    player.src = item.url;
    player.dataset.url = item.url;
    player.dataset.title = item.title;
    button.style.setProperty('--p', '0');
  } else if (player.ended) {
    player.currentTime = 0;
  }
  show({ playing: true, busy: true });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: item.title, artist: 'Deutschlandfunk', album: t('news.album') });
    navigator.mediaSession.setActionHandler('play', () => player.play());
    navigator.mediaSession.setActionHandler('pause', () => player.pause());
  }
  window.dispatchEvent(new CustomEvent('dashboard:audioplay', { detail: { source: 'news' } }));
  player.play().catch((err) => {
    show();
    // Nach einer Wartezeit lehnen manche Browser den Start ab; der nächste Tipp klappt dann direkt (die Adresse ist jetzt da).
    if (err.name === 'NotAllowedError') toast(t('news.tapAgain'));
    else if (err.name !== 'AbortError') toast(t('news.playFailed'));
  });
}

async function onClick() {
  if (audio && !audio.paused) {
    audio.pause();
    return;
  }
  // Pausiert oder noch nicht gestartet: weiter, solange die Sendung noch läuft; sonst die neueste starten.
  if (audio?.dataset.url && !audio.ended) {
    start({ url: audio.dataset.url, title: audio.dataset.title });
    return;
  }
  if (info && Date.now() - infoAt < FRESH_MS) {
    start(info);
    return;
  }
  show({ busy: true });
  try {
    start(await loadInfo());
  } catch (err) {
    show();
    toast(err.message);
  }
}

export function initNews(node) {
  if (button) return;
  button = node;
  show();
  button.addEventListener('click', onClick);
  const idle = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 4000 }) : (fn) => setTimeout(fn, 1500);
  idle(() => loadInfo().then(() => show(), () => {}));
}

export function stopNews() {
  audio?.pause();
}
