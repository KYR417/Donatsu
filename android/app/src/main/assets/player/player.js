// AnimeApp Player: local video + subtitle file, Yomitan lookups on the subtitles (the app
// injects yomitan-shim.js into this page), and Anki cards with the scene's picture and audio.
import { icon } from './icons.js';
import { cuesAt, formatTime, lastCueStartingBefore, parseSubtitles, readSubtitleText } from './subtitles.js';
import { addSentenceNote, captureLine, completeNote, hasAnkiBridge, lastAddedNote } from './mining.js';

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
  cues: [],
  shown: [], // indexes of the cues on screen
  offsetMs: 0,
  userScrolledAt: 0,
};

const settings = { size: 'm', speed: 1, subtitles: true, panel: true, ...loadSettings() };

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

async function openFiles(fileList) {
  const files = [...fileList];
  const subtitleFile = files.find((f) => SUBTITLE_EXTENSIONS.test(f.name));
  const videoFile = files.find((f) => f !== subtitleFile && !SUBTITLE_EXTENSIONS.test(f.name));
  if (videoFile) loadVideo(videoFile);
  if (subtitleFile) await loadSubtitles(subtitleFile);
  else if (videoFile) setCues([]);
  if (!videoFile && !state.videoUrl) toast('Pilih juga file videonya.', true);
}

function loadVideo(file) {
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.videoUrl = URL.createObjectURL(file);
  state.videoName = file.name.replace(/\.[^.]+$/, '');
  $('#media-name').textContent = file.name;
  document.title = file.name;
  video.src = state.videoUrl;
  video.playbackRate = settings.speed;
  $('#start').hidden = true;
  $('#player').hidden = false;
  showControls();
}

async function loadSubtitles(file) {
  try {
    const cues = parseSubtitles(await readSubtitleText(file), file.name);
    if (cues.length === 0) throw new Error('empty');
    setCues(cues);
    toast(`Subtitle dimuat: ${cues.length} baris`);
  } catch (_) {
    toast('File subtitle tidak bisa dibaca.', true);
  }
}

for (const input of [$('#media-input'), $('#subtitle-input'), $('#subtitle-input-2')]) {
  input.addEventListener('change', () => {
    if (input.files.length > 0) void openFiles(input.files);
    input.value = '';
  });
}
// Accept everything in the media picker: video/audio of any kind plus subtitle files.
$('#media-input').accept = 'video/*,audio/*,.mkv,.mp4,.webm,.m4v,.mov,.avi,.srt,.vtt,.ass,.ssa';

video.addEventListener('error', () => {
  toast('Video ini tidak bisa diputar (format tidak didukung).', true);
});

// ---------------------------------------------------------------------------
// Subtitles: overlay + list
// ---------------------------------------------------------------------------

function setCues(cues) {
  state.cues = cues;
  state.shown = [];
  linesList.replaceChildren(
    ...cues.map((cue, index) => {
      const li = document.createElement('li');
      li.className = 'line';
      li.dataset.index = String(index);

      const time = document.createElement('button');
      time.className = 'line-time';
      time.textContent = formatTime(cue.start / 1000);
      time.title = 'Putar dari baris ini';
      time.addEventListener('click', () => seekToCue(index, true));

      const text = document.createElement('div');
      text.className = 'line-text';
      text.textContent = cue.text;

      const mine = document.createElement('button');
      mine.className = 'icon-button';
      mine.title = 'Buat kartu dari baris ini';
      mine.append(icon('squarePlus'));
      mine.addEventListener('click', () => openMiningSheet(index));

      li.append(time, text, mine);
      return li;
    }),
  );
  $('#no-subtitles').hidden = cues.length > 0;
  $('#search').value = '';
  updateSubtitles(true);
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
  const first = shown[0];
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

/** The line to use for "this line": on screen now, else the one just before. */
function currentCueIndex() {
  if (state.shown.length > 0) return state.shown[0];
  return lastCueStartingBefore(state.cues, video.currentTime * 1000 - state.offsetMs);
}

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
  for (const frame of document.querySelectorAll('iframe')) {
    if (!/popup/i.test(frame.className)) continue;
    const style = getComputedStyle(frame);
    if (style.visibility !== 'hidden' && style.display !== 'none' && frame.offsetWidth > 0) return true;
  }
  return false;
}

$('#stage').addEventListener('click', (event) => {
  if (event.target.closest('.subtitle-text, .controls-layer')) return;
  if (dictionaryPopupOpen()) return;
  const controlsWereHidden = !body.classList.contains('controls-visible');
  if (!video.paused && controlsWereHidden) {
    showControls(); // first tap while playing: just show the controls
    return;
  }
  togglePlay();
});
// Touching subtitle text (to look up a word) pauses the video, so the line stays on screen.
document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.target.closest?.('.subtitle-text, .line-text') && !video.paused) video.pause();
  },
  { capture: true },
);
$('#stage').addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') showControls();
});

$('#play-button').addEventListener('click', togglePlay);
video.addEventListener('play', () => {
  setIcon($('#play-button'), 'pause');
  showControls();
});
video.addEventListener('pause', () => {
  setIcon($('#play-button'), 'play');
  showControls();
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
}
video.addEventListener('timeupdate', updateTime);
video.addEventListener('loadedmetadata', updateTime);

// Smooth subtitle timing (timeupdate fires only ~4 times a second).
function frame() {
  if (state.cues.length > 0) updateSubtitles();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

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
$('#panel-button').addEventListener('click', () => applyPanel(!settings.panel));

function applySize(size) {
  settings.size = size;
  body.classList.remove('size-s', 'size-m', 'size-l');
  body.classList.add(`size-${size}`);
  for (const b of document.querySelectorAll('[data-size]')) b.classList.toggle('selected', b.dataset.size === size);
  saveSettings();
}
for (const b of document.querySelectorAll('[data-size]')) b.addEventListener('click', () => applySize(b.dataset.size));

function applyOffset(ms) {
  state.offsetMs = Math.round(ms);
  const seconds = (state.offsetMs / 1000).toFixed(1).replace('.', ',');
  $('#offset-value').textContent = `${state.offsetMs > 0 ? '+' : ''}${seconds} dtk`;
  updateSubtitles(true);
}
for (const b of document.querySelectorAll('[data-offset]')) {
  b.addEventListener('click', () => applyOffset(state.offsetMs + Number(b.dataset.offset)));
}
$('#offset-reset').addEventListener('click', () => applyOffset(0));

// Fullscreen: the whole page (so the dictionary popup stays visible), landscape on phones.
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

// Tabs in the panel.
for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t === tab);
    $('#tab-lines').hidden = tab.dataset.tab !== 'lines';
    $('#tab-adjust').hidden = tab.dataset.tab !== 'adjust';
    if (tab.dataset.tab === 'lines') updateSubtitles(true);
  });
}

// ---------------------------------------------------------------------------
// Mining: make an Anki card from a subtitle line
// ---------------------------------------------------------------------------

const sheet = $('#sheet-backdrop');
let sheetBusy = false;

function closeSheet() {
  if (sheetBusy) return;
  sheet.hidden = true;
}
$('#sheet-close').addEventListener('click', closeSheet);
sheet.addEventListener('click', (event) => {
  if (event.target === sheet) closeSheet();
});

$('#mine-button').addEventListener('click', () => {
  const index = currentCueIndex();
  if (index < 0) {
    toast('Belum ada baris subtitle di sini.', true);
    return;
  }
  openMiningSheet(index);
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

async function openMiningSheet(index) {
  const cue = state.cues[index];
  if (!cue || sheetBusy) return;
  video.pause();
  if (!hasAnkiBridge()) {
    toast('Sambungan ke AnkiDroid tidak tersedia.', true);
    return;
  }
  $('#sheet-line').textContent = cue.text;
  $('#sheet-choices').replaceChildren();
  setSheetStatus('Memeriksa kartu terakhir…');
  sheet.hidden = false;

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
        : 'Tambahkan gambar adegan dan suara baris ini ke kartu yang baru saja kamu buat dari kamus.',
      !last.hasPicture,
    );
    complete.addEventListener('click', () => runMining(cue, (media) => completeNote(last, media, cue.text, state.videoName)));
    choices.push(complete);
  }
  const sentence = choiceButton(
    'Buat kartu kalimat baru',
    'Baris ini menjadi kartu baru (kalimat, gambar adegan, dan suara).',
    !last || last.hasPicture,
  );
  sentence.addEventListener('click', () => runMining(cue, (media) => addSentenceNote(media, cue.text, state.videoName)));
  choices.push(sentence);
  $('#sheet-choices').replaceChildren(...choices);
}

async function runMining(cue, save) {
  if (sheetBusy) return;
  sheetBusy = true;
  // Made during the tap, so Android lets it start.
  const audioContext = new AudioContext();
  for (const b of document.querySelectorAll('.choice')) b.disabled = true;
  try {
    const media = await captureLine({
      mainVideo: video,
      src: state.videoUrl,
      startMs: cueStart(cue),
      endMs: cueEnd(cue),
      audioContext,
      onStep: (step, progress) => {
        if (step === 'picture') setSheetStatus('Mengambil gambar adegan…');
        else setSheetStatus(`Merekam suara… ${Math.round((progress || 0) * 100)}%`);
      },
    });
    setSheetStatus('Menyimpan ke AnkiDroid…');
    await save(media);
    sheetBusy = false;
    closeSheet();
    toast('Kartu tersimpan di AnkiDroid ✓');
  } catch (error) {
    sheetBusy = false;
    setSheetStatus(`Gagal: ${error.message}`);
    for (const b of document.querySelectorAll('.choice')) b.disabled = false;
  } finally {
    audioContext.close().catch(() => {});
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
applyOffset(0);
