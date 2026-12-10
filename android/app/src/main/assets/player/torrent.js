// Online mode: play a video from a magnet link while it downloads (TorrentStreamer.kt).
// Only shown when the app provides the AnimeAppTorrent bridge.

import { icon } from './icons.js';
import { StoredFile } from './library.js';

const bridge = () => window.AnimeAppTorrent;
export const hasTorrents = () => Boolean(bridge());

const $ = (selector) => document.querySelector(selector);
let onPlay = () => {};
let waitingToPlay = null; // id added just now: play it as soon as its file list is known
let timer = 0;

function list() {
  try {
    return JSON.parse(bridge()?.list() || '[]');
  } catch (_) {
    return [];
  }
}

function status(id) {
  try {
    return JSON.parse(bridge()?.status(id) || 'null');
  } catch (_) {
    return null;
  }
}

/** A File stand-in for the Player (name, size, and byte ranges for the subtitle sync). */
function torrentFile(t) {
  return Object.assign(Object.create(StoredFile.prototype), { url: t.url, name: t.fileName, size: t.size, type: '' });
}

function play(t) {
  waitingToPlay = null;
  onPlay(torrentFile(t), t.url);
}

const megabytes = (bytes) => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;

function describe(t) {
  switch (t.state) {
    case 'error':
      return t.error || 'Gagal.';
    case 'metadata':
      return 'Mencari daftar file…';
    case 'finished':
      return `Selesai diunduh · ${megabytes(t.size)}`;
    default: {
      const percent = Math.floor((t.progress || 0) * 100);
      const rate = t.downloadRate ? ` · ${megabytes(t.downloadRate)}/dtk` : '';
      return `${percent}% dari ${megabytes(t.size)}${rate} · ${t.peers} peer`;
    }
  }
}

function item(t) {
  const li = document.createElement('li');
  li.className = 'history-item';

  const open = document.createElement('button');
  open.className = 'history-open';
  open.title = 'Putar';
  open.disabled = !t.url;

  const picture = document.createElement('div');
  picture.className = 'history-picture';
  picture.append(icon('film'));
  if (t.state === 'downloading' || t.state === 'finished') {
    const bar = document.createElement('div');
    bar.className = 'history-progress';
    bar.style.setProperty('--done', `${Math.max(2, Math.round((t.progress || 0) * 100))}%`);
    picture.append(bar);
  }

  const info = document.createElement('div');
  info.className = 'history-info';
  const name = document.createElement('div');
  name.className = 'history-name';
  name.textContent = (t.fileName || t.name).replace(/\.[^.]+$/, '');
  const detail = document.createElement('div');
  detail.className = 'history-detail';
  if (t.state === 'error') detail.classList.add('error');
  detail.textContent = describe(t);
  info.append(name, detail);
  open.append(picture, info);
  open.addEventListener('click', () => t.url && play(t));

  const remove = document.createElement('button');
  remove.className = 'icon-button history-more';
  remove.title = 'Hapus torrent dan filenya';
  remove.append(icon('xmark'));
  remove.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!confirm(`Hapus "${name.textContent}" beserta file yang sudah diunduh?`)) return;
    bridge()?.remove(t.id);
    renderOnline();
  });

  li.append(open, remove);
  return li;
}

/** Redraws the list. Returns true if there is at least one torrent. */
export function renderOnline() {
  if (!hasTorrents()) return false;
  const torrents = list();
  $('#online').hidden = torrents.length === 0;
  $('#torrent-list').replaceChildren(...torrents.map(item));
  const busy = torrents.some((t) => t.state === 'metadata' || t.state === 'downloading');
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
  if (waitingToPlay) {
    const t = status(waitingToPlay);
    if (t?.url) return play(t);
    if (!t || t.state === 'error') waitingToPlay = null;
  }
  renderOnline();
}

/** `play(file, url)` opens the video in the Player. */
export function setupOnline(play) {
  onPlay = play;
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
    $('#magnet-backdrop').hidden = true;
    waitingToPlay = id;
    renderOnline();
  });
  $('#magnet-input').addEventListener('input', (event) => event.target.setCustomValidity(''));
}
