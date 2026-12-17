// AnimeApp Player: local video + subtitle file, Yomitan lookups on the subtitles (the app
// injects yomitan-shim.js into this page), and Anki cards with the scene's picture and audio.
import { ICONS, icon } from './icons.js';
import { cuesAt, formatTime, lastCueStartingBefore, parseSubtitles, readSubtitleText } from './subtitles.js';
import { syncCues, videoHasSubtitleTrack } from './sync.js';
import {
  getEntry,
  hasLibrary,
  isAvailable,
  isTorrent,
  isComplete,
  listHistory,
  mediaUrl,
  pickedUri,
  removeEntry,
  saveEntry,
  StoredFile,
  scene,
  thumbnail,
  torrentVideo,
  trimHistory,
  updateEntry,
  wantTorrentVideos,
} from './library.js';
import { addWatched } from './days.js';
import { episodePicker, hasTorrents, megabytes, rememberTorrents, renderOnline, resetSheet, setupOnline } from './torrent.js';
import {
  continuePicture,
  chooseLogo,
  chooseSeries,
  groupHistory,
  identifyHistory,
  inOrder,
  isFinished,
  isStarted,
  keepMatches,
  matchTitles,
  nextEpisode,
  onlineInfoEnabled,
  parseVideoName,
  pictureUrl,
  searchAnime,
  seriesFacts,
  seriesSubtitle,
  seriesTitle,
  setOnlineInfo,
  trimLogo,
} from './collections.js';
import {
  addSentenceNote,
  AUDIO_PAD_AFTER,
  AUDIO_PAD_BEFORE,
  capturePicture,
  completeNote,
  cutWav,
  hasAnkiBridge,
  lastAddedNote,
  recordStretch,
} from './mining.js';
import { stepSlider } from './steps.js';
import { downloadFile, filesOf, hasJimaku, hasKey, removeKey, searchById, searchByTitle, setupKeyForm } from './jimaku.js';
import {
  addVideos,
  canPickFolder,
  describeLater,
  folderWorks,
  freeSpace,
  OTHER_ARCHIVE,
  pickFolder,
  scanArchive,
  stopUnpacking,
  titlesOf,
  unpack,
  ZIP,
} from './import.js';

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
  collections: [], // anime collections on the start screen (collections.js)
  groupOf: new Map(), // history entry id -> its collection
  seriesOpen: null, // AniList id of the anime page shown, if any
  syncSourceNote: '',
  cues: [],
  originalCues: null, // the cues as loaded, while a sync is applied
  shown: [], // indexes of the cues on screen
  offsetMs: 0,
  userScrolledAt: 0,
};

const settings = { size: 26, subtitleBg: 'dark', speed: 1, subtitles: true, panel: true, panelFull: false, syncMode: 'auto', ...loadSettings() };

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
  // Several videos, or a zip: they all go into the list (nothing starts playing).
  const videos = files.filter((f) => !SUBTITLE_EXTENSIONS.test(f.name) && !ZIP.test(f.name) && !OTHER_ARCHIVE.test(f.name));
  if (videos.length > 1 || files.some((f) => ZIP.test(f.name) || OTHER_ARCHIVE.test(f.name))) {
    await importPicked(files);
    return;
  }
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
  const entry = existing || { id: uri, uri, position: 0, duration: 0, subtitle: null, syncedCues: null, offsetMs: 0, thumbnail: null, addedAt: Date.now() };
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

// ---------------------------------------------------------------------------
// Adding many videos at once (import.js): several files, a folder, a zip
// ---------------------------------------------------------------------------

const stem = (name) => name.replace(/\.[^.]+$/, '');
const emptyFind = () => ({ videos: [], subtitles: [], packed: [], skipped: [] });

/** Sorts what a folder or zip scan found. */
function sortFound(items, found, target) {
  for (const item of items) {
    item.target = target; // where its copy goes, if it has to be unpacked
    if (item.kind === 'video') (item.packed ? found.packed : found.videos).push(item);
    else if (item.kind === 'subtitle') found.subtitles.push(item);
    else found.skipped.push(item.name);
  }
}

async function importPicked(files) {
  const found = emptyFind();
  let folder = '';
  for (const file of files) {
    if (SUBTITLE_EXTENSIONS.test(file.name)) {
      found.subtitles.push({ name: file.name, file });
      continue;
    }
    const uri = pickedUri(file);
    if (OTHER_ARCHIVE.test(file.name) || !uri) {
      found.skipped.push(file.name);
    } else if (ZIP.test(file.name)) {
      folder ||= stem(file.name);
      showImport({ title: 'Membuka zip…' });
      const answer = await scanArchive(uri).catch(() => ({ error: 'zip' }));
      if (answer.error) found.skipped.push(file.name);
      else sortFound(answer.items || [], found, stem(file.name));
    } else {
      found.videos.push({ uri, name: file.name, size: file.size, type: file.type });
    }
  }
  await finishImport(found, folder || 'Video');
}

async function importFolder() {
  let answer;
  try {
    answer = await pickFolder();
  } catch (_) {
    answer = { error: 'picker' };
  }
  if (answer.cancelled) return;
  if (answer.error) {
    toast('Folder ini tidak bisa dibaca.', true);
    return;
  }
  const found = emptyFind();
  sortFound(answer.items || [], found, answer.name || 'Video');
  await finishImport(found, answer.name || 'Video', answer.tree || '');
}

/** `tree`: set for a picked folder, whose videos all become one anime. */
async function finishImport(found, folder, tree = null) {
  let cancelled = false;
  if (found.packed.length) {
    const unpacked = await askUnpack(found.packed, folder);
    if (unpacked) found.videos.push(...unpacked);
    else cancelled = true;
  }
  hideImport();
  const archives = found.skipped.filter((name) => OTHER_ARCHIVE.test(name)).length;
  if (!found.videos.length && cancelled && !archives) return;
  if (!found.videos.length) {
    toast(archives ? 'File RAR / 7z belum bisa dibuka. Ekstrak dulu, lalu pilih foldernya.' : 'Tidak ada video yang bisa ditambahkan.', true);
    return;
  }
  const works = tree !== null ? folderWorks(tree, folder, found.videos) : null;
  let names = 'info';
  let matches = null;
  if (found.videos.length > 1) {
    const choice = await askNames(found.videos, works);
    if (!choice) return;
    ({ names, matches } = choice);
  }
  if (matches?.size) {
    showImport({ title: 'Menyimpan info anime…' });
    await keepMatches(matches).catch(() => {});
  }
  const added = await addVideos(found.videos, found.subtitles, { works, names });
  await renderHistory();
  hideImport();
  // Everything in one collection: show its page right away.
  const groups = new Set(found.videos.map((video) => state.groupOf.get(video.uri)?.group));
  const [group] = groups;
  if (groups.size === 1 && group && found.videos.length > 1) openSeries(group.id);
  if (archives && added) toast(`${added} video ditambahkan. File RAR / 7z dilewati: ekstrak dulu.`, true);
  else if (archives) toast('File RAR / 7z belum bisa dibuka. Ekstrak dulu, lalu pilih foldernya.', true);
  else toast(added ? `${added} video ditambahkan` : 'Video ini sudah ada di daftar.');
}

/**
 * "Info anime or file names?" for the picked videos. While it is asked, their titles are looked up,
 * so the first choice already shows which anime it will be.
 * Resolves to { names: 'info' | 'file', matches }, or null when cancelled.
 */
function askNames(videos, works) {
  const titles = titlesOf(videos, works);
  const foundLine = $('#names-found');
  const factsLine = $('#names-facts');
  const covers = $('#names-covers');
  const blank = () => {
    const box = document.createElement('span');
    box.className = 'names-blank';
    box.append(icon('magnifyingGlass'));
    return box;
  };
  $('#names-title').textContent = `${videos.length} video siap ditambahkan`;
  $('#names-example').textContent = videos[0].name;
  $('#names-file-icon').replaceChildren(icon('film'));
  covers.replaceChildren(blank());
  foundLine.textContent = 'Mencari di AniList…';
  factsLine.textContent = '';

  let open = true;
  let matches = new Map();
  const show = (found) => {
    if (!open) return;
    matches = new Map(found);
    const anime = new Map();
    for (const match of found.values()) {
      const item = match?.kept || match?.media;
      if (item) anime.set(item.id, { title: seriesTitle(item), facts: seriesFacts({ ...item, year: item.year || item.seasonYear }), cover: match.kept ? pictureUrl(item.cover) : item.coverImage?.large });
    }
    const list = [...anime.values()];
    if (!list.length) return;
    foundLine.textContent = list.map((item) => item.title).join('、');
    foundLine.lang = 'ja';
    foundLine.translate = false;
    factsLine.textContent = list.length === 1 ? list[0].facts : `${list.length} judul dalam satu koleksi`;
    if (list.length > 1 && !works) factsLine.textContent = `${list.length} judul`;
    covers.replaceChildren(...list.slice(0, 3).map((item) => {
      const img = document.createElement('img');
      img.src = item.cover || '';
      img.alt = '';
      return img;
    }));
  };
  foundLine.removeAttribute('lang');
  foundLine.translate = true;
  if (navigator.onLine === false) {
    foundLine.textContent = 'Sedang offline. Infonya dicari nanti saat ada internet.';
  } else {
    matchTitles(titles, show, () => !open)
      .then((found) => {
        if (open && ![...found.values()].some(Boolean)) foundLine.textContent = 'Tidak ditemukan. Bisa dicari sendiri nanti dari menu ⋮.';
      })
      .catch(() => {
        if (open) foundLine.textContent = 'AniList belum bisa dihubungi. Infonya dicari nanti.';
      });
  }

  $('#names-backdrop').hidden = false;
  return new Promise((resolve) => {
    const done = (answer) => {
      open = false;
      $('#names-backdrop').hidden = true;
      resolve(answer);
    };
    $('#names-info').onclick = () => {
      // Choosing it means the info may be fetched, also when that was switched off before.
      if (!onlineInfoEnabled()) setOnlineInfo(true);
      done({ names: 'info', matches });
    };
    $('#names-file').onclick = () => done({ names: 'file', matches: null });
    $('#names-cancel').onclick = () => done(null);
  });
}

/** A yes / no question in the import sheet. */
function confirmSheet(title, text, go) {
  showImport({ title, text, go });
  return new Promise((resolve) => {
    const done = (answer) => {
      hideImport();
      resolve(answer);
    };
    $('#import-cancel').onclick = () => done(false);
    $('#import-go').onclick = () => done(true);
  });
}

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** Compressed videos in a zip are copied out first (to play them, the app must jump around in them). */
function askUnpack(packed, folder) {
  const total = packed.reduce((sum, item) => sum + Math.max(0, item.size), 0);
  const free = freeSpace();
  const tooBig = free >= 0 && free < total + 200 * 1024 ** 2;
  showImport({
    title: 'Salin video dari zip?',
    text: 'Video di dalam zip ini dikompres. Supaya bisa diputar, videonya disalin keluar dulu ke folder Movies/Donatsu. Zip-nya boleh dihapus setelah itu.',
    detail: free >= 0 ? `Perlu ${formatBytes(total)} · ruang kosong ${formatBytes(free)}` : `Perlu ${formatBytes(total)}`,
    go: tooBig ? null : 'Salin',
    warn: tooBig,
  });
  return new Promise((resolve) => {
    let copying = false;
    $('#import-cancel').onclick = () => {
      if (copying) stopUnpacking();
      else resolve(null);
    };
    $('#import-go').onclick = async () => {
      copying = true;
      showImport({ title: 'Menyalin video…', detail: '0%', bar: 0 });
      const answer = await unpack(packed, folder, (done, all) => {
        const share = all ? done / all : 0;
        showImport({ title: 'Menyalin video…', detail: `${Math.floor(share * 100)}%`, bar: share });
      });
      if (answer.error === 'space') toast('Ruang HP penuh. Sebagian video tidak tersalin.', true);
      else if (answer.error) toast('Video di zip tidak bisa disalin.', true);
      resolve((answer.items || []).map(({ uri, name, size }) => ({ uri, name, size, folder: packed.find((item) => item.name === name)?.folder })));
    };
  });
}

/** The sheet while adding: a question with buttons, or progress (bar 0..1). */
function showImport({ title, text = '', detail = '', go = null, bar = null, warn = false }) {
  $('#import-backdrop').hidden = false;
  $('#import-title').textContent = title;
  $('#import-text').textContent = text;
  $('#import-text').hidden = !text;
  $('#import-detail').textContent = detail;
  $('#import-detail').hidden = !detail;
  $('#import-detail').classList.toggle('warn', warn);
  $('#import-bar').hidden = bar === null;
  if (bar !== null) $('#import-bar').style.setProperty('--done', `${Math.round(bar * 1000) / 10}%`);
  $('#import-go').hidden = !go;
  if (go) $('#import-go').textContent = go;
  // Cancel while asking or copying; nothing to press while a zip is being read.
  $('#import-cancel').hidden = !go && bar === null && !warn;
}
function hideImport() {
  $('#import-backdrop').hidden = true;
}
const importOpen = () => !$('#import-backdrop').hidden;

/** A video got its picture / length (describeLater): redraw just that row. */
function redrawEntry(entry) {
  for (const row of document.querySelectorAll('li.history-item')) {
    if (row.dataset.id !== entry.id) continue;
    const known = state.groupOf.get(entry.id)?.entries.find((e) => e.id === entry.id);
    row.replaceWith(historyItem({ ...known, ...entry }, Boolean(row.closest('#series-page'))));
  }
}

/** A video from a magnet link that is not complete: asks for it, and waits until it can be played. */
let opening = null;
async function startDownload(entry) {
  opening = entry.id;
  wantTorrentVideos([entry.uri]);
  const until = Date.now() + 60_000;
  for (let first = true; !torrentVideo(entry.uri)?.url; first = false) {
    if (first) {
      toast('Menyiapkan unduhan…');
      renderOnline();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Another video opened meanwhile, or deleted.
    if (opening !== entry.id || !isAvailable(entry.uri)) return false;
    if (Date.now() > until) {
      toast('Unduhan belum bisa dimulai. Periksa internet.', true);
      return false;
    }
  }
  if (opening !== entry.id) return false;
  toast('Diputar sambil diunduh.');
  return true;
}

/** "86 · アンダーテイカー" for a video whose anime is known, else ''. */
function namedVideo(id) {
  const part = state.groupOf?.get(id);
  const entry = part?.entries.find((one) => one.id === id);
  if (!entry || part.series.local || entry.names === 'file' || entry.view?.plain) return '';
  return [...new Set([seriesTitle(part.series), entryTitle(entry)])].join(' · ');
}
/** The same for several: the name of their anime. */
function namedVideos(uris) {
  if (uris.length === 1) return namedVideo(uris[0]);
  const series = uris.map((uri) => state.groupOf?.get(uri)?.series).find((one) => one && !one.local);
  return series ? seriesTitle(series) : '';
}

async function openFromHistory(id) {
  const entry = await getEntry(id);
  if (!entry) return;
  if (!isAvailable(entry.uri)) {
    toast('Video ini tidak ditemukan lagi (dipindah atau dihapus). Pilih ulang filenya.', true);
    return;
  }
  if (!isComplete(entry.uri) && !(await startDownload(entry))) return;
  loadVideo(new StoredFile(entry), mediaUrl(entry.uri));
  state.historyId = entry.id;
  $('#media-name').textContent = namedVideo(entry.id) || state.videoName;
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
    if (picture) {
      changes.thumbnail = picture;
      changes.scene = scene(video);
    }
  }
  return updateEntry(id, changes).catch(() => {});
}
video.addEventListener('timeupdate', () => {
  if (Date.now() - lastProgressSave > 5000) saveProgress();
});
video.addEventListener('pause', () => saveProgress(true));

// How long was watched each day, for the Home tab: real time, so a faster speed counts less.
let watchedAt = 0;
video.addEventListener('timeupdate', () => {
  const now = Date.now();
  const seconds = (now - watchedAt) / 1000;
  watchedAt = now;
  if (!video.paused && seconds < 2) addWatched(seconds);
});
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

const videoTitle = (entry) => entry.name.replace(/\.[^.]+$/, '');

async function renderHistory() {
  const section = $('#history');
  if (!hasLibrary()) return;
  await rememberTorrents().catch(() => {});
  const entries = await listHistory().catch(() => []);
  section.hidden = entries.length === 0;
  const online = renderOnline();
  body.classList.toggle('has-history', entries.length > 0 || online);
  const { collections, single } = await groupHistory(entries).catch(() => ({ collections: [], single: entries }));
  state.collections = collections;
  state.groupOf = new Map(
    collections.flatMap((group) => group.parts.flatMap((part) => part.entries.map((entry) => [entry.id, { ...part, group }]))),
  );
  if (online) renderOnline(); // again, now that the names are known
  renderHero(entries);
  $('#collections').hidden = collections.length === 0;
  $('#collection-list').replaceChildren(...collections.slice(0, ROW_ANIME).map(collectionCard));
  $('#all-anime').hidden = collections.length === 0;
  $('#anime-grid').replaceChildren(...collections.map(animeCard));
  $('#collection-list').classList.toggle('one', collections.length === 1);
  $('#single-title').hidden = collections.length === 0 || single.length === 0;
  $('#history-list').replaceChildren(...single.map((entry) => historyItem(entry)));
  renderSeriesPage();
  // Videos added without watching them: their picture and length, one by one.
  describeLater(entries, { busy: () => !$('#player').hidden, changed: redrawEntry });
  // Titles not looked up yet: ask AniList in the background, then draw again.
  void identifyHistory(entries).then((found) => {
    if (found) void renderHistory();
  });
}
window.addEventListener('online', () => void renderHistory());
window.addEventListener('storage', (event) => {
  if (event.key === 'animeapp.player.anilist' && onlineInfoEnabled()) void renderHistory();
});

/** "Lanjutkan menonton": the newest video that was stopped halfway. */
function renderHero(entries) {
  const hero = $('#hero');
  const entry = entries.find((e) => e.duration && e.position >= 5 && e.position < e.duration - 10);
  hero.hidden = !entry;
  if (!entry) {
    hero.replaceChildren();
    return;
  }
  const series = state.groupOf.get(entry.id)?.series;
  const card = document.createElement('button');
  card.className = 'hero-card';
  card.dataset.id = entry.id;
  if (series?.color) card.style.setProperty('--tint', series.color);

  const backdrop = document.createElement('div');
  backdrop.className = 'hero-backdrop';
  const picture = continuePicture(entry, series);
  if (picture) {
    const img = document.createElement('img');
    img.src = picture;
    img.alt = '';
    backdrop.append(img);
  }

  const title = document.createElement('div');
  title.className = 'hero-title';
  drawTitle(title, series ? seriesTitle(series) : videoTitle(entry), series && state.groupOf.get(entry.id).logo);
  const detail = document.createElement('div');
  detail.className = 'hero-detail';
  const minutes = Math.max(1, Math.round((entry.duration - entry.position) / 60));
  detail.textContent = series && entry.episode !== null && entry.episode !== undefined
    ? `Episode ${entry.episode} · ${minutes} menit tersisa`
    : `${minutes} menit tersisa`;

  const row = document.createElement('div');
  row.className = 'hero-row';
  const bar = document.createElement('div');
  bar.className = 'hero-progress';
  bar.style.setProperty('--done', `${Math.max(2, Math.round((entry.position / entry.duration) * 100))}%`);
  const play = document.createElement('span');
  play.className = 'hero-play';
  play.append(icon('play'), document.createTextNode('Lanjutkan'));
  row.append(bar, play);

  const text = document.createElement('div');
  text.className = 'hero-text';
  text.append(title, detail, row);
  card.append(backdrop, text);
  card.addEventListener('click', () => void openFromHistory(entry.id));
  hero.replaceChildren(card);
}

/** A folder not (yet) known on AniList shows a picture of one of its videos instead. */
const localStill = (series, entries) => (series.local ? entries.find((entry) => entry.thumbnail)?.thumbnail || '' : '');

/** How many anime the "Koleksi" row has, newest first; the grid below it has them all. */
const ROW_ANIME = 7;

/** One anime in the "Koleksi" row: its banner behind, poster and details in front. */
function collectionCard(group) {
  const { series, entries } = group;
  const known = group.parts.filter((part) => !part.series.local);
  const li = document.createElement('li');
  const card = document.createElement('button');
  card.className = 'collection-card';
  card.dataset.series = group.id;
  if (series.color) card.style.setProperty('--tint', series.color);
  const backdrop = document.createElement('div');
  backdrop.className = 'collection-backdrop';
  const banner = pictureUrl(series.banner || series.cover) || localStill(series, entries);
  if (banner) {
    const img = document.createElement('img');
    img.src = banner;
    img.alt = '';
    backdrop.append(img);
  }
  const cover = document.createElement('div');
  cover.className = 'collection-cover';
  if (series.cover) {
    const img = document.createElement('img');
    img.src = pictureUrl(series.cover);
    img.alt = '';
    cover.append(img);
  } else {
    cover.append(icon('film'));
  }
  const info = document.createElement('div');
  info.className = 'collection-info';
  const title = document.createElement('div');
  title.className = 'collection-title';
  drawTitle(title, group.name, group.logo);
  const sub = document.createElement('div');
  sub.className = 'collection-sub';
  sub.textContent = known.length > 1 ? known.map((part) => seriesTitle(part.series)).join('、') : seriesSubtitle(series);
  sub.hidden = !sub.textContent;
  const count = document.createElement('div');
  count.className = 'collection-sub';
  count.textContent = `${entries.length} video di HP`;
  const chip = document.createElement('span');
  chip.className = 'chip';
  chip.textContent = known.length > 1 ? `${known.length} judul` : seriesFacts(series);
  chip.hidden = !chip.textContent;
  info.append(title, sub, count, chip);
  card.append(backdrop, cover, info);
  card.addEventListener('click', () => openSeries(group.id));
  li.append(card, groupMenuButton(group));
  return li;
}

/** One anime in the grid: its poster, and its name below. */
function animeCard(group) {
  const { series, entries } = group;
  const li = document.createElement('li');
  const card = document.createElement('button');
  card.className = 'anime-card';
  const cover = document.createElement('div');
  cover.className = 'anime-cover';
  const picture = pictureUrl(series.cover) || localStill(series, entries);
  if (picture) {
    const img = document.createElement('img');
    img.src = picture;
    img.alt = '';
    cover.append(img);
  } else {
    cover.append(icon('film'));
  }
  const name = document.createElement('div');
  name.className = 'anime-name';
  name.translate = false;
  name.textContent = group.name;
  const count = document.createElement('div');
  count.className = 'anime-count';
  count.textContent = `${entries.length} video di HP`;
  card.append(cover, name, count);
  card.addEventListener('click', () => openSeries(group.id));
  li.append(card, groupMenuButton(group));
  return li;
}

function groupMenuButton(group) {
  const more = document.createElement('button');
  more.className = 'icon-button collection-more';
  more.title = 'Pilihan lain';
  more.append(icon('ellipsisVertical'));
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    openMenu(more, [...moreEpisodes(group), ['xmark', 'Hapus semua dari riwayat', () => removeGroup(group)]]);
  });
  return more;
}

// ---- One anime's page -------------------------------------------------------

let scrollBeforeSeries = 0;
function openSeries(id) {
  scrollBeforeSeries = $('#start').scrollTop;
  state.seriesOpen = id;
  state.partOpen = null;
  renderSeriesPage();
  $('#start').scrollTop = 0;
}
function closeSeries() {
  state.seriesOpen = null;
  renderSeriesPage();
  $('#start').scrollTop = scrollBeforeSeries;
}

/** Removes a whole collection from the history, after asking. Only downloads leave the phone. */
async function removeGroup(group) {
  const downloads = group.entries.filter((entry) => isTorrent(entry.uri)).length;
  const yes = await confirmSheet(
    'Hapus semua dari riwayat?',
    downloads
      ? `${group.entries.length} video di grup ini dihapus dari riwayat, termasuk posisi tontonnya. ${downloads} video dari magnet link ikut terhapus dari HP.`
      : `${group.entries.length} video di grup ini dihapus dari riwayat, termasuk posisi tontonnya. File videonya di HP tetap ada.`,
    'Hapus',
  );
  if (!yes) return;
  for (const entry of group.entries) await removeEntry(entry.id, 'group');
  if (state.seriesOpen === group.id) closeSeries();
  toast(`${group.entries.length} video dihapus dari riwayat`);
  await renderHistory();
}

/** Shows a collection by its file names, or (`info`) with its anime info again. */
async function setNames(entries, names) {
  for (const entry of entries) await updateEntry(entry.id, { names });
  state.partOpen = null;
  await renderHistory();
}

/** Fills `box` with the title: as its logo when there is one, else as text. */
function drawTitle(box, text, logo) {
  if (!logo) {
    box.textContent = text;
    return;
  }
  const img = document.createElement('img');
  img.className = 'title-logo';
  img.src = pictureUrl(logo);
  img.alt = text;
  box.classList.add('with-logo');
  box.replaceChildren(img);
}

/** "Pilih gambar judul": a picture from the phone as this collection's title. */
let logoGroup = null;
$('#logo-input').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file || !logoGroup) return;
  const logo = await trimLogo(file);
  const uri = pickedUri(file);
  if (uri) window.AnimeAppMedia?.forget(uri); // a copy is kept, the file itself is not needed again
  if (!logo) {
    toast('File ini bukan gambar.', true);
    return;
  }
  await chooseLogo(logoGroup, { logo, off: false });
  await renderHistory();
});
function logoMenu(group) {
  const items = [
    ['image', 'Pilih gambar judul', () => {
      logoGroup = group.id;
      $('#logo-input').click();
    }],
  ];
  if (group.hasLogo) {
    items.push(['textT', group.logoOff ? 'Pakai gambar judul' : 'Pakai judul tulisan', async () => {
      await chooseLogo(group.id, { off: !group.logoOff });
      await renderHistory();
    }]);
  }
  return items;
}

const entryTitle = (entry) => {
  if (entry.view?.title) return entry.view.title;
  const episode = entry.view?.episode ?? entry.episode;
  return entry.names === 'file' || entry.view?.plain || episode === null || episode === undefined ? videoTitle(entry) : `Episode ${episode}`;
};

/** A <div> whose pieces are separate texts (so that each is translated by itself), with " · " between. */
function factLine(className, pieces) {
  const line = document.createElement('div');
  line.className = className;
  pieces.filter(Boolean).forEach((piece, index) => {
    if (index) line.append(' · ');
    const span = document.createElement('span');
    span.textContent = piece;
    line.append(span);
  });
  return line;
}
const episodeFacts = (entry) =>
  factLine('history-detail', [
    entry.view?.airdate,
    entry.duration ? `${Math.max(1, Math.round(entry.duration / 60))} menit` : '',
  ]);

const SOURCES = {
  ORIGINAL: 'Cerita asli', MANGA: 'Manga', LIGHT_NOVEL: 'Light novel', VISUAL_NOVEL: 'Visual novel',
  VIDEO_GAME: 'Game', NOVEL: 'Novel', WEB_NOVEL: 'Web novel', DOUJINSHI: 'Doujinshi', ANIME: 'Anime',
};

function pill(iconName, text, className, action) {
  const button = document.createElement('button');
  button.className = className;
  const label = document.createElement('span');
  label.textContent = text;
  button.append(icon(iconName), label);
  button.addEventListener('click', action);
  return button;
}

/** The "⋮" menu of a collection's page. */
const moreEpisodes = (group) => {
  const pick = episodePicker(group.entries.map((entry) => entry.uri));
  return pick ? [['magnet', 'Pilih episode lain', pick]] : [];
};
function seriesMenu(group, { series, entries }) {
  const keys = [...new Set(entries.map((entry) => entry.seriesKey))];
  const byFile = entries.every((entry) => entry.names === 'file');
  return [
    ['magnifyingGlass', series.local ? 'Cari info anime' : 'Bukan anime ini? Cari lagi', () => openSeriesSearch(keys, entries[0])],
    byFile
      ? ['film', 'Pakai info anime', () => setNames(group.entries, undefined)]
      : ['film', 'Pakai nama file', () => setNames(group.entries, 'file')],
    ...logoMenu(group),
    ...moreEpisodes(group),
    ['xmark', 'Hapus semua dari riwayat', () => removeGroup(group)],
  ];
}

let playButtonSeen = null;
function renderSeriesPage() {
  const page = $('#series-page');
  playButtonSeen?.disconnect();
  let group = state.collections?.find((g) => g.id === state.seriesOpen);
  // Its id changes when the anime was chosen again: follow its videos.
  if (!group && state.seriesOpen !== null) group = state.groupOf?.get(state.seriesEntry)?.group;
  state.seriesOpen = group ? group.id : null;
  state.seriesEntry = group ? group.entries[0].id : null;
  body.classList.toggle('series-open', Boolean(group));
  page.hidden = !group;
  if (!group) {
    page.replaceChildren();
    return;
  }
  // The season chosen, else the one watched last, else the first.
  const watched = group.entries.find((entry) => isStarted(entry) || isFinished(entry));
  const part =
    group.parts.find((p) => p.series.id === state.partOpen) ||
    group.parts.find((p) => watched && p.entries.includes(watched)) ||
    group.parts[0];
  state.partOpen = part.series.id;
  const { series } = part;
  const ordered = inOrder(part.entries);
  const next = nextEpisode(ordered);
  page.style.setProperty('--tint', series.color || 'var(--accent-fill)');
  const play = async () => {
    await openFromHistory(next.id);
    if (state.historyId === next.id) video.play().catch(() => {});
  };
  const playText = isStarted(next) || ordered.some(isFinished) ? 'Lanjutkan' : 'Mulai menonton';

  // ---- Bar that stays on top ----
  const bar = document.createElement('div');
  bar.className = 'series-bar';
  const back = document.createElement('button');
  back.className = 'icon-button series-back';
  back.title = 'Kembali';
  back.append(icon('caretDown'));
  back.addEventListener('click', closeSeries);
  const barTitle = document.createElement('div');
  barTitle.className = 'series-bar-title';
  barTitle.textContent = seriesTitle(series);
  const more = document.createElement('button');
  more.className = 'icon-button series-more';
  more.title = 'Pilihan lain';
  more.append(icon('ellipsisVertical'));
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    openMenu(more, seriesMenu(group, part));
  });
  bar.append(back, barTitle, more);

  const header = document.createElement('header');
  header.className = 'series-banner';
  const banner = pictureUrl(series.banner || series.cover) || ordered.find((entry) => entry.thumbnail)?.thumbnail || '';
  if (banner) {
    const img = document.createElement('img');
    img.src = banner;
    img.alt = '';
    header.append(img);
  }

  // ---- Poster, title, facts ----
  const head = document.createElement('div');
  head.className = 'series-head';
  const cover = document.createElement('div');
  cover.className = 'series-cover';
  cover.hidden = !series.cover;
  if (series.cover) {
    const img = document.createElement('img');
    img.src = pictureUrl(series.cover);
    img.alt = '';
    cover.append(img);
  }
  const names = document.createElement('div');
  names.className = 'series-names';
  const title = document.createElement('h2');
  drawTitle(title, seriesTitle(series), part.logo);
  names.append(title);
  if (seriesSubtitle(series)) {
    const sub = document.createElement('div');
    sub.className = 'series-romaji';
    sub.textContent = seriesSubtitle(series);
    names.append(sub);
  }
  head.append(cover, names);
  const facts = document.createElement('div');
  facts.className = 'series-facts';
  const watchedCount = ordered.filter(isFinished).length;
  for (const fact of [
    series.score ? `★ ${(series.score / 10).toFixed(1)}` : '',
    seriesFacts(series),
    ...series.genres.slice(0, 4),
    `Ditonton ${watchedCount}/${ordered.length}`,
  ]) {
    if (!fact) continue;
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = fact;
    facts.append(chip);
  }
  const parts = [bar, header, head];

  // ---- Seasons of a folder with several titles ----
  if (group.parts.length > 1) {
    const seasons = document.createElement('div');
    seasons.className = 'series-parts';
    seasons.setAttribute('role', 'tablist');
    for (const other of group.parts) {
      const tab = document.createElement('button');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(other === part));
      tab.textContent = seriesTitle(other.series);
      tab.addEventListener('click', () => {
        const left = seasons.scrollLeft;
        state.partOpen = other.series.id;
        renderSeriesPage();
        const row = $('#series-page .series-parts');
        row.scrollLeft = left;
        row.querySelector('[aria-selected="true"]').scrollIntoView({ block: 'nearest', inline: 'center' });
      });
      seasons.append(tab);
    }
    parts.push(seasons);
  }
  parts.push(facts);

  if (series.description) {
    const description = document.createElement('div');
    description.className = 'series-description';
    description.lang = 'en';
    description.translate = false;
    description.textContent = series.description;
    description.addEventListener('click', () => description.classList.toggle('open'));
    parts.push(description);
  }

  // ---- Play ----
  const list = document.createElement('ul');
  const actions = document.createElement('div');
  actions.className = 'series-actions';
  const mainPlay = pill('play', playText, 'series-play', play);
  actions.append(mainPlay, pill('list', 'Episode', 'series-jump', () => listTitle.scrollIntoView({ behavior: 'smooth' })));
  parts.push(actions);

  const card = document.createElement('button');
  card.className = 'series-next';
  const still = next.view?.picture ? pictureUrl(next.view.picture) : next.thumbnail || '';
  const picture = document.createElement('div');
  picture.className = 'history-picture';
  if (still) {
    const img = document.createElement('img');
    img.src = still;
    img.alt = '';
    picture.append(img);
  } else {
    picture.append(icon('film'));
  }
  if (isStarted(next)) {
    const progress = document.createElement('div');
    progress.className = 'history-progress';
    progress.style.setProperty('--done', `${Math.max(2, Math.round((next.position / next.duration) * 100))}%`);
    picture.append(progress);
  }
  const words = document.createElement('div');
  words.className = 'history-info';
  const label = document.createElement('div');
  label.className = 'series-next-label';
  label.textContent = isStarted(next) ? 'Lanjutkan' : 'Tonton berikutnya';
  const nextName = document.createElement('div');
  nextName.className = 'episode-name';
  nextName.textContent = entryTitle(next);
  words.append(
    label,
    nextName,
    isStarted(next) && next.duration
      ? factLine('history-detail', [`${Math.max(1, Math.round((next.duration - next.position) / 60))} menit tersisa`])
      : episodeFacts(next),
  );
  card.append(picture, words);
  card.addEventListener('click', play);
  parts.push(card);

  // ---- Details, folded away ----
  const { details } = series;
  const rows = [
    ['Genre', series.genres.join(' · ')],
    ['Studio', details?.studio],
    ['Sumber cerita', SOURCES[details?.source]],
    ['Tayang', [series.start, details?.end].filter((date, i, all) => date && all.indexOf(date) === i).join(' – ')],
    ['Durasi', details?.minutes ? `${details.minutes} menit` : ''],
    ['Judul Inggris', series.title.english],
  ].filter(([, value]) => value);
  if (details && rows.length) {
    const box = document.createElement('details');
    box.className = 'series-details';
    box.open = Boolean(state.detailsOpen);
    box.addEventListener('toggle', () => {
      state.detailsOpen = box.open;
    });
    const summary = document.createElement('summary');
    const word = document.createElement('span');
    word.textContent = 'Detail';
    summary.append(word, icon('caretDown'));
    const table = document.createElement('dl');
    for (const [name, value] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = name;
      const dd = document.createElement('dd');
      dd.textContent = value;
      table.append(dt, dd);
    }
    box.append(summary, table);
    parts.push(box);
  }

  // ---- Episodes ----
  const heading = (text, count) => {
    const h3 = document.createElement('h3');
    h3.className = 'list-title';
    const word = document.createElement('span');
    word.textContent = text;
    const badge = document.createElement('span');
    badge.className = 'series-count';
    badge.textContent = count;
    h3.append(word, badge);
    return h3;
  };
  const listTitle = heading('Episode', ordered.length);
  list.className = 'history-list';
  list.append(...ordered.map((entry) => {
    const item = historyItem(entry, true);
    item.classList.toggle('next', entry === next);
    return item;
  }));
  parts.push(listTitle, list);

  const credit = document.createElement('div');
  credit.className = 'series-credit';
  credit.textContent = series.logo ? 'Info dan gambar dari AniList, Kitsu, dan TheTVDB' : part.entries.some((entry) => entry.view?.picture) ? 'Info dan gambar dari AniList dan Kitsu' : 'Info dan gambar dari AniList';
  credit.hidden = Boolean(series.local);

  // ---- The same play button, floating once the first one is scrolled away ----
  const float = pill('play', playText, 'series-float', play);
  const floatTitle = document.createElement('span');
  floatTitle.className = 'series-float-title';
  floatTitle.textContent = entryTitle(next);
  float.append(floatTitle);
  parts.push(credit, float);
  page.replaceChildren(...parts);

  playButtonSeen = new IntersectionObserver(
    (seen) => {
      for (const { target, isIntersecting, boundingClientRect } of seen) {
        const above = !isIntersecting && boundingClientRect.bottom < 80;
        if (target === mainPlay) float.classList.toggle('show', above);
        else bar.classList.toggle('solid', above);
      }
    },
    { root: $('#start'), rootMargin: '-64px 0px 0px 0px' },
  );
  playButtonSeen.observe(mainPlay);
  playButtonSeen.observe(title);
}

// ---- "Cari anime": choose the anime by hand ---------------------------------

let searchKeys = [];
function openSeriesSearch(keys, entry) {
  searchKeys = keys;
  $('#series-backdrop').hidden = false;
  $('#series-results').replaceChildren();
  $('#series-status').hidden = true;
  $('#series-input').value = entry ? entry.seriesSearch || parseVideoName(entry.name).search : '';
  void runSeriesSearch();
}
function closeSeriesSearch() {
  $('#series-input').blur();
  $('#series-backdrop').hidden = true;
}
async function runSeriesSearch() {
  const query = $('#series-input').value.trim();
  if (!query) return;
  const status = $('#series-status');
  status.hidden = false;
  status.textContent = 'Mencari…';
  $('#series-results').replaceChildren();
  let results;
  try {
    results = await searchAnime(query);
  } catch (_) {
    status.textContent = 'Tidak bisa terhubung ke AniList. Periksa internet.';
    return;
  }
  status.hidden = results.length > 0;
  status.textContent = 'Tidak ditemukan. Coba judul lain (romaji atau Jepang).';
  $('#series-results').replaceChildren(...results.map((media) => {
    const li = document.createElement('li');
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'series-result';
    const img = document.createElement('img');
    img.src = media.coverImage?.large || media.coverImage?.extraLarge || '';
    img.alt = '';
    const text = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'series-result-name';
    name.textContent = media.title?.native || media.title?.romaji || '';
    const detail = document.createElement('div');
    detail.className = 'series-result-detail';
    detail.textContent = seriesFacts({ format: media.format, year: media.seasonYear, episodes: media.episodes });
    text.append(name);
    if (media.title?.romaji && media.title.romaji !== name.textContent) {
      const romaji = document.createElement('div');
      romaji.className = 'series-result-detail';
      romaji.textContent = media.title.romaji;
      text.append(romaji);
    }
    text.append(detail);
    pick.append(img, text);
    pick.addEventListener('click', async () => {
      status.hidden = false;
      status.textContent = 'Menyimpan…';
      for (const key of searchKeys) await chooseSeries(key, media);
      // Entries kept under their file names get their anime info again.
      for (const entry of await listHistory()) {
        if (entry.names && searchKeys.includes(entry.seriesKey)) await updateEntry(entry.id, { names: undefined });
      }
      closeSeriesSearch();
      if (state.seriesOpen !== null) state.partOpen = media.id;
      await renderHistory();
    });
    li.append(pick);
    return li;
  }));
}
$('#series-form').addEventListener('submit', (event) => {
  event.preventDefault();
  $('#series-input').blur();
  void runSeriesSearch();
});
$('#series-close').addEventListener('click', closeSeriesSearch);
$('#series-backdrop').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) closeSeriesSearch();
});
$('#series-none').addEventListener('click', async () => {
  for (const key of searchKeys) await chooseSeries(key, null);
  closeSeriesSearch();
  await renderHistory();
});

/** One video in the history, laid out like a video list: picture left, title and details right. */
function historyItem(entry, asEpisode = false) {
  const li = document.createElement('li');
  li.className = 'history-item';
  li.dataset.id = entry.id;

  const open = document.createElement('button');
  open.className = 'history-open';
  open.title = 'Tonton lagi';

  const picture = document.createElement('div');
  picture.className = 'history-picture';
  // In a collection: the episode's own picture (Kitsu) when there is one, like a streaming app.
  const still = asEpisode && entry.view?.picture ? pictureUrl(entry.view.picture) : '';
  if (still || entry.thumbnail) {
    const img = document.createElement('img');
    img.src = still || entry.thumbnail;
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
  // A file name is never translated (.history-name); "Episode 3" is.
  const episode = entry.view?.episode ?? entry.episode;
  const named = asEpisode && Boolean(entry.view?.title);
  const byFile = entry.names === 'file' || entry.view?.plain;
  const episodeLabel = named || (asEpisode && !byFile && episode !== null && episode !== undefined);
  if (episodeLabel) name.className = 'episode-name';
  const parts = [name];
  if (episodeLabel && entry.view?.title) {
    // In a collection, the episode's own title (Kitsu) says enough: the list keeps the
    // episodes in their order, so the number is left out. Japanese when known, never translated.
    name.lang = /[\u3040-\u30ff\u4e00-\u9fff]/.test(entry.view.title) ? 'ja' : 'en';
    name.translate = false;
    name.textContent = entry.view.title;
    if (episode) name.title = `Episode ${episode}`;
  } else {
    name.textContent = episodeLabel ? `Episode ${episode}` : videoTitle(entry);
  }
  const where = document.createElement('div');
  where.className = 'history-detail';
  const position = finished ? 'Selesai ditonton' : entry.position >= 5 ? `Berhenti di ${formatTime(entry.position)}` : 'Belum ditonton';
  // Not started yet (e.g. added with a whole folder): when it was added says little.
  where.textContent = entry.position >= 5 || finished ? `${position} · ${timeAgo(entry.watchedAt)}` : position;
  const folder = byFile ? (entry.work?.sub || '').split('/').filter(Boolean).pop() : '';
  if (named && (entry.view.airdate || entry.view.synopsis)) {
    // Like a streaming app: when it aired, what it is about; where you stopped only once started.
    const facts = episodeFacts(entry);
    const synopsis = document.createElement('div');
    synopsis.className = 'episode-synopsis';
    synopsis.lang = 'en';
    synopsis.translate = false;
    synopsis.textContent = entry.view.synopsis;
    synopsis.hidden = !entry.view.synopsis;
    where.hidden = !finished && entry.position < 5;
    info.append(...parts, facts, where, synopsis);
  } else {
    info.append(...parts, where);
    if (folder) {
      const from = document.createElement('div');
      from.className = 'history-detail';
      from.translate = false;
      from.textContent = folder;
      info.append(from);
    }
  }
  const download = isTorrent(entry.uri) ? torrentVideo(entry.uri) : null;
  if (download && download.state !== 'finished') {
    const line = document.createElement('div');
    line.className = 'history-detail';
    line.textContent = download.state === 'idle' ? `Belum diunduh · ${megabytes(download.size)}` : 'Sedang diunduh';
    name.after(line);
  }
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
    const inCollection = state.groupOf?.has(entry.id);
    openMenu(more, [
      ...(inCollection ? [] : [['magnifyingGlass', 'Cari info anime', () => openSeriesSearch([entry.seriesKey || parseVideoName(entry.name).key], entry)]]),
      isTorrent(entry.uri) ? ['xmark', 'Hapus video', async () => {
        const yes = await confirmSheet('Hapus video ini?', 'Video dari magnet link hanya tersimpan di aplikasi ini, jadi filenya ikut terhapus.', 'Hapus');
        if (!yes) return;
        await removeEntry(entry.id, 'menu');
        toast('Video dihapus.');
        void renderHistory();
      }] : ['xmark', 'Hapus dari riwayat', async () => {
        await removeEntry(entry.id, 'menu');
        toast('Dihapus dari riwayat. File videonya tetap ada.');
        void renderHistory();
      }],
    ]);
  });

  li.append(open, more);
  return li;
}

/** A "⋮" menu: items are [icon, text, action]. */
function openMenu(anchor, items) {
  closeHistoryMenu();
  const menu = document.createElement('div');
  menu.id = 'history-menu';
  menu.className = 'history-menu';
  for (const [iconName, text, action] of items) {
    const item = document.createElement('button');
    item.append(icon(iconName), document.createTextNode(text));
    item.addEventListener('click', () => {
      closeHistoryMenu();
      void action();
    });
    menu.append(item);
  }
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
      const list = state.seriesOpen !== null ? '#series-page' : '#history-list';
      return id === null ? null : document.querySelector(`${list} .history-item[data-id="${CSS.escape(String(id))}"] .history-picture`);
    });
  } finally {
    goingHome = false;
  }
}
window.animeAppHome = () => void goHome();
/** The Home tab's "Lanjutkan". */
window.animeAppPlay = (id) => void openFromHistory(id).then(() => state.historyId === id && video.play().catch(() => {}));
/** The app calls this when another tab is shown or the app is left. */
window.animeAppPause = () => video.pause();

for (const input of [$('#media-input'), $('#subtitle-input'), $('#subtitle-input-2')]) {
  input.addEventListener('change', () => {
    if (input.files.length > 0) void openFiles(input.files);
    input.value = '';
  });
}
// Accept everything in the media picker: video/audio of any kind plus subtitle files.
$('#media-input').accept = 'video/*,audio/*,.mkv,.mp4,.webm,.m4v,.mov,.avi,.srt,.vtt,.ass,.ssa,.zip,application/zip';

video.addEventListener('error', () => {
  if (!video.getAttribute('src')) return; // emptied on purpose (back to the list)
  toast('Video ini tidak bisa diputar (format tidak didukung).', true);
  // A file just picked that never played (not a video) does not belong in the watch history.
  // Only then: a video that played before, came with a folder or has a subtitle stays, even if
  // it fails now (moved, permission gone, a passing error).
  const id = state.historyId;
  if (!id) return;
  void getEntry(id).then((entry) => {
    const fresh = entry && entry.addedAt && Date.now() - entry.addedAt < 2 * 60 * 1000;
    if (fresh && !entry.duration && !entry.position && !entry.subtitle && !entry.work && !isTorrent(id)) void removeEntry(id, 'not-a-video');
  });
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

function hideControls() {
  clearTimeout(hideTimer);
  body.classList.remove('controls-visible');
}

// Taps on the picture, as in YouTube: one shows or hides the controls, two on the right or left
// half skip 10 seconds, and every tap right after that 10 more. Only the buttons pause.
const SKIP_SECONDS = 10;
const DOUBLE_TAP_MS = 300;
let showTimer = 0; // one tap: the controls come once it is clear that there is no second
let lastTap = { time: 0, side: 0 };
let skipped = 0; // seconds, in this row of taps

$('#stage').addEventListener('click', (event) => {
  if (event.target.closest('.subtitle-text, .overlay-top, .overlay-bottom, .round-button')) return;
  if (dictionaryPopupOpen()) return; // this tap closes the popup (and playback continues, see below)
  if (lookupPause && video.paused) {
    void video.play(); // the tap that closed the popup: just play on, controls stay hidden
    return;
  }
  stopLookupPause();

  const box = $('#stage').getBoundingClientRect();
  const side = event.clientX < box.left + box.width / 2 ? -1 : 1;
  const again = side === lastTap.side && event.timeStamp - lastTap.time < (skipped ? SKIP_SHOWN_MS : DOUBLE_TAP_MS);
  lastTap = { time: event.timeStamp, side };
  clearTimeout(showTimer);
  if (again) {
    skip(side, event);
    return;
  }
  skipped = 0;
  if (body.classList.contains('controls-visible')) hideControls();
  else showTimer = setTimeout(showControls, DOUBLE_TAP_MS);
});

const SKIP_SHOWN_MS = 700;
let skipTimer = 0;
function skip(side, tap) {
  if (!Number.isFinite(video.duration)) return;
  skipped += SKIP_SECONDS;
  video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + side * SKIP_SECONDS));
  const shown = $('#skip');
  shown.classList.toggle('back', side < 0);
  $('#skip-text').textContent = `${skipped} detik`;
  shown.classList.add('show');
  ripple(tap);
  if (skipped > SKIP_SECONDS) $('#skip-text').animate({ scale: ['1.14', '1'] }, { duration: 220, easing: 'ease-out' });
  clearTimeout(skipTimer);
  skipTimer = setTimeout(() => shown.classList.remove('show'), SKIP_SHOWN_MS);
}
// A soft circle that grows from the finger and fades.
function ripple({ clientX, clientY }) {
  const box = $('#stage').getBoundingClientRect();
  const circle = document.createElement('span');
  circle.className = 'skip-ripple';
  circle.style.left = `${clientX - box.left}px`;
  circle.style.top = `${clientY - box.top}px`;
  $('#skip').before(circle);
  circle
    .animate({ scale: ['0.2', '1'], opacity: [0, 1, 0], offset: [0, 0.25, 1] }, { duration: 650, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
    .finished.finally(() => circle.remove());
}
$('.skip-arrows').append(icon('play'), icon('play'), icon('play'));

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

// Loading ring while the video waits for data; the video stays black (no grey WebView
// poster) until its first frame is ready.
let loadingTimer = 0;
function setLoading(on) {
  clearTimeout(loadingTimer);
  if (on) loadingTimer = setTimeout(() => body.classList.add('video-loading'), skipped ? 900 : 250); // not at once over the skip arrows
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

const speedRange = $('#speed-range');
const drawSpeed = stepSlider(
  speedRange,
  [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((value) => ({ value, label: value % 0.5 === 0 ? `${String(value).replace('.', ',')}x` : '' })),
);

function applySpeed(speed) {
  settings.speed = speed;
  video.playbackRate = speed;
  $('#speed-button').textContent = `${String(speed).replace('.', ',')}x`;
  $('#speed-value').textContent = `${String(speed).replace('.', ',')}x`;
  speedRange.value = String(speed);
  drawSpeed();
  saveSettings();
}
$('#speed-button').addEventListener('click', () => {
  applySpeed(SPEEDS[(SPEEDS.indexOf(settings.speed) + 1) % SPEEDS.length]);
  showControls();
});
speedRange.addEventListener('input', () => applySpeed(Number(speedRange.value)));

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

// The list beside the video; fullscreen remembers its own choice (at first only the picture).
const panelOpen = () => !body.classList.contains('panel-closed');
function applyPanel(open) {
  settings[document.fullscreenElement ? 'panelFull' : 'panel'] = open;
  body.classList.toggle('panel-closed', !open);
  $('#list-button').setAttribute('aria-pressed', String(open));
  saveSettings();
  if (open) updateSubtitles(true);
}
function togglePanel() {
  return morph('panel', $('.stage'), () => {
    applyPanel(!panelOpen());
    return $('.stage');
  });
}

const SIZE_MIN = 14;
const SIZE_MAX = 60;
const OLD_SIZES = { s: 20, m: 26, l: 34 }; // settings saved by older versions

const drawSize = stepSlider($('#size-range'));

function applySize(size) {
  size = Math.round(Number(OLD_SIZES[size] ?? size) || 26);
  size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, size));
  settings.size = size;
  body.style.setProperty('--subtitle-size', `${size}px`);
  body.style.setProperty('--subtitle-size-chosen', `${size}px`);
  $('#size-range').value = String(size);
  drawSize();
  $('#size-value').textContent = `${size} px`;
  saveSettings();
}
$('#size-range').addEventListener('input', () => applySize($('#size-range').value));
for (const b of document.querySelectorAll('[data-size-step]')) {
  b.addEventListener('click', () => applySize(settings.size + Number(b.dataset.sizeStep)));
}

const BACKGROUNDS = ['none', 'light', 'dark'];
const backgroundRange = $('#background-range');
const drawBackground = stepSlider(backgroundRange, ['Tanpa latar', 'Tipis', 'Gelap'].map((label, value) => ({ value, label })));

function applySubtitleBackground(kind) {
  settings.subtitleBg = BACKGROUNDS.includes(kind) ? kind : 'dark';
  body.classList.remove('subtitle-bg-dark', 'subtitle-bg-light', 'subtitle-bg-none');
  body.classList.add(`subtitle-bg-${settings.subtitleBg}`);
  backgroundRange.value = String(BACKGROUNDS.indexOf(settings.subtitleBg));
  drawBackground();
  saveSettings();
}
backgroundRange.addEventListener('input', () => applySubtitleBackground(BACKGROUNDS[backgroundRange.value]));

// A dot per second. The buttons beside it also go past its ends.
const offsetRange = $('#offset-range');
const drawOffset = stepSlider(
  offsetRange,
  Array.from({ length: 11 }, (_, i) => ({ value: (i - 5) * 1000, label: { 0: '−5', 5: '0', 10: '+5' }[i] })),
  { from: 0 },
);

function applyOffset(ms) {
  const changed = Math.round(ms) !== state.offsetMs;
  state.offsetMs = Math.round(ms);
  if (changed && state.historyId) void updateEntry(state.historyId, { offsetMs: state.offsetMs });
  const seconds = (state.offsetMs / 1000).toFixed(1).replace('.', ',');
  $('#offset-value').textContent = `${state.offsetMs > 0 ? '+' : ''}${seconds} dtk`;
  offsetRange.value = String(state.offsetMs);
  drawOffset();
  $('#offset-reset').hidden = state.offsetMs === 0;
  updateSubtitles(true);
}
offsetRange.addEventListener('input', () => applyOffset(Number(offsetRange.value)));
for (const b of document.querySelectorAll('[data-offset]')) {
  b.addEventListener('click', () => applyOffset(state.offsetMs + Number(b.dataset.offset)));
}
$('#offset-reset').addEventListener('click', () => applyOffset(0));

// ---------------------------------------------------------------------------
// Automatic sync (sync.js): move the lines to the speech in the video, or to its own subtitle track
// ---------------------------------------------------------------------------

let syncAbort = null;
const SYNC_HINTS = {
  auto: 'Cocokkan dengan suara video. Kalau suaranya kurang jelas, pakai subtitle bawaan video.',
  subtitle: 'Cocokkan dengan subtitle bawaan video (bahasa apa saja). Cepat, tapi hasilnya ikut meleset kalau subtitle itu meleset.',
  audio: 'Cocokkan hanya dengan suara orang bicara di video.',
};

const SYNC_MODES = ['auto', 'subtitle', 'audio'];
const syncRange = $('#sync-range');
const drawSync = stepSlider(syncRange, ['Otomatis', 'Subtitle video', 'Suara'].map((label, value) => ({ value, label })));

function applySyncMode(mode) {
  settings.syncMode = SYNC_HINTS[mode] ? mode : 'auto';
  syncRange.value = String(SYNC_MODES.indexOf(settings.syncMode));
  drawSync();
  $('#sync-hint').textContent = SYNC_HINTS[settings.syncMode] + (state.syncSourceNote ? ` ${state.syncSourceNote}` : '');
  saveSettings();
}
syncRange.addEventListener('input', () => applySyncMode(SYNC_MODES[syncRange.value]));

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
    const result = await syncCues(state.videoFile, original, settings.syncMode, {
      durationMs: (video.duration || 0) * 1000,
      signal: controller.signal,
      onProgress: (fraction, label) => setSyncStatus(`${label}… ${Math.round(fraction * 100)}%`),
    });
    if (controller.signal.aborted) return;
    const changed = result.blocks.some((b) => b.shiftMs !== 0);
    state.originalCues = original;
    applyOffset(0);
    setCues(result.cues);
    if (state.historyId) void updateEntry(state.historyId, { syncedCues: changed ? result.cues : null });
    $('#sync-undo').hidden = !changed;
    const source = result.source === 'subtitle' ? 'subtitle bawaan video' : 'suara video';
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
  applyPanel(full ? settings.panelFull : settings.panel);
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
  if (!panelOpen()) await togglePanel();
}

$('#adjust-button').addEventListener('click', () => showAdjust(true));
$('#panel-close').addEventListener('click', () => void togglePanel());
$('#list-button').addEventListener('click', () => {
  if (!panelOpen()) showAdjust(false);
  void togglePanel();
});
$('#gear-button').addEventListener('click', () => {
  if (panelOpen() && !$('#tab-adjust').hidden) showAdjust(false);
  else void openAdjust();
});

async function openSearch() {
  showAdjust(false);
  $('#search-bar').hidden = false;
  if (!panelOpen()) await togglePanel();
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

const CLIP_ROOM_MS = 1500; // also recorded before and after the line, to drag the ends into
const CLIP_SHORTEST_MS = 300;
const PEAK_SECONDS = 0.02; // the drawn sound: loudest sample in every 20 ms
const sheet = $('#sheet-backdrop');
const preview = new Audio();
let sheetBusy = false;

const mine = {
  first: -1, // cues included (first..last)
  last: -1,
  startMs: 0,
  endMs: 0,
  picture: null,
  audioUrl: null,
  pictureReady: null,
  room: { start: 0, end: 1 }, // what is recorded and shown (ms): the clip and CLIP_ROOM_MS around it
  track: null, // the recording so far: { chunks, rate, from (s), length (samples), peaks }
  done: false, // recording ended
  error: '',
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
  mine.track = null;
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

/** The clip's place in the room around it, its length, and whether it can be played. */
function showRange() {
  const ready = clipReady();
  $('#mine-play').disabled = !ready;
  $('[data-range="prev"]').disabled = mine.first <= 0;
  $('[data-range="next"]').disabled = mine.last >= state.cues.length - 1;
  for (const [handle, ms] of [[$('#clip-start'), mine.startMs], [$('#clip-end'), mine.endMs]]) {
    handle.style.left = `${roomPlace(ms) * 100}%`;
    handle.setAttribute('aria-valuetext', formatMs(ms));
  }
  const status = $('#clip-status');
  status.hidden = ready;
  $('#clip-length').hidden = !ready;
  if (!ready) {
    const percent = Math.round(Math.max(0, Math.min(1, roomPlace(recordedMs()))) * 100);
    status.textContent = mine.done ? `Suara gagal: ${mine.error}` : `Merekam… ${percent}%`;
  }
  $('#clip-length').textContent = `${((mine.endMs - mine.startMs) / 1000).toFixed(1).replace('.', ',')} dtk`;
  drawSoon();
}

const roomPlace = (ms) => (ms - mine.room.start) / (mine.room.end - mine.room.start);
const videoEndMs = () => (Number.isFinite(video.duration) ? video.duration * 1000 : Infinity);

/** How far the recording has come (ms in the video). */
const recordedMs = () => (mine.track ? (mine.track.from + mine.track.length / mine.track.rate) * 1000 : mine.room.start);
const clipReady = () =>
  Boolean(mine.track) && (recordedMs() >= mine.endMs + AUDIO_PAD_AFTER * 1000 || (mine.done && !mine.error));

function clipWav() {
  if (!clipReady()) return null;
  const { chunks, rate, from } = mine.track;
  return cutWav(chunks, rate, from, mine.startMs / 1000 - AUDIO_PAD_BEFORE, mine.endMs / 1000 + AUDIO_PAD_AFTER);
}

// The sound drawn as bars, coloured inside the clip.
let drawRequest = 0;
function drawSoon() {
  drawRequest ||= requestAnimationFrame(() => {
    drawRequest = 0;
    drawClip();
  });
}
function drawClip() {
  const canvas = $('#clip-canvas');
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  const scale = devicePixelRatio;
  if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
  if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
  const style = getComputedStyle(canvas);
  const inside = getComputedStyle($('#clip-wave')).color;
  const outside = style.borderTopColor;
  const pen = canvas.getContext('2d');
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  pen.clearRect(0, 0, width, height);
  const { start, end } = mine.room;
  const peaks = mine.track?.peaks || [];
  let loudest = 0.05;
  for (const peak of peaks) loudest = Math.max(loudest, peak || 0);
  const bars = Math.floor(width / 5);
  const toPeak = (ms) => (mine.track ? Math.floor((ms / 1000 - mine.track.from) / PEAK_SECONDS) : -1);
  for (let i = 0; i < bars; i++) {
    const a = start + ((end - start) * i) / bars;
    const b = start + ((end - start) * (i + 1)) / bars;
    let peak = 0;
    for (let j = Math.max(0, toPeak(a)); j <= toPeak(b); j++) peak = Math.max(peak, peaks[j] || 0);
    const tall = Math.max(3, (peak / loudest) * (height - 8));
    const middle = (a + b) / 2;
    pen.fillStyle = middle >= mine.startMs && middle <= mine.endMs ? inside : outside;
    pen.beginPath();
    pen.roundRect(((i + 0.5) * width) / bars - 1.5, (height - tall) / 2, 3, tall, 1.5);
    pen.fill();
  }
  if (!preview.paused) {
    const now = mine.startMs + (preview.currentTime - AUDIO_PAD_BEFORE) * 1000;
    pen.fillStyle = style.color;
    pen.fillRect(roomPlace(Math.max(mine.startMs, Math.min(mine.endMs, now))) * width - 1, 0, 2, height);
    drawSoon();
  }
}
new ResizeObserver(drawSoon).observe($('#clip-canvas'));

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
  setSheetStatus('');
  sheet.hidden = false;
  dropRecording();

  mine.picture = null;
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

/** Forgets the sound: another clip, or the clip grew past what was recorded. */
function dropRecording() {
  mine.abort?.abort();
  clearTimeout(mine.recordTimer);
  preview.pause();
  mine.track = null;
  mine.done = false;
  mine.error = '';
  mine.room = { start: Math.max(0, mine.startMs - CLIP_ROOM_MS), end: Math.min(videoEndMs(), mine.endMs + CLIP_ROOM_MS) };
  showRange();
}

function startRecording() {
  dropRecording();
  const abort = new AbortController();
  mine.abort = abort;
  const finish = (error) => {
    if (abort.signal.aborted) return;
    mine.done = true;
    mine.error = error?.message || '';
    showRange();
  };
  recordStretch({
    src: state.videoUrl,
    startMs: mine.room.start,
    endMs: mine.room.end,
    audioContext: mine.audioContext,
    signal: abort.signal,
    onChunk(samples, rate, from) {
      if (abort.signal.aborted) return;
      mine.track ??= { chunks: [], rate, from, length: 0, peaks: [] };
      const { chunks, peaks, length } = mine.track;
      chunks.push(samples);
      for (let i = 0; i < samples.length; i++) {
        const bin = Math.floor((length + i) / rate / PEAK_SECONDS);
        peaks[bin] = Math.max(peaks[bin] || 0, Math.abs(samples[i]));
      }
      mine.track.length += samples.length;
      showRange();
    },
  }).then(() => finish(), finish);
}

/** Records again, once the user stops tapping. */
function recordSoon() {
  dropRecording();
  mine.recordTimer = setTimeout(startRecording, 500);
}

for (const button of document.querySelectorAll('[data-range]')) {
  button.addEventListener('click', () => {
    if (button.dataset.range === 'prev') mine.first = Math.max(0, mine.first - 1);
    else mine.last = Math.min(state.cues.length - 1, mine.last + 1);
    const lines = state.cues.slice(mine.first, mine.last + 1);
    mine.startMs = cueStart(lines[0]);
    mine.endMs = Math.max(...lines.map(cueEnd));
    $('#mine-sentence').value = lines.map((cue) => cue.text).join('\n');
    recordSoon();
  });
}

/** Puts one end of the clip at `ms`, in steps of 0.1 s. */
function moveEnd(which, ms) {
  ms = Math.round(ms / 100) * 100;
  if (which === 'start') mine.startMs = Math.max(mine.room.start, Math.min(mine.endMs - CLIP_SHORTEST_MS, ms));
  else mine.endMs = Math.min(mine.room.end, Math.max(mine.startMs + CLIP_SHORTEST_MS, ms));
  preview.pause();
  showRange();
}
/** At the edge of what was recorded: record more, so it can be dragged on. */
function endMoved() {
  const atStart = mine.room.start > 0 && mine.startMs - mine.room.start < 100;
  const atEnd = mine.room.end < videoEndMs() && mine.room.end - mine.endMs < 100;
  if (atStart || atEnd) recordSoon();
}
for (const which of ['start', 'end']) {
  const handle = $(`#clip-${which}`);
  let grip = null; // how far beside the clip's end the finger is
  const fingerMs = (event) => {
    const box = $('#clip-wave').getBoundingClientRect();
    return mine.room.start + ((event.clientX - box.left) / box.width) * (mine.room.end - mine.room.start);
  };
  handle.addEventListener('pointerdown', (event) => {
    handle.setPointerCapture(event.pointerId);
    grip = fingerMs(event) - (which === 'start' ? mine.startMs : mine.endMs);
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (grip !== null) moveEnd(which, fingerMs(event) - grip);
  });
  for (const name of ['pointerup', 'pointercancel']) {
    handle.addEventListener(name, () => {
      if (grip === null) return;
      grip = null;
      endMoved();
    });
  }
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -100, ArrowRight: 100 }[event.key];
    if (!step) return;
    moveEnd(which, (which === 'start' ? mine.startMs : mine.endMs) + step);
    endMoved();
  });
}

$('#mine-play').addEventListener('click', () => {
  if (!preview.paused) return preview.pause();
  const wav = clipWav();
  if (!wav) return;
  if (mine.audioUrl) URL.revokeObjectURL(mine.audioUrl);
  mine.audioUrl = URL.createObjectURL(wav);
  preview.src = mine.audioUrl;
  void preview.play();
});
for (const name of ['play', 'pause', 'ended']) {
  preview.addEventListener(name, () => {
    setIcon($('#mine-play'), preview.paused ? 'play' : 'pause');
    drawSoon();
  });
}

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
      `Lengkapi: ${last.label.slice(0, 30)}`,
      last.hasPicture
        ? 'Gambar diganti, suara ditambah'
        : 'Gambar dan suara ditambah',
      !last.hasPicture,
    );
    complete.addEventListener('click', () => saveMined((media, sentence) => completeNote(last, media, sentence, state.videoName)));
    choices.push(complete);
  }
  const sentence = choiceButton(
    'Kartu baru',
    'Kalimat, gambar, dan suara',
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
    if (!clipReady()) setSheetStatus('Menunggu suara selesai direkam…');
    await mine.pictureReady; // recording starts after the picture
    while (!clipReady() && !mine.done) await new Promise((resolve) => setTimeout(resolve, 80));
    const audio = clipWav();
    if (!audio && !mine.picture) throw new Error('Gambar dan suara belum ada.');
    setSheetStatus('Menyimpan ke AnkiDroid…');
    await save({ picture: mine.picture, audio }, sentence);
    sheetBusy = false;
    closeSheet();
    toast(audio ? 'Kartu tersimpan di AnkiDroid ✓' : 'Kartu tersimpan (tanpa suara)');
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
// Online (magnet link): plays while downloading.
setupOnline({
  play: (id) => window.animeAppPlay(id),
  change: () => void renderHistory(),
  named: namedVideos,
  chosen: async (id) => {
    closeMagnet();
    await renderHistory();
    const group = state.groupOf.get(id)?.group;
    if (group) openSeries(group.id);
    toast('Mulai mengunduh. Episode bisa langsung diputar.');
  },
});
void renderHistory();

// ---------------------------------------------------------------------------
// Speed dial (start screen): the + button opens the ways to add a video.
// ---------------------------------------------------------------------------
function openMagnet() {
  resetSheet();
  $('#magnet-backdrop').hidden = false;
  setTimeout(() => $('#magnet-input').focus(), 60);
}
function closeMagnet() {
  resetSheet();
  $('#magnet-input').blur();
  $('#magnet-backdrop').hidden = true;
}
$('#magnet-close').addEventListener('click', closeMagnet);

// ---------------------------------------------------------------------------
// Subtitles from Jimaku (jimaku.js): the open video's anime, then the files for its episode
// ---------------------------------------------------------------------------

/** What the sheet shows. `run` grows with each question, so a late answer is dropped. */
const jimaku = { run: 0, episodes: [], entries: [], entry: null, video: null };

const jimakuName = (entry) => entry.japanese_name || entry.name;

function jimakuStatus(text) {
  $('#jimaku-status').textContent = text;
  $('#jimaku-status').hidden = !text;
}

async function openJimaku() {
  video.pause();
  $('#jimaku-backdrop').hidden = false;
  const needsKey = !hasKey();
  $('#jimaku-key').hidden = !needsKey;
  $('#jimaku-form').hidden = needsKey;
  if (needsKey) {
    startJimaku('');
    return;
  }
  // The same video again: the sheet is still as it was left.
  if (jimaku.video === state.videoUrl && $('#jimaku-results').childElementCount) return;
  jimaku.video = state.videoUrl;
  const run = startJimaku('Mencari…');
  const parsed = parseVideoName(state.videoFile?.name || state.videoName);
  $('#jimaku-input').value = parsed.search;
  jimaku.episodes = parsed.episode === null ? [] : [parsed.episode];
  // Grouped anew: a video that was just picked is not in state.groupOf yet.
  const { collections } = await groupHistory(await listHistory()).catch(() => ({ collections: [] }));
  if (run !== jimaku.run) return;
  for (const part of collections.flatMap((group) => group.parts)) {
    const entry = part.entries.find((e) => e.id === state.historyId);
    if (!entry || !part.series || part.series.local) continue;
    $('#jimaku-input').value = part.series.title.romaji || seriesTitle(part.series);
    // Its number within the season first; some files keep counting through the seasons.
    const numbers = [entry.view?.episode, entry.episode].filter((n) => n !== null && n !== undefined);
    jimaku.episodes = part.series.format === 'MOVIE' ? [] : [...new Set(numbers)];
    void searchJimaku(part.series.id);
    return;
  }
  void searchJimaku();
}

function closeJimaku() {
  document.activeElement?.blur();
  $('#jimaku-backdrop').hidden = true;
}

/** Back: from the files to the titles found, else close. */
function backInJimaku() {
  if (jimaku.entry && jimaku.entries.length > 1) showJimakuEntries();
  else closeJimaku();
}

/** Empties the sheet for a new question. */
function startJimaku(text) {
  jimaku.run++;
  jimaku.entry = null;
  $('#jimaku-entry').hidden = true;
  $('#jimaku-results').replaceChildren();
  jimakuStatus(text);
  return jimaku.run;
}

function failJimaku(error) {
  if (error.status === 401) {
    // The saved key no longer works: ask for a new one.
    removeKey();
    jimaku.video = null;
    void openJimaku();
  }
  jimakuStatus(error.status === undefined ? 'Jimaku sedang bermasalah. Coba lagi nanti.' : error.message);
}

/** By AniList number when the anime is known, else (or when Jimaku lacks that number) by title. */
async function searchJimaku(anilistId = null) {
  const query = $('#jimaku-input').value.trim();
  if (!query && !anilistId) return;
  const run = startJimaku('Mencari…');
  try {
    let entries = anilistId ? await searchById(anilistId) : [];
    if (!entries.length && query && run === jimaku.run) entries = await searchByTitle(query);
    if (run !== jimaku.run) return;
    jimaku.entries = entries;
    if (entries.length === 1) void showJimakuFiles(entries[0], jimaku.episodes);
    else showJimakuEntries();
  } catch (error) {
    if (run === jimaku.run) failJimaku(error);
  }
}

function jimakuRow(title, detail, onPick) {
  const li = document.createElement('li');
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'series-result jimaku-result';
  const text = document.createElement('div');
  const name = document.createElement('div');
  name.className = 'series-result-name';
  name.translate = false;
  name.textContent = title;
  text.append(name);
  if (detail) {
    const line = document.createElement('div');
    line.className = 'series-result-detail';
    line.translate = false;
    line.textContent = detail;
    text.append(line);
  }
  pick.append(text);
  pick.addEventListener('click', () => onPick(pick));
  li.append(pick);
  return li;
}

function showJimakuEntries() {
  startJimaku(jimaku.entries.length ? '' : 'Tidak ditemukan. Coba judul lain (romaji atau Jepang).');
  $('#jimaku-results').replaceChildren(...jimaku.entries.slice(0, 50).map((entry) => {
    const title = jimakuName(entry);
    const detail = entry.name === title ? entry.english_name : entry.name;
    return jimakuRow(title, detail, () => void showJimakuFiles(entry, jimaku.episodes));
  }));
}

/** The files of a title, for the first of `episodes` it has any for; none of them: all files. */
async function showJimakuFiles(entry, episodes) {
  const run = startJimaku('Mencari…');
  jimaku.entry = entry;
  $('#jimaku-entry').hidden = false;
  $('#jimaku-entry-name').textContent = jimakuName(entry);
  $('#jimaku-chips').replaceChildren();
  try {
    let found = null;
    let shown = null;
    for (const episode of episodes) {
      found = await filesOf(entry.id, episode);
      if (run !== jimaku.run) return;
      if (found.files.length) {
        shown = episode;
        break;
      }
    }
    if (shown === null) found = await filesOf(entry.id);
    if (run !== jimaku.run) return;

    if (jimaku.episodes.length) {
      const chip = (label, on, pick) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.setAttribute('aria-pressed', String(on));
        button.addEventListener('click', () => on || void showJimakuFiles(entry, pick));
        return button;
      };
      $('#jimaku-chips').replaceChildren(
        chip(`Episode ${shown ?? jimaku.episodes[0]}`, shown !== null, jimaku.episodes),
        chip('Semua file', shown === null, []),
      );
    }
    let note = '';
    if (!found.files.length) note = found.others ? 'Di sini hanya ada file arsip (zip, 7z), yang belum bisa dibuka langsung.' : 'Belum ada subtitle untuk judul ini.';
    else if (episodes.length && shown === null) note = `Tidak ada file khusus episode ${episodes[0]}. Ini semua filenya.`;
    else if (found.others) note = `${found.others} file arsip (zip, 7z) tidak ditampilkan.`;
    jimakuStatus(note);
    $('#jimaku-results').replaceChildren(...found.files.map((file) => {
      const detail = `${file.name.split('.').pop().toUpperCase()} · ${Math.max(1, Math.round(file.size / 1024))} KB`;
      return jimakuRow(file.name, detail, (row) => void useJimakuFile(file, row));
    }));
  } catch (error) {
    if (run === jimaku.run) failJimaku(error);
  }
}

async function useJimakuFile(file, row) {
  const { run } = jimaku;
  const forVideo = state.videoUrl;
  const before = $('#jimaku-status').textContent;
  row.disabled = true;
  jimakuStatus('Mengunduh subtitle…');
  try {
    const subtitle = await downloadFile(file);
    if (run === jimaku.run) jimakuStatus(before);
    // Closed, or another video opened meanwhile: not wanted any more.
    if (run !== jimaku.run || forVideo !== state.videoUrl || $('#jimaku-backdrop').hidden) return;
    closeJimaku();
    await loadSubtitles(subtitle);
  } catch (error) {
    if (run === jimaku.run) failJimaku(error);
  } finally {
    row.disabled = false;
  }
}

$('#jimaku-open').hidden = !hasJimaku();
$('#jimaku-open').addEventListener('click', () => void openJimaku());
$('#jimaku-close').addEventListener('click', closeJimaku);
$('#jimaku-backdrop').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) closeJimaku();
});
$('#jimaku-form').addEventListener('submit', (event) => {
  event.preventDefault();
  $('#jimaku-input').blur();
  void searchJimaku();
});
setupKeyForm($('#jimaku-key'), () => void openJimaku());

// The phone's Back button (AppActivity.askPage): close what is open, else leave the video for
// the list. On the bare list it stays unhandled and the app goes to the book shelf.
window.addEventListener('animeapp-back', (event) => {
  if (!$('#names-backdrop').hidden) $('#names-cancel').click();
  else if (importOpen()) $('#import-cancel').hidden || $('#import-cancel').click();
  else if (!sheet.hidden) closeSheet();
  else if (!$('#magnet-backdrop').hidden) closeMagnet();
  else if (!$('#jimaku-backdrop').hidden) backInJimaku();
  else if (!$('#series-backdrop').hidden) closeSeriesSearch();
  else if ($('#history-menu')) closeHistoryMenu();
  else if ($('#player').hidden && state.seriesOpen !== null) closeSeries();
  else if (!$('#player').hidden && panelOpen() && !$('#tab-adjust').hidden) showAdjust(false);
  else if (!$('#player').hidden && panelOpen() && !$('#search-bar').hidden) closeSearch();
  else if (document.fullscreenElement) return; // the app leaves fullscreen
  else if (!$('#player').hidden) void goHome();
  else return;
  event.preventDefault();
});
$('#magnet-backdrop').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) closeMagnet();
});

// The floating button (native, see animeapp/dial.js): what it offers here.
const pickMedia = { label: 'Buka video', icon: ICONS.video, tap: true, run: () => $('#media-input').click() };
window.animeAppDial = {
  idle: () => !$('#player').hidden,
  watching: () => !$('#player').hidden,
  hidden: () => !$('#player').hidden && panelOpen() && !$('#tab-adjust').hidden, // it would cover the sliders
  small: () => !$('#player').hidden, // beside the search field, when that is open
  nav: () => ($('#player').hidden ? undefined : false), // no bottom bar over a video
  // Without the subtitle panel the video's own buttons are at the bottom right.
  lift: () => (!$('#player').hidden && body.classList.contains('panel-closed') ? 76 : 0),
  actions() {
    if ($('#player').hidden) {
      return [
        // ttsu's Dictionary settings: the app opens them in the User tab.
        {
          label: 'Kamus',
          icon: ICONS.books,
          run: () => {
            location.href = 'https://appassets.androidplatform.net/settings?tab=Dictionary';
          },
        },
        ...(hasTorrents() ? [{ label: 'Magnet link', icon: ICONS.magnet, run: openMagnet }] : []),
        ...(canPickFolder() ? [{ label: 'Buka folder', icon: ICONS.folderOpen, run: () => void importFolder() }] : []),
        pickMedia,
      ];
    }
    return [
      ...(hasJimaku() ? [{ label: 'Cari di Jimaku', icon: ICONS.magnifyingGlass, run: () => void openJimaku() }] : []),
      { label: 'Ganti subtitle', icon: ICONS.folderOpen, tap: true, run: () => $('#subtitle-input').click() },
      ...(state.cues.length ? [{ label: 'Cari subtitle', icon: ICONS.textT, run: () => void openSearch() }] : []),
      {
        label: panelOpen() ? 'Tutup daftar' : 'Buka daftar',
        icon: ICONS.closedCaptioning,
        run: () => void togglePanel(),
      },
    ];
  },
};
