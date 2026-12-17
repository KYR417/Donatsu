// Watch history: what was watched, where you stopped, and its subtitle, kept in IndexedDB.
// The video itself stays where it is on the phone: the app (MediaLibrary.kt) keeps a lasting
// permission to read it, and plays it from /media?u=<uri>.
// A video from a magnet link (torrent.js) is an entry like any other; its uri is "torrent:<id>/<index>".

const bridge = () => window.AnimeAppMedia;
const DB_NAME = 'animeapp-player';
const STORE = 'history';
const MAX_ENTRIES = 500;
const REMOVED_LOG = 'animeapp.player.removed';

export const hasLibrary = () => Boolean(bridge());

// "torrent:<id>/<index of the file in it>"
const TORRENT = /^torrent:(.+)\/(\d+)$/;
export const torrentUri = (id, index) => `torrent:${id}/${index}`;
export const isTorrent = (uri) => TORRENT.test(uri || '');
const torrents = () => window.AnimeAppTorrent;

/** A video from a magnet link: { name, size, done, state: 'idle' | 'downloading' | 'finished', url? }. */
export function torrentVideo(uri) {
  const [, id, index] = TORRENT.exec(uri) || [];
  try {
    const { videos } = JSON.parse(torrents()?.status(id) || 'null') || {};
    return videos?.find((v) => v.index === Number(index)) || null;
  } catch (_) {
    return null;
  }
}
export function wantTorrentVideos(uris) {
  const byId = new Map();
  for (const uri of uris) {
    const [, id, index] = TORRENT.exec(uri) || [];
    if (id) byId.set(id, [...(byId.get(id) || []), Number(index)]);
  }
  for (const [id, indexes] of byId) torrents()?.want(id, JSON.stringify(indexes));
}
/** All of the video is on the phone (one from a magnet link may still be on its way). */
export const isComplete = (uri) => !isTorrent(uri) || torrentVideo(uri)?.state === 'finished';

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'id' });
      // Anime info from AniList (collections.js): one record per series, and which series a
      // title from a file name belongs to.
      if (!database.objectStoreNames.contains('series')) database.createObjectStore('series', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('lookups')) database.createObjectStore('lookups', { keyPath: 'key' });
      // Episode titles and pictures (Kitsu), one record per series.
      if (!database.objectStoreNames.contains('episodes')) database.createObjectStore('episodes', { keyPath: 'seriesId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function run(mode, action, storeName = STORE) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
  });
}

/** Other stores of the same database ('series', 'lookups'). */
export const storeGet = (storeName, key) => run('readonly', (store) => store.get(key), storeName);
export const storeAll = async (storeName) => (await run('readonly', (store) => store.getAll(), storeName)) || [];
export const storePut = (storeName, value) => run('readwrite', (store) => store.put(value), storeName);

/** All entries, most recently watched first. */
export async function listHistory() {
  const all = (await run('readonly', (store) => store.getAll())) || [];
  return all.sort((a, b) => b.watchedAt - a.watchedAt);
}

export const getEntry = (id) => run('readonly', (store) => store.get(id));

export async function saveEntry(entry) {
  await run('readwrite', (store) => store.put(entry));
}

/** Merges `changes` into the stored entry (if it still exists). */
export async function updateEntry(id, changes) {
  const entry = await getEntry(id);
  if (!entry) return null;
  Object.assign(entry, changes);
  await saveEntry(entry);
  return entry;
}

/**
 * Deletes an entry; a video from a magnet link also leaves the phone, since only this app has
 * it. `reason` ('menu', 'group', 'not-a-video', 'trim') goes into a short log
 * (localStorage animeapp.player.removed, last 30), so a video that left the list can be explained.
 */
export async function removeEntry(id, reason = '') {
  const entry = await getEntry(id);
  try {
    const log = JSON.parse(localStorage.getItem(REMOVED_LOG) || '[]');
    log.push({ name: entry?.name || id, reason, at: new Date().toISOString() });
    localStorage.setItem(REMOVED_LOG, JSON.stringify(log.slice(-30)));
  } catch (_) {
    // The log is only a help; deleting goes on without it.
  }
  await run('readwrite', (store) => store.delete(id));
  const [, torrent, index] = TORRENT.exec(entry?.uri || '') || [];
  if (torrent) torrents()?.removeVideo(torrent, Number(index));
  else if (entry?.uri) bridge()?.forget(entry.uri);
}

/** Drops the oldest entries beyond MAX_ENTRIES (never a download: that would delete the video). */
export async function trimHistory() {
  const all = (await listHistory()).filter((entry) => !isTorrent(entry.uri));
  for (const old of all.slice(MAX_ENTRIES)) await removeEntry(old.id, 'trim');
}

/** The phone's address (uri) of a file the picker just returned, if the app knows it. */
export function pickedUri(file) {
  try {
    const picked = JSON.parse(bridge()?.lastPicked() || '[]');
    const same = picked.filter((p) => p.name === file.name);
    const match = same.find((p) => p.size === file.size) || (same.length === 1 ? same[0] : null);
    return match?.uri || null;
  } catch (_) {
    return null;
  }
}

export const isAvailable = (uri) => {
  if (isTorrent(uri)) return Boolean(torrentVideo(uri));
  try {
    return Boolean(bridge()?.isAvailable(uri));
  } catch (_) {
    return false;
  }
};

export function mediaUrl(uri) {
  const [, id, index] = TORRENT.exec(uri) || [];
  return id ? `/torrent?id=${encodeURIComponent(id)}&f=${index}` : `/media?u=${encodeURIComponent(uri)}`;
}

/**
 * A stand-in for File for a video in the history: name, size, slice() and arrayBuffer()
 * read byte ranges from /media (used by the subtitle sync).
 */
export class StoredFile {
  constructor({ uri, name, size, type = '' }) {
    this.url = mediaUrl(uri);
    this.name = name;
    this.size = size;
    this.type = type;
  }
  slice(start, end) {
    const url = this.url;
    const last = Math.min(end ?? this.size, this.size) - 1;
    return {
      arrayBuffer: async () => {
        if (last < start) return new ArrayBuffer(0);
        const response = await fetch(url, { headers: { Range: `bytes=${start}-${last}` } });
        if (!response.ok) throw new Error('Video tidak bisa dibaca.');
        return response.arrayBuffer();
      },
    };
  }
  async arrayBuffer() {
    const response = await fetch(this.url);
    if (!response.ok) throw new Error('Video tidak bisa dibaca.');
    return response.arrayBuffer();
  }
}

/** Small JPEG of the frame on screen, for the history list. */
export function thumbnail(video, width = 320) {
  if (!video.videoWidth) return null;
  const height = Math.round((video.videoHeight / video.videoWidth) * width);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    canvas.getContext('2d').drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch (_) {
    return null;
  }
}

/** The frame on screen, sharp enough for the wide "Lanjutkan" card. A Blob: read from the disk only when shown. */
export function scene(video) {
  const url = thumbnail(video, Math.min(960, video.videoWidth));
  if (!url) return null;
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/jpeg' });
}
