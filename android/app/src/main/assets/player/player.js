// AnimeApp Player: local video + subtitle file, Yomitan lookups on the subtitles (the app
// injects yomitan-shim.js into this page), and Anki cards with the scene's picture and audio.
import { ICONS, icon } from './icons.js';
import { cuesAt, formatTime, lastCueStartingBefore, parseSubtitles, readSubtitleText } from './subtitles.js';
import { alignCues, referenceActivity, videoHasSubtitleTrack } from './sync.js';
import {
  getEntry,
  hasLibrary,
  isAvailable,
  listHistory,
  mediaUrl,
  pickedUri,
  removeEntry,
  saveEntry,
  StoredFile,
  thumbnail,
  trimHistory,
  updateEntry,
} from './library.js';
import { hasTorrents, renderOnline, setupOnline } from './torrent.js';
import { addSentenceNote, capturePicture, completeNote, hasAnkiBridge, lastAddedNote, recordClip } from './mining.js';

const $ = (selector) => document.querySelector(selector);
const body = document.body;
const video = $('#video');
const subtitleBox = $('#subtitle');
const linesList = $('#lines');

const SUBTITLE_EXTENSIONS = /\.(srt|vtt|ass|ssa)$/i;
const SPEEDS = [0.75, 1, 1.25, 1.5];
const CONTROLS_HIDE_MS = 2500;
const settingsKey = 'animeapp.player.settings';

const state = {
  videoUrl: null,
  videoName: '',
  videoFile: null,
  historyId: null, // the watch-history entry of the open video (its uri), if any
  syncSourceNote: '',
  cues: [],
  originalCues: null, // the cues as loaded, while a sync is applied
  shown: [], // indexes of the cues on screen
  offsetMs: 0,
  userScrolledAt: 0,
};

const settings = { size: 26, subtitleBg: 'dark', speed: 1, subtitles: true, panel: true, syncMode: 'auto', ...loadSettings() };

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(settingsKey) || '{}');
  } catch (_) {
    return {};
  }
}
function saveSettings() {
  localStorage.setItem(settingsKey, JSON.stringify(settings));
}

// Icons: <x data-icon="name"> gets the svg inside.
for (const element of document.querySelectorAll('[data-icon]')) {
  element.prepend(icon(element.dataset.icon));
}
function setIcon(element, name) {
  element.dataset.icon = name;
  element.querySelector('.icon')?.replaceWith(icon(name));
}

// ---------------------------------------------------------------------------
// Opening files
// ---------------------------------------------------------------------------

/**
 * Switches between screens with a View Transition: `from` grows or shrinks into the element
 * that `update` returns, the rest fades. Without support (or motion turned off) it just switches.
 */
async function morph(name, from, update) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await update();
    return;
  }
  // From now on these transitions move the screens; their entrance animations would play twice.
  body.classList.add('morphs');
  document.documentElement.dataset.morph = name;
  if (from) from.style.viewTransitionName = 'aa-video';
  let to = null;
  const transition = document.startViewTransition(async () => {
    if (from) from.style.viewTransitionName = '';
    to = await update();
    if (from && to) to.style.viewTransitionName = 'aa-video';
  });
  const tidy = () => {
    if (to) to.style.viewTransitionName = '';
    delete document.documentElement.dataset.morph;
  };
  transition.ready.catch(() => {});
  transition.finished.then(tidy, tidy);
  await transition.updateCallbackDone;
}

/** The video's picture stands in until its first frame is there. */
function showStagePicture(src) {
  $('.stage').style.backgroundImage = src ? `url("${src}")` : '';
}

async function openFiles(fileList) {
  const files = [...fileList];
  const subtitleFile = files.find((f) => SUBTITLE_EXTENSIONS.test(f.name));
  const videoFile = files.find((f) => f !== subtitleFile && !SUBTITLE_EXTENSIONS.test(f.name));
  let restored = false;
  if (videoFile) {
    loadVideo(videoFile);
    restored = await rememberVideo(videoFile, !subtitleFile);
  }
  if (subtitleFile) await loadSubtitles(subtitleFile);
  else if (videoFile && !restored) setCues([]);
  if (!videoFile && !state.videoUrl) toast('Pilih juga file videonya.', true);
}

/** `url`: play from there (history) instead of from the File. */
function loadVideo(file, url = null) {
  saveProgress(true);
  if (state.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
  state.videoUrl = url || URL.createObjectURL(file);
  state.videoName = file.name.replace(/\.[^.]+$/, '');
  state.videoFile = file;
  state.historyId = null;
  applyOffset(0);
  cancelSync();
  void describeSyncSource();
  $('#media-name').textContent = state.videoName;
  showAdjust(false);
  document.title = state.videoName;
  video.src = state.videoUrl;
  video.playbackRate = settings.speed;
  const showPlayer = () => {
    $('#start').hidden = true;
    $('#player').hidden = false;
    showControls();
    return $('.stage');
  };
  const picture = state.openedPicture;
  state.openedPicture = null;
  showStagePicture(picture?.querySelector('img')?.src);
  if ($('#player').hidden) void morph('open', picture, showPlayer);
  else showPlayer();
}

async function loadSubtitles(file) {
  try {
    const text = await readSubtitleText(file);
    const cues = parseSubtitles(text, file.name);
    if (cues.length === 0) throw new Error('empty');
    if (state.historyId) void updateEntry(state.historyId, { subtitle: { name: file.name, text }, syncedCues: null });
    cancelSync();
    state.originalCues = null;
    $('#sync-undo').hidden = true;
    setSyncStatus('');
    setCues(cues);
    toast(`Subtitle dimuat: ${cues.length} baris`);
  } catch (_) {
    toast('File subtitle tidak bisa dibaca.', true);
  }
}

// ---------------------------------------------------------------------------
// Watch history (library.js): open again later without picking the files again
// ---------------------------------------------------------------------------

/** Adds the picked video to the history. Returns true if its saved subtitle was restored. */
async function rememberVideo(file, restoreSubtitle) {
  const uri = hasLibrary() ? pickedUri(file) : null;
  if (!uri) return false;
  const existing = await getEntry(uri);
  const entry = existing || { id: uri, uri, position: 0, duration: 0, subtitle: null, syncedCues: null, offsetMs: 0, thumbnail: null };
  Object.assign(entry, { name: file.name, size: file.size, type: file.type, watchedAt: Date.now() });
  await saveEntry(entry);
  state.historyId = uri;
  void trimHistory();
  if (!existing) return false;
  resumeAt(entry);
  if (restoreSubtitle && entry.subtitle) {
    applySavedSubtitle(entry);
    return true;
  }
  return false;
}

async function openFromHistory(id) {
  const entry = await getEntry(id);
  if (!entry) return;
  if (!isAvailable(entry.uri)) {
    toast('Video ini tidak ditemukan lagi (dipindah atau dihapus). Pilih ulang filenya.', true);
    return;
  }
  loadVideo(new StoredFile(entry), mediaUrl(entry.uri));
  state.historyId = entry.id;
  entry.watchedAt = Date.now();
  await saveEntry(entry);
  if (entry.subtitle) applySavedSubtitle(entry);
  else setCues([]);
  resumeAt(entry);
}

function applySavedSubtitle(entry) {
  const cues = parseSubtitles(entry.subtitle.text, entry.subtitle.name);
  cancelSync();
  if (entry.syncedCues?.length) {
    state.originalCues = cues;
    setCues(entry.syncedCues);
    $('#sync-undo').hidden = false;
    setSyncStatus('Hasil sinkron sebelumnya dipakai.');
  } else {
    state.originalCues = null;
    $('#sync-undo').hidden = true;
    setSyncStatus('');
    setCues(cues);
  }
  applyOffset(entry.offsetMs || 0);
}

/** Continues where you stopped (unless near the start or the end). */
function resumeAt(entry) {
  const at = entry.position || 0;
  if (at < 5 || (entry.duration && at > entry.duration - 10)) return;
  const seek = () => {
    video.currentTime = at;
    video.addEventListener('seeked', () => updateSubtitles(true), { once: true });
    toast(`Lanjut dari ${formatTime(at)}`);
  };
  if (video.readyState >= 1) seek();
  else video.addEventListener('loadedmetadata', seek, { once: true });
}

let lastProgressSave = 0;
function saveProgress(withPicture = false) {
  const id = state.historyId;
  if (!id || !video.duration || !Number.isFinite(video.duration)) return Promise.resolve();
  lastProgressSave = Date.now();
  const changes = { position: video.currentTime, duration: video.duration, watchedAt: Date.now() };
  if (withPicture) {
    const picture = thumbnail(video);
    if (picture) changes.thumbnail = picture;
  }
  return updateEntry(id, changes).catch(() => {});
}
video.addEventListener('timeupdate', () => {
  if (Date.now() - lastProgressSave > 5000) saveProgress();
});
video.addEventListener('pause', () => saveProgress(true));
video.addEventListener('seeked', () => {
  if (video.paused) saveProgress(true);
});
video.addEventListener('loadeddata', () => setTimeout(() => saveProgress(true), 800));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveProgress(true);
});
window.addEventListener('pagehide', () => saveProgress(true));

function timeAgo(ms) {
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) return 'baru saja';
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'kemarin' : `${days} hari lalu`;
}

async function renderHistory() {
  const section = $('#history');
  if (!hasLibrary()) return;
  const entries = await listHistory().catch(() => []);
  section.hidden = entries.length === 0;
  const online = renderOnline();
  body.classList.toggle('has-history', entries.length > 0 || online);
  $('#history-list').replaceChildren(...entries.map(historyItem));
}

/** One video in the history, laid out like a video list: picture left, title and details right. */
function historyItem(entry) {
  const li = document.createElement('li');
  li.className = 'history-item';
  li.dataset.id = entry.id;

  const open = document.createElement('button');
  open.className = 'history-open';
  open.title = 'Tonton lagi';

  const picture = document.createElement('div');
  picture.className = 'history-picture';
  if (entry.thumbnail) {
    const img = document.createElement('img');
    img.src = entry.thumbnail;
    img.alt = '';
    picture.append(img);
  } else {
    picture.append(icon('film'));
  }
  if (entry.duration) {
    const length = document.createElement('span');
    length.className = 'history-length';
    length.textContent = formatTime(entry.duration);
    picture.append(length);
  }
  const finished = entry.duration && entry.position > entry.duration - 10;
  const done = finished ? 1 : entry.duration ? Math.min(1, entry.position / entry.duration) : 0;
  if (done > 0) {
    const bar = document.createElement('div');
    bar.className = 'history-progress';
    bar.style.setProperty('--done', `${Math.max(2, Math.round(done * 100))}%`);
    picture.append(bar);
  }

  const info = document.createElement('div');
  info.className = 'history-info';
  const name = document.createElement('div');
  name.className = 'history-name';
  name.textContent = entry.name.replace(/\.[^.]+$/, '');
  const where = document.createElement('div');
  where.className = 'history-detail';
  const position = finished ? 'Selesai ditonton' : entry.position >= 5 ? `Berhenti di ${formatTime(entry.position)}` : 'Belum ditonton';
  where.textContent = `${position} · ${timeAgo(entry.watchedAt)}`;
  const sub = document.createElement('div');
  sub.className = 'history-detail';
  sub.textContent = entry.subtitle ? `Subtitle: ${entry.subtitle.name}${entry.syncedCues ? ' · sudah disinkron' : ''}` : 'Tanpa subtitle';
  info.append(name, where, sub);
  open.append(picture, info);
  open.addEventListener('click', () => {
    state.openedPicture = picture;
    void openFromHistory(entry.id);
  });

  const more = document.createElement('button');
  more.className = 'icon-button history-more';
  more.title = 'Pilihan lain';
  more.append(icon('ellipsisVertical'));
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    openHistoryMenu(entry, more);
  });

  li.append(open, more);
  return li;
}

/** The "⋮" menu of a history item. */
function openHistoryMenu(entry, anchor) {
  closeHistoryMenu();
  const menu = document.createElement('div');
  menu.id = 'history-menu';
  menu.className = 'history-menu';
  const remove = document.createElement('button');
  remove.append(icon('xmark'), document.createTextNode('Hapus dari riwayat'));
  remove.addEventListener('click', async () => {
    closeHistoryMenu();
    await removeEntry(entry.id);
    toast('Dihapus dari riwayat. File videonya tetap ada.');
    void renderHistory();
  });
  menu.append(remove);
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  const below = box.bottom + menu.offsetHeight + 8 < window.innerHeight;
  menu.style.top = `${below ? box.bottom + 4 : box.top - menu.offsetHeight - 4}px`;
  menu.style.right = `${Math.max(8, window.innerWidth - box.right)}px`;
}
function closeHistoryMenu() {
  $('#history-menu')?.remove();
}
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('#history-menu')) closeHistoryMenu();
});
$('#start').addEventListener('scroll', closeHistoryMenu);

/**
 * Back to the list of videos (phone's Back button, or "Local media" via window.animeAppHome).
 * The video stops; where you were is saved first, so it can be continued later.
 */
let goingHome = false;
async function goHome() {
  if ($('#player').hidden || goingHome) return;
  goingHome = true;
  try {
    video.pause();
    await saveProgress(true);
    cancelSync();
    const id = state.historyId;
    state.historyId = null;
    await morph('close', $('.stage'), async () => {
      video.removeAttribute('src');
      video.load();
      if (state.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
      state.videoUrl = null;
      showStagePicture('');
      $('#player').hidden = true;
      $('#start').hidden = false;
      document.title = 'Player';
      await renderHistory();
      $('#start').scrollTop = 0;
      return id === null ? null : document.querySelector(`.history-item[data-id="${CSS.escape(String(id))}"] .history-picture`);
    });
  } finally {
    goingHome = false;
  }
}
window.animeAppHome = () => void goHome();
/** The app calls this when another tab is shown or the app is left. */
window.animeAppPause = () => video.pause();

for (const input of [$('#media-input'), $('#subtitle-input'), $('#subtitle-input-2')]) {
  input.addEventListener('change', () => {
    if (input.files.length > 0) void openFiles(input.files);
    input.value = '';
  });
}
// Accept everything in the media picker: video/audio of any kind plus subtitle files.
$('#media-input').accept = 'video/*,audio/*,.mkv,.mp4,.webm,.m4v,.mov,.avi,.srt,.vtt,.ass,.ssa';

video.addEventListener('error', () => {
  if (!video.getAttribute('src')) return; // emptied on purpose (back to the list)
  toast('Video ini tidak bisa diputar (format tidak didukung).', true);
  // A file that never played (not a video) does not belong in the watch history.
  const id = state.historyId;
  if (id) void getEntry(id).then((entry) => { if (entry && !entry.duration) void removeEntry(id); });
});

// ---------------------------------------------------------------------------
// Subtitles: overlay + list
// ---------------------------------------------------------------------------

/** "（阿良々木）忍野は…" -> who speaks and what; a sound on its own, "（拍手）", stays as it is. */
function splitSpeaker(text) {
  const match = /^\s*[（(]([^（）()]{1,12})[）)]\s*([\s\S]*\S)\s*$/.exec(text);
  return match ? { speaker: match[1], words: match[2] } : { speaker: '', words: text };
}

/** The same colour for the same speaker. */
function speakerColour(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `hsl(${(hash * 47) % 360} 55% 42%)`;
}

function setCues(cues) {
  state.cues = cues;
  state.shown = [];
  linesList.replaceChildren(
    ...cues.map((cue, index) => {
      const li = document.createElement('li');
      li.className = 'line';
      li.dataset.index = String(index);

      // As in a live chat: a round picture, then the name (who speaks, and when) and the line.
      const { speaker, words } = splitSpeaker(cue.text);
      const play = () => seekToCue(index, true);

      const avatar = document.createElement('button');
      avatar.className = 'line-avatar scan-disable';
      avatar.title = 'Putar dari baris ini';
      if (speaker) {
        avatar.textContent = [...speaker][0];
        avatar.style.background = speakerColour(speaker);
      } else {
        avatar.append(icon('play'));
      }
      avatar.addEventListener('click', play);

      const name = document.createElement('button');
      name.className = 'line-name scan-disable';
      name.textContent = [speaker, formatTime(cue.start / 1000)].filter(Boolean).join(' · ');
      name.addEventListener('click', play);

      const text = document.createElement('div');
      text.className = 'line-text';
      const said = document.createElement('span');
      said.textContent = words;
      text.append(name, said);

      const mine = document.createElement('button');
      mine.className = 'icon-button';
      mine.title = 'Buat kartu dari baris ini';
      mine.append(icon('squarePlus'));
      mine.addEventListener('click', () => openMiningSheet(index));

      li.append(avatar, text, mine);
      return li;
    }),
  );
  $('#no-subtitles').hidden = cues.length > 0;
  $('#line-count').textContent = cues.length ? `${cues.length} baris` : '';
  closeSearch();
}

const cueStart = (cue) => cue.start + state.offsetMs;
const cueEnd = (cue) => cue.end + state.offsetMs;

function updateSubtitles(force = false) {
  const ms = video.currentTime * 1000 - state.offsetMs;
  const shown = cuesAt(state.cues, ms);
  if (!force && shown.join() === state.shown.join()) return;
  const previous = state.shown;
  state.shown = shown;

  subtitleBox.replaceChildren(
    ...shown.map((i) => {
      const span = document.createElement('div');
      span.className = 'subtitle-text';
      span.textContent = state.cues[i].text;
      return span;
    }),
  );

  for (const i of previous) linesList.children[i]?.classList.remove('active');
  for (const i of shown) linesList.children[i]?.classList.add('active');
  // Between lines (e.g. right after continuing where you stopped): the line just before.
  let first = shown[0];
  if (first === undefined && force) {
    first = state.cues.findLastIndex((cue) => cue.start <= ms);
    if (first < 0) first = undefined;
  }
  if (first !== undefined && Date.now() - state.userScrolledAt > 4000 && !$('#search').value) {
    linesList.children[first]?.scrollIntoView({ block: 'center', behavior: force ? 'auto' : 'smooth' });
  }
}

linesList.addEventListener('touchmove', () => (state.userScrolledAt = Date.now()), { passive: true });
linesList.addEventListener('wheel', () => (state.userScrolledAt = Date.now()), { passive: true });

$('#search').addEventListener('input', () => {
  const query = $('#search').value.trim();
  for (const li of linesList.children) {
    li.hidden = query !== '' && !state.cues[Number(li.dataset.index)].text.includes(query);
  }
});

function seekToCue(index, play = false) {
  const cue = state.cues[index];
  if (!cue) return;
  video.currentTime = Math.max(0, cueStart(cue) / 1000) + 0.001;
  state.userScrolledAt = 0;
  if (play) void video.play();
  showControls();
}

// ---------------------------------------------------------------------------
// Playback controls
// ---------------------------------------------------------------------------

let hideTimer = 0;
function showControls() {
  body.classList.add('controls-visible');
  clearTimeout(hideTimer);
  if (!video.paused) hideTimer = setTimeout(() => body.classList.remove('controls-visible'), CONTROLS_HIDE_MS);
}

function togglePlay() {
  if (video.paused) void video.play();
  else video.pause();
}

/** True while Yomitan's popup is open (a tap then only closes the popup). */
function dictionaryPopupOpen() {
  const frames = [
    ...document.querySelectorAll('iframe'),
    ...(window.__animeAppShadowRoots || []).flatMap((root) => [...root.querySelectorAll('iframe')]),
  ];
  for (const frame of frames) {
    if (!/popup/i.test(frame.className)) continue;
    const style = getComputedStyle(frame);
    if (style.visibility !== 'hidden' && style.display !== 'none' && frame.offsetWidth > 0) return true;
  }
  return false;
}

$('#stage').addEventListener('click', (event) => {
  if (event.target.closest('.subtitle-text, .overlay-top, .overlay-bottom, .round-button')) return;
  if (dictionaryPopupOpen()) return; // this tap closes the popup (and playback continues, see below)
  if (lookupPause && video.paused) {
    void video.play(); // the tap that closed the popup: just play on, controls stay hidden
    return;
  }
  stopLookupPause();
  const controlsWereHidden = !body.classList.contains('controls-visible');
  if (!video.paused && controlsWereHidden) {
    showControls(); // first tap while playing: just show the controls
    return;
  }
  flashStage(video.paused ? 'play' : 'pause');
  togglePlay();
});
// Touching subtitle text (to look up a word) pauses the video, so the line stays on screen.
// The controls stay as they are (showing them would move the subtitle and put the time bar
// under the finger), and playback continues by itself once the dictionary popup is closed.
let lookupPause = false;
let lookupTimer = 0;
document.addEventListener(
  'pointerdown',
  (event) => {
    if (!event.target.closest?.('.subtitle-text, .line-text') || video.paused) return;
    lookupPause = true;
    video.pause();
    watchLookup();
  },
  { capture: true },
);
function watchLookup() {
  clearInterval(lookupTimer);
  const startedAt = Date.now();
  let popupSeen = false;
  lookupTimer = setInterval(() => {
    if (!lookupPause || !video.paused || !sheet.hidden) return stopLookupPause();
    const open = dictionaryPopupOpen();
    if (open) popupSeen = true;
    // Popup closed again (or never opened: the tap was not on a word): play on.
    if ((popupSeen && !open) || (!popupSeen && Date.now() - startedAt > 1500)) {
      clearInterval(lookupTimer);
      void video.play();
    }
  }, 250);
}
function stopLookupPause() {
  clearInterval(lookupTimer);
  lookupPause = false;
}
$('#stage').addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') showControls();
});

// Big play/pause icon in the middle after a tap on the video.
function flashStage(name) {
  const flash = $('#stage-flash');
  flash.replaceChildren(icon(name));
  flash.classList.remove('show');
  void flash.offsetWidth; // restart the animation
  flash.classList.add('show');
}

// Loading ring while the video waits for data; the video stays black (no grey WebView
// poster) until its first frame is ready.
let loadingTimer = 0;
function setLoading(on) {
  clearTimeout(loadingTimer);
  if (on) loadingTimer = setTimeout(() => body.classList.add('video-loading'), 250);
  else body.classList.remove('video-loading');
}
video.addEventListener('loadstart', () => {
  if (!video.getAttribute('src')) return;
  body.classList.add('video-empty');
  setLoading(true);
});
video.addEventListener('loadeddata', () => {
  body.classList.remove('video-empty');
  setTimeout(() => showStagePicture(''), 400); // the video has faded in by then
});
video.addEventListener('waiting', () => setLoading(true));
video.addEventListener('seeking', () => {
  if (video.readyState < 3) setLoading(true);
});
for (const type of ['canplay', 'playing', 'seeked', 'error', 'emptied']) {
  video.addEventListener(type, () => setLoading(false));
}

$('#play-button').addEventListener('click', togglePlay);
video.addEventListener('play', () => {
  setIcon($('#play-button'), 'pause');
  if (lookupPause) stopLookupPause(); // continuing after a look-up: keep the controls hidden
  else showControls();
});
video.addEventListener('pause', () => {
  setIcon($('#play-button'), 'play');
  if (!lookupPause) showControls();
});

$('#prev-button').addEventListener('click', () => {
  const ms = video.currentTime * 1000 - state.offsetMs;
  let index = lastCueStartingBefore(state.cues, ms);
  // Pressed near the start of a line: go to the line before it.
  if (index >= 0 && ms - state.cues[index].start < 1000) index -= 1;
  if (index >= 0) seekToCue(index);
  else video.currentTime = Math.max(0, video.currentTime - 5);
  showControls();
});
$('#next-button').addEventListener('click', () => {
  const ms = video.currentTime * 1000 - state.offsetMs;
  const index = lastCueStartingBefore(state.cues, ms) + 1;
  if (index < state.cues.length) seekToCue(index);
  else video.currentTime = Math.min(video.duration || 0, video.currentTime + 5);
  showControls();
});

const seek = $('#seek');
let seeking = false;
seek.addEventListener('input', () => {
  seeking = true;
  if (Number.isFinite(video.duration)) video.currentTime = (seek.value / 1000) * video.duration;
  showControls();
});
seek.addEventListener('change', () => (seeking = false));

function updateTime() {
  const duration = video.duration;
  const known = Number.isFinite(duration);
  const withHours = known && duration >= 3600;
  const total = known ? formatTime(duration, withHours) : '--:--';
  $('#time').textContent = `${formatTime(video.currentTime, withHours)} / ${total}`;
  if (!seeking && Number.isFinite(duration) && duration > 0) {
    seek.value = String(Math.round((video.currentTime / duration) * 1000));
  }
  seek.style.setProperty('--fill', `${seek.value / 10}%`);
}
video.addEventListener('timeupdate', updateTime);

video.addEventListener('loadedmetadata', updateTime);

// Smooth subtitle timing (timeupdate fires only ~4 times a second). The per-frame loop
// runs only while the video plays: an endless loop kept the page waking 60 times a second
// even when paused, empty or behind the Reader tab.
let frameRequest = 0;
function frame() {
  if (state.cues.length > 0) updateSubtitles();
  frameRequest = video.paused || video.ended ? 0 : requestAnimationFrame(frame);
}
function startFrames() {
  if (!frameRequest) frameRequest = requestAnimationFrame(frame);
}
video.addEventListener('play', startFrames);
video.addEventListener('playing', startFrames);
// Paused: one update after a seek or a time change is enough.
video.addEventListener('seeked', () => state.cues.length > 0 && updateSubtitles());
video.addEventListener('timeupdate', () => video.paused && state.cues.length > 0 && updateSubtitles());

function applySpeed(speed) {
  settings.speed = speed;
  video.playbackRate = speed;
  $('#speed-button').textContent = `${String(speed).replace('.', ',')}x`;
  for (const b of document.querySelectorAll('[data-speed]')) b.classList.toggle('selected', Number(b.dataset.speed) === speed);
  saveSettings();
}
$('#speed-button').addEventListener('click', () => {
  applySpeed(SPEEDS[(SPEEDS.indexOf(settings.speed) + 1) % SPEEDS.length]);
  showControls();
});
for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => applySpeed(Number(b.dataset.speed)));
}

function applySubtitlesVisible(visible) {
  settings.subtitles = visible;
  body.classList.toggle('subtitles-hidden', !visible);
  $('#cc-button').classList.toggle('off', !visible);
  saveSettings();
}
$('#cc-button').addEventListener('click', () => {
  applySubtitlesVisible(!settings.subtitles);
  showControls();
});

function applyPanel(open) {
  settings.panel = open;
  body.classList.toggle('panel-closed', !open);
  saveSettings();
  if (open) updateSubtitles(true);
}
function togglePanel() {
  return morph('panel', $('.stage'), () => {
    applyPanel(!settings.panel);
    return $('.stage');
  });
}

const SIZE_MIN = 14;
const SIZE_MAX = 60;
const OLD_SIZES = { s: 20, m: 26, l: 34 }; // settings saved by older versions

function applySize(size) {
  size = Math.round(Number(OLD_SIZES[size] ?? size) || 26);
  size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, size));
  settings.size = size;
  body.style.setProperty('--subtitle-size', `${size}px`);
  body.style.setProperty('--subtitle-size-chosen', `${size}px`);
  $('#size-range').value = String(size);
  $('#size-value').textContent = `${size} px`;
  saveSettings();
}
$('#size-range').addEventListener('input', () => applySize($('#size-range').value));
for (const b of document.querySelectorAll('[data-size-step]')) {
  b.addEventListener('click', () => applySize(settings.size + Number(b.dataset.sizeStep)));
}

function applySubtitleBackground(kind) {
  settings.subtitleBg = ['dark', 'light', 'none'].includes(kind) ? kind : 'dark';
  body.classList.remove('subtitle-bg-dark', 'subtitle-bg-light', 'subtitle-bg-none');
  body.classList.add(`subtitle-bg-${settings.subtitleBg}`);
  for (const b of document.querySelectorAll('[data-subtitle-bg]')) b.classList.toggle('selected', b.dataset.subtitleBg === settings.subtitleBg);
  saveSettings();
}
for (const b of document.querySelectorAll('[data-subtitle-bg]')) b.addEventListener('click', () => applySubtitleBackground(b.dataset.subtitleBg));

function applyOffset(ms) {
  const changed = Math.round(ms) !== state.offsetMs;
  state.offsetMs = Math.round(ms);
  if (changed && state.historyId) void updateEntry(state.historyId, { offsetMs: state.offsetMs });
  const seconds = (state.offsetMs / 1000).toFixed(1).replace('.', ',');
  $('#offset-value').textContent = `${state.offsetMs > 0 ? '+' : ''}${seconds} dtk`;
  updateSubtitles(true);
}
for (const b of document.querySelectorAll('[data-offset]')) {
  b.addEventListener('click', () => applyOffset(state.offsetMs + Number(b.dataset.offset)));
}
$('#offset-reset').addEventListener('click', () => applyOffset(0));

// ---------------------------------------------------------------------------
// Automatic sync (sync.js): align the lines to the video's own subtitle track or its audio
// ---------------------------------------------------------------------------

let syncAbort = null;
const SYNC_HINTS = {
  auto: 'Pakai subtitle bawaan video kalau ada, kalau tidak pakai suara.',
  subtitle: 'Cocokkan dengan subtitle bawaan video (bahasa apa saja). Paling tepat.',
  audio: 'Cocokkan dengan suara orang bicara di video. Lebih lama, kurang tepat saat ada lagu.',
};

function applySyncMode(mode) {
  settings.syncMode = SYNC_HINTS[mode] ? mode : 'auto';
  for (const b of document.querySelectorAll('[data-sync-mode]')) b.classList.toggle('selected', b.dataset.syncMode === settings.syncMode);
  $('#sync-hint').textContent = SYNC_HINTS[settings.syncMode] + (state.syncSourceNote ? ` ${state.syncSourceNote}` : '');
  saveSettings();
}
for (const b of document.querySelectorAll('[data-sync-mode]')) b.addEventListener('click', () => applySyncMode(b.dataset.syncMode));

async function describeSyncSource() {
  const file = state.videoFile;
  state.syncSourceNote = '';
  try {
    const has = await videoHasSubtitleTrack(file);
    if (file !== state.videoFile) return;
    state.syncSourceNote = has ? 'Video ini punya subtitle bawaan.' : 'Video ini tidak punya subtitle bawaan.';
  } catch (_) {
    // not readable: the sync will say why
  }
  applySyncMode(settings.syncMode);
}

function setSyncStatus(text) {
  const status = $('#sync-status');
  status.hidden = !text;
  status.textContent = text || '';
}

function cancelSync() {
  syncAbort?.abort();
  syncAbort = null;
  body.classList.remove('syncing');
  $('#sync-run').disabled = false;
}

async function runSync() {
  if (syncAbort) return;
  if (!state.videoFile) return toast('Buka videonya dulu.', true);
  if (state.cues.length === 0) return toast('Buka subtitle dulu.', true);
  const original = state.originalCues || state.cues;
  const controller = new AbortController();
  syncAbort = controller;
  body.classList.add('syncing');
  $('#sync-run').disabled = true;
  setSyncStatus('Menyiapkan…');
  toast('Menyinkronkan subtitle…');
  try {
    const reference = await referenceActivity(state.videoFile, settings.syncMode, {
      signal: controller.signal,
      onProgress: (fraction, label) => setSyncStatus(`${label}… ${Math.round(fraction * 100)}%`),
    });
    if (controller.signal.aborted) return;
    setSyncStatus('Mencocokkan baris…');
    await new Promise((resolve) => setTimeout(resolve, 30));
    const result = alignCues(original, reference.activity);
    const changed = result.blocks.some((b) => b.shiftMs !== 0);
    state.originalCues = original;
    applyOffset(0);
    setCues(result.cues);
    if (state.historyId) void updateEntry(state.historyId, { syncedCues: changed ? result.cues : null });
    $('#sync-undo').hidden = !changed;
    const source = reference.source === 'subtitle' ? 'subtitle bawaan video' : 'suara video';
    setSyncStatus(changed
      ? `Patokan: ${source}. ${describeBlocks(result.blocks, original)}`
      : `Patokan: ${source}. Subtitle sudah pas, tidak ada yang digeser.`);
    toast(changed ? 'Sinkron subtitle berhasil!' : 'Subtitle sudah pas dengan video.');
  } catch (error) {
    if (error.name === 'AbortError') return;
    setSyncStatus(error.message || 'Sinkron gagal.');
    toast(error.message || 'Sinkron gagal.', true);
  } finally {
    if (syncAbort === controller) cancelSync();
  }
}

function describeBlocks(blocks, cues) {
  const seconds = (ms) => `${ms > 0 ? '+' : '−'}${(Math.abs(ms) / 1000).toFixed(1).replace('.', ',')} dtk`;
  if (blocks.length === 1) return `Semua baris digeser ${seconds(blocks[0].shiftMs)}.`;
  const moved = blocks.filter((b) => b.shiftMs !== 0);
  const parts = moved.map((b) => `baris ${formatTime(cues[b.from].start / 1000)}–${formatTime(cues[b.to].end / 1000)} digeser ${seconds(b.shiftMs)}`);
  const text = parts.join('; ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${moved.length < blocks.length ? '; baris lain sudah pas' : ''}.`;
}

$('#sync-run').addEventListener('click', () => void runSync());
$('#sync-undo').addEventListener('click', () => {
  if (!state.originalCues) return;
  setCues(state.originalCues);
  state.originalCues = null;
  if (state.historyId) void updateEntry(state.historyId, { syncedCues: null });
  $('#sync-undo').hidden = true;
  setSyncStatus('Waktu asli subtitle dikembalikan.');
});
applySyncMode(settings.syncMode);

// Fullscreen: the whole page (so the dictionary popup stays visible), landscape on phones.
$('#close-button').addEventListener('click', () => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void goHome();
});

$('#fullscreen-button').addEventListener('click', async () => {
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  } else {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    await screen.orientation?.lock?.('landscape').catch(() => {});
  }
});
document.addEventListener('fullscreenchange', () => {
  const full = Boolean(document.fullscreenElement);
  body.classList.toggle('fullscreen', full);
  setIcon($('#fullscreen-button'), full ? 'compress' : 'expand');
  if (!full) screen.orientation?.unlock?.();
  updateSubtitles(true);
});

// The phone was turned: the line being said stays in view.
matchMedia('(orientation: portrait)').addEventListener('change', () => {
  setTimeout(() => updateSubtitles(true), 300);
});

// The panel shows the subtitle lines, or (from the floating button) the settings.
function showAdjust(on) {
  $('#tab-lines').hidden = on;
  $('#tab-adjust').hidden = !on;
  if (!on) updateSubtitles(true);
}
$('#adjust-close').addEventListener('click', () => showAdjust(false));

async function openAdjust() {
  showAdjust(true);
  if (!settings.panel) await togglePanel();
}

$('#adjust-button').addEventListener('click', () => showAdjust(true));
$('#panel-close').addEventListener('click', () => void togglePanel());
$('#gear-button').addEventListener('click', () => {
  if (settings.panel && !$('#tab-adjust').hidden) showAdjust(false);
  else void openAdjust();
});

async function openSearch() {
  showAdjust(false);
  $('#search-bar').hidden = false;
  if (!settings.panel) await togglePanel();
  $('#search').focus();
}
function closeSearch() {
  $('#search').blur();
  $('#search').value = '';
  $('#search-bar').hidden = true;
  for (const li of linesList.children) li.hidden = false;
  updateSubtitles(true);
}
$('#search-close').addEventListener('click', closeSearch);

// ---------------------------------------------------------------------------
// Mining: make an Anki card from a scene (picture + sentence + audio), Entei-style preview
// ---------------------------------------------------------------------------

const RANGE_STEP_MS = 250;
const sheet = $('#sheet-backdrop');
const preview = new Audio();
let sheetBusy = false;

const mine = {
  first: -1, // cues included (first..last)
  last: -1,
  startMs: 0,
  endMs: 0,
  picture: null,
  audio: null,
  audioUrl: null,
  pictureReady: null,
  recording: null, // promise of the audio being recorded
  waiting: false, // range changed, recording not started yet
  abort: null,
  audioContext: null,
  recordTimer: 0,
};

function closeSheet() {
  if (sheetBusy) return;
  sheet.hidden = true;
  mine.abort?.abort();
  clearTimeout(mine.recordTimer);
  preview.pause();
}
$('#sheet-close').addEventListener('click', closeSheet);
sheet.addEventListener('click', (event) => {
  if (event.target === sheet) closeSheet();
});

function choiceButton(title, description, recommended) {
  const button = document.createElement('button');
  button.className = 'choice' + (recommended ? ' recommended' : '');
  const strong = document.createElement('strong');
  strong.textContent = title;
  const span = document.createElement('span');
  span.textContent = description;
  button.append(strong, span);
  return button;
}

function setSheetStatus(text) {
  const status = $('#sheet-status');
  status.hidden = !text;
  status.textContent = text || '';
}

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 1:02.5 */
function formatMs(ms) {
  const tenths = Math.max(0, Math.round(ms / 100));
  return `${formatTime(Math.floor(tenths / 10))}.${tenths % 10}`;
}

function showRange() {
  $('#mine-start').textContent = formatMs(mine.startMs);
  $('#mine-end').textContent = formatMs(mine.endMs);
  $('[data-range="prev"]').disabled = mine.first <= 0;
  $('[data-range="next"]').disabled = mine.last >= state.cues.length - 1;
}

function openMiningSheet(index) {
  const cue = state.cues[index];
  if (!cue || sheetBusy) return;
  video.pause();
  if (!hasAnkiBridge()) {
    toast('Sambungan ke AnkiDroid tidak tersedia.', true);
    return;
  }
  // Made (or resumed) during the tap, so Android lets it play the clip for recording.
  mine.audioContext ??= new AudioContext();
  void mine.audioContext.resume();

  mine.first = mine.last = index;
  mine.startMs = cueStart(cue);
  mine.endMs = cueEnd(cue);
  $('#mine-sentence').value = cue.text;
  showRange();
  setSheetStatus('');
  sheet.hidden = false;

  mine.picture = null;
  mine.audio = null;
  mine.recording = null;
  mine.waiting = false;
  $('#mine-play').disabled = true;
  $('#mine-audio-status').textContent = '';
  $('#mine-picture').hidden = true;
  $('#mine-picture-status').hidden = false;
  $('#mine-picture-status').textContent = 'Mengambil gambar…';
  mine.pictureReady = capturePicture({ mainVideo: video, src: state.videoUrl, startMs: mine.startMs, endMs: mine.endMs })
    .then((blob) => {
      mine.picture = blob;
      const img = $('#mine-picture');
      if (img.src) URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(blob);
      img.hidden = false;
      $('#mine-picture-status').hidden = true;
    })
    .catch(() => {
      $('#mine-picture-status').textContent = 'Gambar gagal diambil.';
    });
  // One copy of the video at a time: record after the picture.
  mine.pictureReady.then(() => {
    if (!sheet.hidden) startRecording();
  });
  void showChoices();
}

function startRecording() {
  clearTimeout(mine.recordTimer);
  mine.waiting = false;
  mine.abort?.abort();
  const abort = new AbortController();
  mine.abort = abort;
  mine.audio = null;
  preview.pause();
  $('#mine-play').disabled = true;
  const status = $('#mine-audio-status');
  status.textContent = 'Merekam suara… 0%';
  mine.recording = recordClip({
    src: state.videoUrl,
    startMs: mine.startMs,
    endMs: mine.endMs,
    audioContext: mine.audioContext,
    signal: abort.signal,
    onProgress: (p) => {
      if (!abort.signal.aborted) status.textContent = `Merekam suara… ${Math.round(p * 100)}%`;
    },
  }).then(
    (wav) => {
      if (abort.signal.aborted) return null;
      mine.audio = wav;
      if (mine.audioUrl) URL.revokeObjectURL(mine.audioUrl);
      mine.audioUrl = URL.createObjectURL(wav);
      $('#mine-play').disabled = false;
      status.textContent = `Suara siap (${((mine.endMs - mine.startMs) / 1000).toFixed(1).replace('.', ',')} dtk)`;
      return wav;
    },
    (error) => {
      if (!abort.signal.aborted) status.textContent = `Suara gagal: ${error.message}`;
      return null;
    },
  );
}

/** After the range changes: record again once the user stops tapping. */
function recordSoon() {
  mine.abort?.abort();
  mine.audio = null;
  mine.waiting = true;
  $('#mine-play').disabled = true;
  $('#mine-audio-status').textContent = 'Menunggu…';
  clearTimeout(mine.recordTimer);
  mine.recordTimer = setTimeout(startRecording, 700);
}

for (const button of document.querySelectorAll('[data-range]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.range;
    if (action === 'prev' && mine.first > 0) mine.first -= 1;
    if (action === 'next' && mine.last < state.cues.length - 1) mine.last += 1;
    if (action === 'prev' || action === 'next') {
      const lines = state.cues.slice(mine.first, mine.last + 1);
      mine.startMs = cueStart(lines[0]);
      mine.endMs = Math.max(...lines.map(cueEnd));
      $('#mine-sentence').value = lines.map((cue) => cue.text).join('\n');
    }
    if (action === 'start-') mine.startMs = Math.max(0, mine.startMs - RANGE_STEP_MS);
    if (action === 'start+') mine.startMs = Math.min(mine.endMs - RANGE_STEP_MS, mine.startMs + RANGE_STEP_MS);
    if (action === 'end-') mine.endMs = Math.max(mine.startMs + RANGE_STEP_MS, mine.endMs - RANGE_STEP_MS);
    if (action === 'end+') mine.endMs += RANGE_STEP_MS;
    showRange();
    recordSoon();
  });
}

$('#mine-play').addEventListener('click', () => {
  if (!mine.audioUrl) return;
  preview.src = mine.audioUrl;
  void preview.play();
});

async function showChoices() {
  $('#sheet-choices').replaceChildren();
  $('#sheet-status').hidden = false;
  $('#sheet-status').textContent = 'Memeriksa kartu terakhir…';
  let last = null;
  try {
    last = await lastAddedNote();
  } catch (error) {
    setSheetStatus(`AnkiDroid: ${error.message}`);
    return;
  }
  setSheetStatus('');
  const choices = [];
  if (last) {
    const complete = choiceButton(
      `Lengkapi kartu terakhir: ${last.label.slice(0, 30)}`,
      last.hasPicture
        ? 'Kartu ini sudah punya gambar adegan; gambarnya akan diganti dan suaranya ditambah.'
        : 'Tambahkan gambar dan suara ini ke kartu yang baru saja kamu buat dari kamus.',
      !last.hasPicture,
    );
    complete.addEventListener('click', () => saveMined((media, sentence) => completeNote(last, media, sentence, state.videoName)));
    choices.push(complete);
  }
  const sentence = choiceButton(
    'Buat kartu kalimat baru',
    'Kalimat ini menjadi kartu baru, dengan gambar dan suaranya.',
    !last || last.hasPicture,
  );
  sentence.addEventListener('click', () => saveMined((media, text) => addSentenceNote(media, text, state.videoName)));
  choices.push(sentence);
  $('#sheet-choices').replaceChildren(...choices);
}

async function saveMined(save) {
  if (sheetBusy) return;
  // One line for the card (Japanese needs no space where the subtitle had a line break).
  const sentence = escapeHtml(
    $('#mine-sentence')
      .value.split('\n')
      .map((line) => line.trim())
      .join(''),
  );
  if (!sentence) {
    setSheetStatus('Kalimatnya masih kosong.');
    return;
  }
  sheetBusy = true;
  for (const b of document.querySelectorAll('.choice')) b.disabled = true;
  try {
    if (!mine.audio) {
      setSheetStatus('Menunggu suara selesai direkam…');
      if (mine.waiting) startRecording(); // the range was just changed: record now
      await mine.pictureReady; // recording starts after the picture
      await mine.recording;
    }
    if (!mine.audio && !mine.picture) throw new Error('Gambar dan suara belum ada.');
    setSheetStatus('Menyimpan ke AnkiDroid…');
    await save({ picture: mine.picture, audio: mine.audio }, sentence);
    sheetBusy = false;
    closeSheet();
    toast(mine.audio ? 'Kartu tersimpan di AnkiDroid ✓' : 'Kartu tersimpan (tanpa suara)');
  } catch (error) {
    sheetBusy = false;
    setSheetStatus(`Gagal: ${error.message}`);
    for (const b of document.querySelectorAll('.choice')) b.disabled = false;
  }
}

// ---------------------------------------------------------------------------

let toastTimer = 0;
function toast(text, isError = false) {
  const element = $('#toast');
  element.textContent = text;
  element.classList.toggle('error', isError);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (element.hidden = true), isError ? 4000 : 2500);
}

applySpeed(settings.speed);
applySubtitlesVisible(settings.subtitles);
applyPanel(settings.panel);
applySize(settings.size);
applySubtitleBackground(settings.subtitleBg);
applyOffset(0);
// Online (magnet link): plays while downloading; not added to the watch history.
setupOnline((file, url) => {
  loadVideo(file, url);
  setCues([]);
  toast('Diputar sambil diunduh. Pilih subtitle lewat ikon folder di atas.');
});
void renderHistory();

// ---------------------------------------------------------------------------
// Speed dial (start screen): the + button opens the ways to add a video.
// ---------------------------------------------------------------------------
function openMagnet() {
  $('#magnet-backdrop').hidden = false;
  setTimeout(() => $('#magnet-input').focus(), 60);
}
function closeMagnet() {
  $('#magnet-input').blur();
  $('#magnet-backdrop').hidden = true;
}
$('#magnet-close').addEventListener('click', closeMagnet);

// The phone's Back button (MainActivity.askPage): close what is open, else leave the video for
// the list. On the bare list it stays unhandled and the app goes to the book shelf.
window.addEventListener('animeapp-back', (event) => {
  if (!sheet.hidden) closeSheet();
  else if (!$('#magnet-backdrop').hidden) closeMagnet();
  else if ($('#history-menu')) closeHistoryMenu();
  else if (!$('#player').hidden && settings.panel && !$('#tab-adjust').hidden) showAdjust(false);
  else if (!$('#player').hidden && settings.panel && !$('#search-bar').hidden) closeSearch();
  else if (!$('#player').hidden) void goHome();
  else return;
  event.preventDefault();
});
$('#magnet-backdrop').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) closeMagnet();
});

// The floating button (native, see animeapp/dial.js): what it offers here.
const pickMedia = { label: 'Video dari HP', icon: ICONS.video, tap: true, run: () => $('#media-input').click() };
window.animeAppDial = {
  idle: () => !$('#player').hidden,
  watching: () => !$('#player').hidden,
  small: () => !$('#player').hidden, // beside the search field, when that is open
  nav: () => ($('#player').hidden ? undefined : false), // no bottom bar over a video
  // Without the subtitle panel the video's own buttons are at the bottom right.
  lift: () => (!$('#player').hidden && body.classList.contains('panel-closed') ? 76 : 0),
  actions() {
    if ($('#player').hidden) {
      return [
        // ttsu's Dictionary settings: the app opens them in the User tab.
        {
          label: 'Pengaturan Yomitan',
          icon: ICONS.books,
          run: () => {
            location.href = 'https://appassets.androidplatform.net/settings?tab=Dictionary';
          },
        },
        ...(hasTorrents() ? [{ label: 'Magnet link', icon: ICONS.magnet, run: openMagnet }] : []),
        pickMedia,
      ];
    }
    return [
      { label: 'Ganti subtitle', icon: ICONS.folderOpen, tap: true, run: () => $('#subtitle-input').click() },
      ...(state.cues.length ? [{ label: 'Cari subtitle', icon: ICONS.magnifyingGlass, run: () => void openSearch() }] : []),
      {
        label: settings.panel ? 'Sembunyikan daftar subtitle' : 'Tampilkan daftar subtitle',
        icon: ICONS.closedCaptioning,
        run: () => void togglePanel(),
      },
    ];
  },
};
