// Collections: videos of the same anime grouped together, with its poster, banner and details.
//
// The anime and the episode are guessed from the file name ("[Group] Bakemonogatari - 01
// [1080p].mkv" -> "Bakemonogatari", episode 1). The title is looked up once on AniList
// (graphql.anilist.co, free, no account); its details and pictures are kept in IndexedDB, so the
// collections stay there without internet. Only the guessed title is sent, never the file.

import { storeAll, storeGet, storePut, updateEntry } from './library.js';

const API = 'https://graphql.anilist.co';
const SETTING = 'animeapp.player.anilist';
/** A title AniList did not know is asked again after this long. */
const RETRY_UNKNOWN_MS = 7 * 24 * 3600 * 1000;
/** Bumped when parseVideoName changes, so stored guesses are made again. */
const PARSE_VERSION = 1;

export const onlineInfoEnabled = () => localStorage.getItem(SETTING) !== 'off';

// ---------------------------------------------------------------------------
// File name -> title and episode
// ---------------------------------------------------------------------------

/** Words of release names that are not part of the title. */
const NOISE =
  /\b(?:\d{3,4}p|[48]k|x26[45]|h\.?26[45]|hevc|avc|av1|10[- ]?bit|8[- ]?bit|hdr|bd(?:rip)?|blu-?ray|web(?:-?dl|-?rip)?|dvd(?:rip)?|tv(?:rip)?|aac(?:2\.0)?|flac|opus|ac3|dts|dual[- ]audio|multi[- ]?subs?|raw|batch|complete|uncensored|v\d)\b/gi;

/**
 * { title, episode, season, key } from a file name. `key` groups files of one anime
 * ("Bakemonogatari - 01" and "bakemonogatari_02" share it); `episode` is null when there is none.
 */
export function parseVideoName(fileName) {
  let text = String(fileName || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  text = text.replace(/\[[^\]]*\]|【[^】]*】|\{[^}]*\}/g, ' ');
  const noise = new RegExp(NOISE.source, 'i');
  text = text.replace(/\(([^)]*)\)/g, (all, inside) => (noise.test(inside) || /^[0-9a-f]{8}$/i.test(inside) ? ' ' : all));
  text = text.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

  let title = text;
  let episode = null;
  let season = 1;
  const patterns = [
    [/^(.*?)\s*\bS(\d{1,2})\s*E(\d{1,4})\b/i, (m) => ((season = +m[2]), +m[3])],
    [/^(.*?)\s*第\s*(\d{1,4})\s*[話话集回]/, (m) => +m[2]],
    [/^(.*?)\s+[-–—~]\s+(?:ep(?:isode)?\.?\s*)?(\d{1,4})(?:v\d)?(?=\s|$)/i, (m) => +m[2]],
    [/^(.*?)\s+(?:ep(?:isode)?\.?|e|#)\s*(\d{1,4})(?:v\d)?\b/i, (m) => +m[2]],
    [/^(.*?)\s+(\d{1,3})(?:v\d)?(?=\s|$)/, (m) => +m[2]],
  ];
  for (const [pattern, read] of patterns) {
    const match = pattern.exec(text);
    if (match && match[1].trim()) {
      title = match[1];
      episode = read(match);
      break;
    }
  }
  const seasonMatch = /\s+(?:S(\d{1,2})|season\s*(\d{1,2})|(\d)(?:st|nd|rd|th)\s+season)$/i.exec(title);
  if (seasonMatch) {
    season = +(seasonMatch[1] || seasonMatch[2] || seasonMatch[3]);
    title = title.slice(0, seasonMatch.index);
  }
  title = title.replace(/\(\s*(?:19|20)\d\d\s*\)/g, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '').trim() || text;
  const search = season > 1 ? `${title} season ${season}` : title;
  const key = search.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return { title, episode, season, search, key };
}

// ---------------------------------------------------------------------------
// AniList
// ---------------------------------------------------------------------------

const MEDIA_FIELDS = `id format seasonYear episodes status genres averageScore
  title { romaji native english } description(asHtml: false)
  coverImage { extraLarge large color } bannerImage`;

/** Up to `count` anime AniList finds for `query`, best match first. */
export async function searchAnime(query, count = 8) {
  const response = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      query: `query ($search: String, $count: Int) { Page(perPage: $count) {
        media(search: $search, type: ANIME, sort: SEARCH_MATCH) { ${MEDIA_FIELDS} } } }`,
      variables: { search: query, count },
    }),
  });
  if (!response.ok) throw new Error(`AniList ${response.status}`);
  const json = await response.json();
  return json?.data?.Page?.media || [];
}

async function download(url) {
  if (!url) return null;
  try {
    const response = await fetch(url);
    return response.ok ? await response.blob() : null;
  } catch (_) {
    return null;
  }
}

/** AniList's description, as plain text. */
function plainText(html) {
  const box = document.createElement('div');
  box.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  return box.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

/** Keeps one anime (details + pictures) on the phone. */
export async function saveSeries(media) {
  const [cover, banner] = await Promise.all([
    download(media.coverImage?.extraLarge || media.coverImage?.large),
    download(media.bannerImage),
  ]);
  const series = {
    id: media.id,
    title: media.title || {},
    format: media.format || '',
    year: media.seasonYear || null,
    episodes: media.episodes || null,
    genres: media.genres || [],
    score: media.averageScore || null,
    description: plainText(media.description),
    color: media.coverImage?.color || null,
    cover,
    banner,
    savedAt: Date.now(),
  };
  await storePut('series', series);
  return series;
}

/** Ties a title (its key) to an anime, or to none (`seriesId` null). */
export async function chooseSeries(key, media, manual = true) {
  if (media) await saveSeries(media);
  await storePut('lookups', { key, seriesId: media ? media.id : null, manual, checkedAt: Date.now() });
}

// ---------------------------------------------------------------------------
// Grouping the watch history
// ---------------------------------------------------------------------------

/** Adds the guessed title and episode to entries that don't have them yet. */
async function describeEntries(entries) {
  for (const entry of entries) {
    if (entry.parseVersion === PARSE_VERSION) continue;
    const parsed = parseVideoName(entry.name);
    Object.assign(entry, { seriesKey: parsed.key, seriesSearch: parsed.search, episode: parsed.episode, parseVersion: PARSE_VERSION });
    await updateEntry(entry.id, {
      seriesKey: parsed.key,
      seriesSearch: parsed.search,
      episode: parsed.episode,
      parseVersion: PARSE_VERSION,
    }).catch(() => {});
  }
}

/**
 * Splits the history into collections and single videos:
 * { collections: [{ series, entries }], single: [entry] }. Entries stay newest first;
 * collections are ordered by their newest video.
 */
export async function groupHistory(entries) {
  await describeEntries(entries);
  const [lookups, allSeries] = await Promise.all([storeAll('lookups'), storeAll('series')]);
  const seriesOfKey = new Map(lookups.map((lookup) => [lookup.key, lookup.seriesId]));
  const seriesById = new Map(allSeries.map((series) => [series.id, series]));
  const byId = new Map();
  const single = [];
  for (const entry of entries) {
    const series = seriesById.get(seriesOfKey.get(entry.seriesKey));
    if (!series) {
      single.push(entry);
      continue;
    }
    if (!byId.has(series.id)) byId.set(series.id, { series, entries: [] });
    byId.get(series.id).entries.push(entry);
  }
  return { collections: [...byId.values()], single };
}

let identifying = null;

/**
 * Looks up on AniList the titles of the history not known yet (one request per title, in
 * order). Resolves to true when something new was found, so the list can be drawn again.
 */
export function identifyHistory(entries) {
  identifying ??= (async () => {
    if (!onlineInfoEnabled() || navigator.onLine === false) return false;
    await describeEntries(entries);
    let found = false;
    const asked = new Set();
    for (const entry of entries) {
      const key = entry.seriesKey;
      if (!key || asked.has(key)) continue;
      asked.add(key);
      const known = await storeGet('lookups', key);
      if (known && (known.seriesId !== null || known.manual || Date.now() - known.checkedAt < RETRY_UNKNOWN_MS)) continue;
      try {
        const results = await searchAnime(entry.seriesSearch || key, 3);
        await chooseSeries(key, results[0] || null, false);
        if (results[0]) found = true;
      } catch (_) {
        break; // offline or AniList busy: try again next time
      }
    }
    return found;
  })().finally(() => {
    identifying = null;
  });
  return identifying;
}

// ---------------------------------------------------------------------------
// Pictures and words for the screens
// ---------------------------------------------------------------------------

const pictureUrls = new Map();
/** An address for a kept picture (Blob), made once per picture. */
export function pictureUrl(blob) {
  if (!blob) return '';
  if (!pictureUrls.has(blob)) pictureUrls.set(blob, URL.createObjectURL(blob));
  return pictureUrls.get(blob);
}

/** The name shown for an anime: Japanese first, as the app is for learning it. */
export const seriesTitle = (series) => series.title.native || series.title.romaji || series.title.english || '';
export const seriesSubtitle = (series) => {
  const other = series.title.romaji || series.title.english || '';
  return other && other !== seriesTitle(series) ? other : '';
};

const FORMATS = { TV: 'TV', TV_SHORT: 'TV pendek', MOVIE: 'Film', SPECIAL: 'Spesial', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Musik' };
/** "TV · 2009 · 15 ep" */
export function seriesFacts(series) {
  return [FORMATS[series.format] || series.format, series.year, series.episodes ? `${series.episodes} ep` : '']
    .filter(Boolean)
    .join(' · ');
}
