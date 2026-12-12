// Adding many videos at once: several files from the picker, a whole folder, or a .zip.
// The app (MediaLibrary.kt) scans folders and zips and unpacks compressed videos; here the
// videos go into the watch history, each with its subtitle when one is found beside it.

import { getEntry, isAvailable, listHistory, mediaUrl, saveEntry, thumbnail, trimHistory, updateEntry } from './library.js';
import { parseVideoName } from './collections.js';
import { readSubtitleText } from './subtitles.js';

const bridge = () => window.AnimeAppMedia;

const MAX_SUBTITLE = 20 * 1024 * 1024;

export const SUBTITLE = /\.(srt|vtt|ass|ssa)$/i;
export const ZIP = /\.zip$/i;
export const OTHER_ARCHIVE = /\.(rar|7z|tar|gz|xz|bz2)$|\.r\d\d$/i;

// ---------------------------------------------------------------------------
// Talking to the app: each request is answered by the page event "animeapp-media"
// ---------------------------------------------------------------------------

let nextRequest = 1;
const waiting = new Map();
window.addEventListener('animeapp-media', (event) => {
  const detail = event.detail || {};
  const job = waiting.get(String(detail.request));
  if (!job) return;
  if (detail.type === 'progress') {
    job.progress?.(detail.done, detail.total);
    return;
  }
  waiting.delete(String(detail.request));
  job.resolve(detail);
});

function ask(start, progress) {
  const request = String(nextRequest++);
  return new Promise((resolve, reject) => {
    waiting.set(request, { resolve, progress });
    try {
      start(request);
    } catch (error) {
      waiting.delete(request);
      reject(error);
    }
  });
}

export const canPickFolder = () => typeof bridge()?.pickFolder === 'function';
/** {cancelled} or {name, items: [{uri, name, size, kind, folder, packed?}]} or {error}. */
export const pickFolder = () => ask((request) => bridge().pickFolder(request));
/** {items} or {error}. */
export const scanArchive = (uri) => ask((request) => bridge().scanArchive(request, uri));
/** Unpacks compressed videos; {items: [{from, uri, name, size}], cancelled?, error?}. */
export const unpack = (items, folder, progress) =>
  ask((request) => bridge().extract(request, JSON.stringify(items.map(({ uri, name, target }) => ({ uri, name, target }))), folder), progress);
export const stopUnpacking = () => bridge()?.cancelExtract();
export const freeSpace = () => {
  try {
    return Number(bridge()?.freeSpace() ?? -1);
  } catch (_) {
    return -1;
  }
};

// ---------------------------------------------------------------------------
// Which subtitle belongs to which video
// ---------------------------------------------------------------------------

const LANGUAGES = 'ja|jp|jpn|japanese|en|eng|english|id|ind|indonesian|zh|chs|cht|sc|tc|ko|kor';
const LANGUAGE_TAIL = new RegExp(`(?:[ ._-](?:${LANGUAGES})(?:[-_](?:${LANGUAGES}))*|[ .](?:forced|sdh|default|full|signs))+$`, 'i');
const JAPANESE = /(?:^|[ ._\-[(])(?:ja|jp|jpn|japanese|日本語)(?:$|[ ._\-\])])/i;

const stem = (name) => name.replace(/\.[^.]+$/, '');
const baseName = (name) => stem(name).replace(LANGUAGE_TAIL, '').trim().toLowerCase();

/**
 * Video -> subtitle: the same name (apart from a language tag such as ".ja"), else the same
 * title and episode number, else (one title on each side) the same episode number.
 * With several fitting subtitles the Japanese one wins.
 */
export function pairSubtitles(videos, subtitles) {
  const pairs = new Map();
  if (!subtitles.length) return pairs;
  const info = new Map([...videos, ...subtitles].map((item) => [item, parseVideoName(item.name)]));
  const best = (list) => list.find((s) => JAPANESE.test(stem(s.name))) || list[0];
  const oneTitle = (list) => new Set(list.map((item) => info.get(item).key)).size === 1;
  const byEpisodeOnly = oneTitle(videos) && oneTitle(subtitles);
  for (const video of videos) {
    const base = baseName(video.name);
    let found = subtitles.filter((s) => baseName(s.name) === base);
    const { key, episode } = info.get(video);
    if (!found.length && episode !== null) {
      found = subtitles.filter((s) => info.get(s).episode === episode && (byEpisodeOnly || info.get(s).key === key));
    }
    if (found.length) pairs.set(video, best(found));
  }
  if (videos.length === 1 && !pairs.size) pairs.set(videos[0], best(subtitles));
  return pairs;
}

/** The text of a subtitle: a picked File, or a file in a folder or zip (read through /media). */
async function subtitleText(subtitle) {
  // A subtitle is a few hundred KB; something far bigger is not one.
  if ((subtitle.file?.size ?? subtitle.size ?? 0) > MAX_SUBTITLE) throw new Error('too big');
  if (subtitle.file) return readSubtitleText(subtitle.file);
  const response = await fetch(mediaUrl(subtitle.uri));
  if (!response.ok) throw new Error('unreadable');
  return readSubtitleText(new File([await response.blob()], subtitle.name));
}

/**
 * Puts the videos [{uri, name, size, type?}] into the watch history (a video already there
 * keeps where you stopped), with their subtitles [{name, file} | {name, uri}].
 * Returns how many were new.
 */
/**
 * A picked folder is one anime: { key, search, name } for its videos. The title to look up is
 * the one most of its file names share (a folder may be called "Anime" or "Download"), else
 * the folder's own name.
 */
export function folderWork(tree, folderName, videos) {
  const counts = new Map();
  for (const video of videos) {
    const parsed = parseVideoName(video.name);
    if (parsed.episode === null || parsed.bare) continue;
    counts.set(parsed.search, (counts.get(parsed.search) || 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  const search = best ? best[0] : parseVideoName(folderName).search || folderName;
  return { key: `folder ${tree || folderName}`, search, name: best ? best[0] : folderName };
}

/** `work`: from folderWork, when all the videos are one anime (a picked folder). */
export async function addVideos(videos, subtitles, work = null) {
  const pairs = pairSubtitles(videos, subtitles);
  const now = Date.now();
  // The same file from another place (e.g. the zip and its unpacked folder): only once.
  const known = new Map((await listHistory()).map((entry) => [`${entry.name}|${entry.size}`, entry]));
  let added = 0;
  for (const [index, video] of videos.entries()) {
    const twin = known.get(`${video.name}|${video.size}`);
    if (twin && twin.uri !== video.uri && isAvailable(twin.uri)) continue;
    const existing = await getEntry(video.uri);
    const entry = existing || {
      id: video.uri,
      uri: video.uri,
      position: 0,
      duration: 0,
      subtitle: null,
      syncedCues: null,
      offsetMs: 0,
      thumbnail: null,
      addedAt: now,
      // In the order given (a folder lists episode 1 first): newer = higher in the list.
      watchedAt: now - index,
    };
    Object.assign(entry, { name: video.name, size: video.size, type: video.type || '' });
    if (work) entry.work = work;
    if (!existing) added++;
    const subtitle = pairs.get(video);
    if (subtitle && !entry.subtitle) {
      try {
        entry.subtitle = { name: subtitle.name, text: await subtitleText(subtitle) };
      } catch (_) {
        // The video still comes in; a subtitle can be chosen later.
      }
    }
    await saveEntry(entry);
  }
  await trimHistory();
  return added;
}

// ---------------------------------------------------------------------------
// Pictures and lengths for videos that were added but not watched yet
// ---------------------------------------------------------------------------

const queue = new Set();
let working = false;

/**
 * Looks at each video without picture or length once (a hidden player jumps to about a third
 * of it), one after the other. `busy()`: wait (a video is playing). `changed(entry)`: redraw.
 */
export function describeLater(entries, { busy, changed }) {
  for (const entry of entries) if (!entry.thumbnail || !entry.duration) queue.add(entry.id);
  if (!working && queue.size) void work(busy, changed);
}

async function work(busy, changed) {
  working = true;
  const probe = document.createElement('video');
  probe.muted = true;
  probe.preload = 'auto';
  probe.playsInline = true;
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:-10px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(probe);
  try {
    while (queue.size) {
      const [id] = queue;
      queue.delete(id);
      while (busy()) await new Promise((resolve) => setTimeout(resolve, 1500));
      const entry = await getEntry(id);
      if (!entry || (entry.thumbnail && entry.duration) || !isAvailable(entry.uri)) continue;
      const seen = await look(probe, mediaUrl(entry.uri));
      if (!seen) continue;
      const changes = {};
      if (!entry.duration && seen.duration) changes.duration = seen.duration;
      if (!entry.thumbnail && seen.picture) changes.thumbnail = seen.picture;
      const updated = await updateEntry(id, changes);
      if (updated) changed(updated);
    }
  } finally {
    probe.removeAttribute('src');
    probe.load();
    probe.remove();
    working = false;
  }
}

function look(probe, url) {
  return new Promise((resolve) => {
    let duration = 0;
    const finish = (picture) => {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onseeked = probe.onerror = null;
      resolve(duration || picture ? { duration, picture } : null);
    };
    const timer = setTimeout(() => finish(null), 20000);
    probe.onerror = () => finish(null);
    probe.onloadedmetadata = () => {
      duration = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (!duration) return finish(null);
      probe.currentTime = Math.min(duration * 0.3, duration - 1);
    };
    // The frame may need a moment after the jump before it can be drawn.
    probe.onseeked = () => setTimeout(() => finish(thumbnail(probe)), 120);
    probe.src = url;
  });
}
