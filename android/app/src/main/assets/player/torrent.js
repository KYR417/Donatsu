// Online mode: play videos from a magnet link while they download (TorrentStreamer.kt).
// Only shown when the app provides the AnimeAppTorrent bridge.
//
// As soon as its file list is known, every chosen video becomes an entry of the watch history
// (library.js), so it joins its anime's collection like a video from the phone. A link with one
// video starts playing; of one with several (a whole season) the user chooses the episodes first.
// The list here shows what is downloading right now.

import { episodeTitles, parseVideoName } from './collections.js';
import { icon } from './icons.js';
import { addVideos, folderWorks, freeSpace } from './import.js';
import { getEntry, removeEntry, torrentUri } from './library.js';

const bridge = () => window.AnimeAppTorrent;
export const hasTorrents = () => Boolean(bridge());

const $ = (selector) => document.querySelector(selector);
let onPlay = () => {};
let onChange = () => {};
let onChosen = () => {};
let nameOf = () => '';
let waiting = null; // id added just now: played (or announced) as soon as its file list is known
let timer = 0;
let lastStates = '';

function list() {
  try {
    return JSON.parse(bridge()?.list() || '[]');
  } catch (_) {
    return [];
  }
}

/**
 * Which collection the videos of a torrent belong to. Several: one collection, like a folder.
 * One episode: together with the other single ones of the same title.
 */
function worksOf(torrent, videos) {
  if (videos.length > 1) return folderWorks(`torrent ${torrent.id}`, torrent.name, videos);
  const { key, search, episode, bare } = parseVideoName(videos[0].name);
  if (episode === null || bare) return null;
  const root = `torrents ${key}`;
  return new Map([[videos[0], { key: root, root, folder: search, sub: '', search, name: search }]]);
}

/** Gives every video that was asked for its entry in the watch history. */
export async function rememberTorrents() {
  for (const torrent of list()) {
    const videos = torrent.videos.map(({ index, name, size, folder }) => ({ uri: torrentUri(torrent.id, index), name, size, folder }));
    const known = await Promise.all(videos.map((video) => getEntry(video.uri)));
    const missing = videos.filter((_, i) => !known[i] && torrent.videos[i].state !== 'idle');
    if (missing.length) await addVideos(missing, [], { works: worksOf(torrent, videos) });
  }
}

export const megabytes = (bytes) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;

const loading = (torrent) => torrent.videos.filter((video) => video.state === 'downloading');

function describe(torrent) {
  if (torrent.state === 'error') return torrent.error || 'Gagal.';
  if (torrent.state === 'metadata') return 'Mencari daftar file…';
  const videos = loading(torrent);
  if (!videos.length) return `${torrent.videos.length} video · ketuk untuk memilih`;
  const size = videos.reduce((sum, v) => sum + v.size, 0);
  const done = videos.reduce((sum, v) => sum + v.done, 0);
  const rate = torrent.downloadRate ? ` · ${megabytes(torrent.downloadRate)}/dtk` : '';
  return `${Math.floor((done / (size || 1)) * 100)}% dari ${megabytes(size)}${rate} · ${torrent.peers || 0} peer`;
}

function item(torrent) {
  const videos = loading(torrent);
  const several = torrent.videos.length > 1;
  const li = document.createElement('li');
  li.className = 'history-item';

  const open = document.createElement('button');
  open.className = 'history-open';
  open.title = 'Putar';
  open.disabled = !torrent.videos.length;

  const picture = document.createElement('div');
  picture.className = 'history-picture';
  picture.append(icon('film'));
  if (videos.length) {
    const share = videos.reduce((sum, v) => sum + v.done, 0) / (videos.reduce((sum, v) => sum + v.size, 0) || 1);
    const bar = document.createElement('div');
    bar.className = 'history-progress';
    bar.style.setProperty('--done', `${Math.max(2, Math.round(share * 100))}%`);
    picture.append(bar);
  }

  const info = document.createElement('div');
  info.className = 'history-info';
  const name = document.createElement('div');
  name.className = 'history-name';
  // The anime's own name once it is known, else that of the file.
  name.textContent =
    nameOf((videos.length ? videos : torrent.videos).map((video) => torrentUri(torrent.id, video.index))) ||
    (videos.length === 1 ? videos[0].name : torrent.name).replace(/\.(mkv|mp4|webm|m4v|mov|avi|ts)$/i, '');
  const detail = document.createElement('div');
  detail.className = 'history-detail';
  if (torrent.state === 'error') detail.classList.add('error');
  detail.textContent = describe(torrent);
  info.append(name, detail);
  if (videos.length > 1) {
    const count = document.createElement('div');
    count.className = 'history-detail';
    count.textContent = `${videos.length} video`;
    info.append(count);
  }
  open.append(picture, info);
  open.addEventListener('click', () => (videos.length ? onPlay(torrentUri(torrent.id, videos[0].index)) : openPicker(torrent)));

  const remove = document.createElement('button');
  remove.className = 'icon-button history-more';
  remove.title = several ? 'Hentikan unduhan' : 'Hapus torrent dan filenya';
  remove.append(icon('xmark'));
  remove.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (several && videos.length) {
      if (!confirm(`Hentikan dan hapus ${videos.length} video yang belum selesai diunduh?`)) return;
    } else if (!confirm(`Hapus "${name.textContent}" beserta file yang sudah diunduh?`)) return;
    for (const video of videos) await removeEntry(torrentUri(torrent.id, video.index), 'menu');
    if (!several || !videos.length) bridge().remove(torrent.id); // also one whose file list never came
    onChange();
  });

  li.append(open, remove);
  return li;
}

// ---- The sheet: the link, then the episodes in it ------------------------------

let picking = null; // the torrent whose episodes are shown

function sheetStatus(text) {
  $('#magnet-status').textContent = text;
  $('#magnet-status').hidden = !text;
}
/** The sheet as it opens: only the link. */
export function resetSheet() {
  waiting = null;
  picking = null;
  sheetStatus('');
  $('#magnet-title').textContent = 'Putar dari magnet link';
  $('#magnet-link').hidden = false;
  $('#torrent-picker').hidden = true;
}
function closeSheet() {
  $('#magnet-backdrop').hidden = true;
  resetSheet();
}

const choices = () => [...document.querySelectorAll('#torrent-files input:not(:disabled)')];

function countChosen() {
  const boxes = choices();
  const chosen = boxes.filter((box) => box.checked);
  $('#torrent-all').checked = boxes.length > 0 && chosen.length === boxes.length;
  $('#torrent-all').disabled = boxes.length === 0;
  const size = chosen.reduce((sum, box) => sum + Number(box.dataset.size), 0);
  const free = freeSpace();
  const full = free >= 0 && free < size + 200 * 1024 ** 2;
  sheetStatus(full ? `Ruang HP tidak cukup. Tersisa ${megabytes(free)}.` : '');
  $('#torrent-go').disabled = !chosen.length || full;
  $('#torrent-go').textContent = chosen.length ? `Unduh ${chosen.length} video · ${megabytes(size)}` : 'Unduh';
}

/** Lets the user choose among the videos of a torrent; what is here already stays ticked. */
function openPicker(torrent) {
  resetSheet();
  picking = torrent;
  $('#magnet-title').textContent = 'Pilih episode';
  $('#magnet-link').hidden = true;
  $('#torrent-picker').hidden = false;
  $('#magnet-backdrop').hidden = false;
  const byName = [...torrent.videos].sort((a, b) => `${a.folder}/${a.name}`.localeCompare(`${b.folder}/${b.name}`, undefined, { numeric: true }));
  $('#torrent-files').replaceChildren(...byName.map((video) => {
    const li = document.createElement('li');
    const row = document.createElement('label');
    row.className = 'torrent-file';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = video.index;
    box.dataset.size = video.size;
    if (video.state !== 'idle') box.checked = box.disabled = true;
    const text = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'torrent-file-name';
    name.translate = false;
    name.textContent = video.name.replace(/\.[^.]+$/, '');
    name.dataset.file = video.name;
    const size = document.createElement('div');
    size.className = 'torrent-file-size';
    size.textContent = video.state === 'idle' ? megabytes(video.size) : `${megabytes(video.size)} · sudah ada`;
    text.append(name, size);
    row.append(box, text);
    li.append(row);
    return li;
  }));
  $('#torrent-files').scrollTop = 0;
  countChosen();
  // The file names show at once; the episodes' own titles take their place when they are known.
  episodeTitles(byName.map((video) => video.name)).then((titles) => {
    if (picking !== torrent) return;
    for (const name of document.querySelectorAll('#torrent-files .torrent-file-name')) {
      const title = titles.get(name.dataset.file);
      if (title) name.textContent = title;
    }
  }).catch(() => {}); // offline: the file names stay
}

/** For a collection: opens the picker of the torrent its videos came from, or null. */
export function episodePicker(uris) {
  if (!hasTorrents()) return null;
  const torrent = list().find((t) => t.videos.some((v) => v.state === 'idle') && t.videos.some((v) => uris.includes(torrentUri(t.id, v.index))));
  return torrent ? () => openPicker(torrent) : null;
}

const statesOf = (torrents) => torrents.map((t) => `${t.id} ${t.state} ${t.videos.map((v) => v.state)}`).join();

/** Redraws the list. Returns true if anything is downloading (or failed). */
export function renderOnline() {
  if (!hasTorrents()) return false;
  const all = list();
  lastStates = statesOf(all);
  // Downloading, failed, or nothing chosen yet.
  const torrents = all.filter((t) => t.state !== 'ready' || loading(t).length || t.videos.every((v) => v.state === 'idle'));
  $('#online').hidden = torrents.length === 0;
  $('#torrent-list').replaceChildren(...torrents.map(item));
  const busy = waiting || torrents.some((t) => t.state === 'metadata' || loading(t).length);
  clearInterval(timer);
  timer = busy && !$('#start').hidden ? setInterval(tick, 1000) : 0;
  return torrents.length > 0;
}

function tick() {
  if ($('#start').hidden) {
    clearInterval(timer);
    timer = 0;
    return;
  }
  const all = list();
  const added = waiting && all.find((t) => t.id === waiting);
  if (waiting && (!added || added.state !== 'metadata')) {
    waiting = null;
    if (added?.videos.length === 1) {
      closeSheet();
      void rememberTorrents().then(() => onPlay(torrentUri(added.id, added.videos[0].index)));
    } else if (added?.videos.length) openPicker(added);
    else sheetStatus(added?.error || 'Gagal.');
  }
  // A file list just known, or a download complete: the collections change too.
  if (statesOf(all) !== lastStates) onChange();
  else renderOnline();
}

/**
 * `play(entryId)` opens a video in the Player; `change()` redraws all the lists;
 * `chosen(entryId)`: episodes of a torrent were chosen, this is the first;
 * `named(uris)`: what to call these videos, '' when their anime is not known.
 */
export function setupOnline({ play, change, chosen, named }) {
  onPlay = play;
  onChange = change;
  onChosen = chosen;
  nameOf = named;
  if (!hasTorrents()) return;
  $('#magnet-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#magnet-input');
    const id = bridge().add(input.value);
    if (!id) {
      input.setCustomValidity('Ini bukan magnet link (harus diawali "magnet:?").');
      input.reportValidity();
      return;
    }
    input.value = '';
    input.blur();
    waiting = id;
    sheetStatus('Mencari daftar file…');
    renderOnline();
    if (!timer) timer = setInterval(tick, 1000); // known already: the next tick opens it
  });
  $('#magnet-input').addEventListener('input', (event) => event.target.setCustomValidity(''));
  $('#torrent-all').addEventListener('change', (event) => {
    for (const box of choices()) box.checked = event.target.checked;
    countChosen();
  });
  $('#torrent-files').addEventListener('change', countChosen);
  $('#torrent-go').addEventListener('click', async () => {
    const indexes = choices().filter((box) => box.checked).map((box) => Number(box.value));
    if (!indexes.length) return;
    bridge().want(picking.id, JSON.stringify(indexes));
    const first = torrentUri(picking.id, indexes[0]);
    await rememberTorrents();
    onChosen(first);
  });
}
