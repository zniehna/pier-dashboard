// Podcasts-Modul: lädt Feeds on-demand nach, zeigt die aktuelle Folge und ermöglicht die Auswahl älterer Folgen.
// Wird erst geladen, wenn die aktive Seite Podcasts enthält oder der Bearbeiten-Modus aktiv ist.
import { api, el, toast } from './lib.js';
import { language, t } from './i18n.js';

const PLAY_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8,5.14V19.14L19,12.14L8,5.14Z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M14,19H18V5H14M6,19H10V5H6V19Z"/></svg>';

let sharedAudio = null;
let currentPodcastId = null;
let currentEpisodeUrl = null;
const feedCache = new Map(); // id -> { title, image, episodes }
const selectedIndex = new Map(); // id -> episode index (0 = neueste)
const openArchive = new Set(); // ids der aktuell ausgeklappten Episodenlisten

// Hörstand: Server speichert je Benutzer höchstens 100 Folgen; hier die geladene Kopie (url -> Sekunden).
const progress = new Map();
let progressReady = null;
const loadProgress = () => (progressReady ||= api('GET', '/api/podcasts/progress')
  .then((rows) => rows.forEach((r) => progress.set(r.url, { position: r.position, duration: r.duration })))
  .catch(() => {}));

let lastSaved = 0;
function saveProgress(force = false) {
  if (!sharedAudio || !currentEpisodeUrl) return;
  const now = Date.now();
  if (!force && now - lastSaved < 15000) return;
  const position = sharedAudio.currentTime || 0;
  const duration = Number.isFinite(sharedAudio.duration) ? sharedAudio.duration : 0;
  if (position < 5 || sharedAudio.readyState === 0) return;
  lastSaved = now;
  if (duration > 0 && (position >= duration * 0.95 || duration - position < 15)) progress.delete(currentEpisodeUrl);
  else progress.set(currentEpisodeUrl, { position, duration });
  fetch('/api/podcasts/progress', {
    method: 'POST',
    keepalive: true,
    headers: { 'X-Dashboard': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: currentEpisodeUrl, position, duration }),
  }).catch(() => {});
}

function getAudio() {
  if (sharedAudio) return sharedAudio;
  sharedAudio = new Audio();
  sharedAudio.preload = 'none';

  // Benachrichtigung an andere Player (z. B. DLF-Nachrichten)
  sharedAudio.addEventListener('play', () => {
    window.dispatchEvent(new CustomEvent('dashboard:audioplay', { detail: { source: 'podcast', id: currentPodcastId } }));
  });

  sharedAudio.addEventListener('timeupdate', () => saveProgress());
  sharedAudio.addEventListener('pause', () => saveProgress(true));
  sharedAudio.addEventListener('ended', () => {
    if (currentEpisodeUrl) progress.delete(currentEpisodeUrl);
    fetch('/api/podcasts/progress', {
      method: 'POST',
      keepalive: true,
      headers: { 'X-Dashboard': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: currentEpisodeUrl, position: sharedAudio.duration || 1, duration: sharedAudio.duration || 1 }),
    }).catch(() => {});
  });
  window.addEventListener('pagehide', () => saveProgress(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(true); });

  return sharedAudio;
}

// Fremde Audio-Wiedergaben stoppen diesen Player
window.addEventListener('dashboard:audioplay', (e) => {
  if (e.detail?.source !== 'podcast' && sharedAudio && !sharedAudio.paused) {
    sharedAudio.pause();
  }
});

export function stopPodcasts() {
  if (sharedAudio && !sharedAudio.paused) sharedAudio.pause();
}

const formatSeconds = (sec) => {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
};

const formatDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(language(), { day: 'numeric', month: 'short', year: 'numeric' });
};

async function loadFeed(id) {
  if (feedCache.has(id)) return feedCache.get(id);
  const data = await api('GET', `/api/podcasts/${id}/episodes`);
  feedCache.set(id, data);
  return data;
}

export function renderPodcasts(container, podcasts, { editing, openEditor }) {
  const audio = getAudio();
  container.replaceChildren();

  if (!podcasts.length && editing) {
    container.append(
      el('div', { class: 'empty' }, t('podcast.none')),
    );
    return;
  }

  for (const podcast of podcasts) {
    const card = el('article', { class: 'podcast-card', 'data-id': podcast.id });
    container.append(card);

    // Initiales Render-Skelett mit Ladezustand
    renderCardContent(card, podcast, { editing, openEditor, audio });

    // Feed asynchron laden
    Promise.all([loadFeed(podcast.id), loadProgress()])
      .then(([data]) => data)
      .then((data) => {
        renderCardContent(card, podcast, { data, editing, openEditor, audio });
      })
      .catch((err) => {
        renderCardContent(card, podcast, { error: err.message, editing, openEditor, audio });
      });
  }
}

function renderCardContent(card, podcast, { data, error, editing, openEditor, audio }) {
  const dragHandle = el('span', { class: 'drag edit-only', title: t('common.dragToSort'), 'aria-label': t('common.move') }, '⠿');
  const editBtn = el('button', { class: 'edit-btn edit-only', type: 'button', title: t('podcast.edit'), 'aria-label': t('common.edit') }, '✎');
  editBtn.addEventListener('click', () => openEditor(podcast));

  const titleText = podcast.name || data?.title || t('podcast.default');
  card.dataset.search = (titleText + ' ' + (data?.description || '')).toLowerCase();
  const coverUrl = data?.image || '';

  const cover = coverUrl
    ? el('img', { class: 'podcast-cover', src: coverUrl, alt: '', loading: 'lazy' })
    : el('div', { class: 'podcast-cover podcast-cover-fallback' }, '🎙');

  const head = el(
    'div',
    { class: 'podcast-head' },
    dragHandle,
    cover,
    el('div', { class: 'podcast-title-wrap' }, el('h3', { class: 'podcast-title' }, titleText)),
    editBtn,
  );

  card.replaceChildren(head);

  if (error) {
    card.append(el('div', { class: 'podcast-hint error' }, String(error)));
    return;
  }

  if (!data) {
    card.append(el('div', { class: 'podcast-hint muted' }, t('podcast.loading')));
    return;
  }

  const episodes = data.episodes || [];
  if (!episodes.length) {
    card.append(el('div', { class: 'podcast-hint muted' }, t('podcast.noEpisodes')));
    return;
  }

  const activeIdx = selectedIndex.get(podcast.id) ?? 0;
  const currentEp = episodes[activeIdx] || episodes[0];

  // Titel der gewählten Folge
  const epTitle = el('div', { class: 'podcast-ep-title', title: currentEp.title }, currentEp.title);

  // Meta-Zeile (Datum & Gesamtdauer)
  const metaParts = [formatDate(currentEp.published), currentEp.duration ? formatSeconds(currentEp.duration) : null].filter(Boolean);
  const epMeta = el('div', { class: 'podcast-ep-meta' }, metaParts.join(' · '));

  // Player-Steuerung
  const isThisPlaying = currentPodcastId === podcast.id && currentEpisodeUrl === currentEp.audioUrl && !audio.paused;

  const playBtn = el('button', { class: 'btn icon-btn podcast-play-btn', type: 'button', 'aria-label': isThisPlaying ? t('common.pause') : t('common.play') });
  playBtn.innerHTML = isThisPlaying ? PAUSE_ICON : PLAY_ICON;

  const seek = el('input', {
    class: 'podcast-seek',
    type: 'range',
    min: '0',
    max: '100',
    step: '0.1',
    value: '0',
    'aria-label': t('podcast.position'),
  });

  const saved = progress.get(currentEp.audioUrl);
  const timeLabel = el('span', { class: 'podcast-time' }, `${formatSeconds(saved?.position)} / ${formatSeconds(currentEp.duration || saved?.duration)}`);
  const savedDur = currentEp.duration || saved?.duration;
  if (saved && savedDur > 0) seek.value = String(Math.min(100, (saved.position / savedDur) * 100));

  const updateProgress = () => {
    if (currentPodcastId !== podcast.id || currentEpisodeUrl !== currentEp.audioUrl) return;
    const cur = audio.currentTime || 0;
    const dur = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : currentEp.duration;
    if (dur > 0) {
      seek.value = String((cur / dur) * 100);
      timeLabel.textContent = `${formatSeconds(cur)} / ${formatSeconds(dur)}`;
    }
  };

  const startPlaying = (ep) => {
    if (currentPodcastId !== podcast.id || currentEpisodeUrl !== ep.audioUrl) {
      currentPodcastId = podcast.id;
      currentEpisodeUrl = ep.audioUrl;
      audio.src = ep.audioUrl;
      lastSaved = 0;
      const resumeAt = progress.get(ep.audioUrl)?.position || 0;
      seek.value = '0';
      if (resumeAt > 0) {
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.max(0, resumeAt - 3); }, { once: true });
      }
    }
    audio.play().catch((err) => {
      playBtn.innerHTML = PLAY_ICON;
      if (err.name !== 'AbortError') toast(t('podcast.playFailed', { reason: err.message }));
    });
    playBtn.innerHTML = PAUSE_ICON;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ep.title,
        artist: titleText,
        artwork: coverUrl ? [{ src: coverUrl }] : [],
      });
    }
  };

  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentPodcastId === podcast.id && currentEpisodeUrl === currentEp.audioUrl) {
      if (audio.paused) {
        startPlaying(currentEp);
      } else {
        audio.pause();
        playBtn.innerHTML = PLAY_ICON;
      }
    } else {
      startPlaying(currentEp);
    }
  });

  seek.addEventListener('input', () => {
    if (currentPodcastId === podcast.id && currentEpisodeUrl === currentEp.audioUrl) {
      const dur = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : currentEp.duration;
      if (dur > 0) {
        audio.currentTime = (Number(seek.value) / 100) * dur;
      }
    } else {
      const d = currentEp.duration || saved?.duration;
      if (d > 0) {
        progress.set(currentEp.audioUrl, { position: (Number(seek.value) / 100) * d, duration: d });
        timeLabel.textContent = `${formatSeconds(progress.get(currentEp.audioUrl).position)} / ${formatSeconds(d)}`;
      }
    }
  });

  // Audio-Events synchronisieren
  const onTime = () => updateProgress();
  const onPlayState = () => {
    const playing = currentPodcastId === podcast.id && currentEpisodeUrl === currentEp.audioUrl && !audio.paused;
    playBtn.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
  };

  audio.removeEventListener('timeupdate', card._onTime);
  audio.removeEventListener('play', card._onPlay);
  audio.removeEventListener('pause', card._onPause);
  audio.removeEventListener('ended', card._onEnd);

  card._onTime = onTime;
  card._onPlay = onPlayState;
  card._onPause = onPlayState;
  card._onEnd = onPlayState;

  audio.addEventListener('timeupdate', onTime);
  audio.addEventListener('play', onPlayState);
  audio.addEventListener('pause', onPlayState);
  audio.addEventListener('ended', onPlayState);

  if (currentPodcastId === podcast.id && currentEpisodeUrl === currentEp.audioUrl) {
    updateProgress();
  }

  const controls = el('div', { class: 'podcast-controls' }, playBtn, seek, timeLabel);

  // Archiv / Ältere Folgen
  const archiveOpen = openArchive.has(podcast.id);
  const archiveBtn = el(
    'button',
    { class: 'btn small podcast-archive-btn', type: 'button' },
    `${t('podcast.older', { n: episodes.length })} ${archiveOpen ? '▴' : '▾'}`,
  );

  archiveBtn.addEventListener('click', () => {
    if (openArchive.has(podcast.id)) openArchive.delete(podcast.id);
    else openArchive.add(podcast.id);
    renderCardContent(card, podcast, { data, editing, openEditor, audio });
  });

  card.append(epTitle, epMeta, controls, archiveBtn);

  if (archiveOpen) {
    const archiveList = el('div', { class: 'podcast-archive' });
    episodes.forEach((ep, idx) => {
      const isSelected = idx === activeIdx;
      const isEpPlaying = currentPodcastId === podcast.id && currentEpisodeUrl === ep.audioUrl && !audio.paused;
      const itemPlay = el('span', { class: 'podcast-item-icon' }, isEpPlaying ? '❚❚' : '▶');
      const itemText = el(
        'div',
        { class: 'podcast-item-text' },
        el('strong', {}, ep.title),
        el('span', {}, [formatDate(ep.published), ep.duration ? formatSeconds(ep.duration) : '', progress.has(ep.audioUrl) ? t('podcast.resumeAt', { time: formatSeconds(progress.get(ep.audioUrl).position) }) : ''].filter(Boolean).join(' · ')),
      );
      const row = el('div', { class: `podcast-archive-item ${isSelected ? 'active' : ''}` }, itemPlay, itemText);

      row.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedIndex.set(podcast.id, idx);
        renderCardContent(card, podcast, { data, editing, openEditor, audio });
        startPlaying(ep);
      });
      archiveList.append(row);
    });
    card.append(archiveList);
  }
}
