// Collections: videos of the same anime grouped together, with its poster, banner and details.
//
// The anime and the episode are guessed from the file name ("[Group] Bakemonogatari - 01
// [1080p].mkv" -> "Bakemonogatari", episode 1). The title is looked up once on AniList
// (graphql.anilist.co, free, no account); its details and pictures are kept in IndexedDB, so the
// collections stay there without internet. Only the guessed title is sent, never the file.
//
// Matching to the details: an episode number past the end of a season ("Shingeki no Kyojin -
// 30" when season 1 has 25) moves on to the sequel AniList names (season 2, episode 5). Each
// episode on the phone gets its title, airing date and picture from Kitsu (kitsu.io, free, no
// account), found through the AniList number.

import { storeAll, storeGet, storePut, updateEntry } from './library.js';

const API = 'https://graphql.anilist.co';
const KITSU = 'https://kitsu.io/api/edge';
const SETTING = 'animeapp.player.anilist';
/** A title AniList did not know is asked again after this long. */
const RETRY_UNKNOWN_MS = 7 * 24 * 3600 * 1000;
/** Bumped when parseVideoName changes, so stored guesses are made again. */
const PARSE_VERSION = 2;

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
  // A name that is only the episode ("ep1", "Episode 03", "第5話"), as in a folder of one anime:
  // no title in it (`bare`), the folder says which anime it is.
  const bare = /^(?:ep(?:isode)?\.?\s*|e|#|第\s*)?(\d{1,4})(?:\s*[話话集回])?$/i.exec(text);
  if (bare) {
    const key = text.toLowerCase();
    return { title: text, episode: +bare[1], season: 1, search: text, key, bare: true };
  }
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
  coverImage { extraLarge large color } bannerImage
  relations { edges { relationType node { id type format } } }`;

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

/** One anime by its AniList number. */
export async function fetchAnime(id) {
  const response = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: `query ($id: Int) { Media(id: $id, type: ANIME) { ${MEDIA_FIELDS} } }`, variables: { id } }),
  });
  if (!response.ok) throw new Error(`AniList ${response.status}`);
  return (await response.json())?.data?.Media || null;
}

/** The next season: a sequel that is a series of its own (not a film or a manga). */
const SEASON_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);
function sequelOf(media) {
  const edge = (media.relations?.edges || []).find(
    (e) => e.relationType === 'SEQUEL' && e.node?.type === 'ANIME' && SEASON_FORMATS.has(e.node.format),
  );
  return edge ? edge.node.id : null;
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
    sequelId: sequelOf(media),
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
    // A video from a picked folder belongs to the folder's anime, whatever its name says.
    const key = entry.work?.key;
    if (entry.parseVersion === PARSE_VERSION && (!key || entry.seriesKey === key)) continue;
    const parsed = parseVideoName(entry.name);
    const changes = {
      seriesKey: key || parsed.key,
      seriesSearch: entry.work?.search || parsed.search,
      episode: parsed.episode,
      parseVersion: PARSE_VERSION,
    };
    Object.assign(entry, changes);
    await updateEntry(entry.id, changes).catch(() => {});
  }
}

/** A folder's anime before (or without) AniList: its name, and a still of its first episode. */
function localSeries(entry) {
  return {
    id: entry.work.key,
    local: true,
    title: { native: entry.work.name, romaji: '', english: '' },
    format: '',
    year: null,
    episodes: null,
    genres: [],
    score: null,
    description: '',
    color: null,
    cover: null,
    banner: null,
  };
}

/**
 * Splits the history into collections and single videos:
 * { collections: [{ series, entries }], single: [entry] }. Entries stay newest first;
 * collections are ordered by their newest video.
 */
export async function groupHistory(entries) {
  await describeEntries(entries);
  const [lookups, allSeries, allEpisodes] = await Promise.all([storeAll('lookups'), storeAll('series'), storeAll('episodes')]);
  const episodesOf = new Map(allEpisodes.map((record) => [record.seriesId, record.list || {}]));
  const seriesOfKey = new Map(lookups.map((lookup) => [lookup.key, lookup.seriesId]));
  const seriesById = new Map(allSeries.map((series) => [series.id, series]));
  const byId = new Map();
  const single = [];
  for (const entry of entries) {
    const found = seriesById.get(seriesOfKey.get(entry.seriesKey)) || (entry.work ? localSeries(entry) : null);
    if (!found) {
      single.push(entry);
      continue;
    }
    const { series, number } = placeEpisode(found, entry.episode, seriesById);
    const info = number !== null ? episodesOf.get(series.id)?.[number] : null;
    // Only for drawing (not saved): the episode within its season, and its title / picture.
    entry.view = { episode: number, title: info?.title || '', romaji: info?.romaji || '', picture: info?.picture || null };
    if (!byId.has(series.id)) byId.set(series.id, { series, entries: [] });
    byId.get(series.id).entries.push(entry);
  }
  return { collections: [...byId.values()], single };
}

/** Episode 30 of a 25-episode season is episode 5 of the next one (as far as it is known). */
function placeEpisode(series, episode, seriesById) {
  let current = series;
  let number = episode ?? null;
  for (let step = 0; number !== null && current.episodes && number > current.episodes && step < 12; step++) {
    const next = current.sequelId && seriesById.get(current.sequelId);
    if (!next) break;
    number -= current.episodes;
    current = next;
  }
  return { series: current, number };
}

/** Fetches the next seasons needed for episode numbers past the end of a season. */
async function completeSeasons(entries) {
  const [lookups, allSeries] = await Promise.all([storeAll('lookups'), storeAll('series')]);
  const seriesOfKey = new Map(lookups.map((lookup) => [lookup.key, lookup.seriesId]));
  const seriesById = new Map(allSeries.map((series) => [series.id, series]));
  let found = false;
  for (const entry of entries) {
    let series = seriesById.get(seriesOfKey.get(entry.seriesKey));
    let number = entry.episode;
    for (let step = 0; series && number && series.episodes && number > series.episodes && step < 12; step++) {
      if (series.sequelId === undefined) {
        // Saved before seasons were followed: ask once more for its sequel.
        const media = await fetchAnime(series.id);
        if (!media) break;
        series = await saveSeries(media);
        seriesById.set(series.id, series);
      }
      if (!series.sequelId) break;
      let next = seriesById.get(series.sequelId);
      if (!next) {
        const media = await fetchAnime(series.sequelId);
        if (!media) break;
        next = await saveSeries(media);
        seriesById.set(next.id, next);
        found = true;
      }
      number -= series.episodes;
      series = next;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Episode titles and pictures (Kitsu)
// ---------------------------------------------------------------------------

async function kitsu(path) {
  const response = await fetch(`${KITSU}${path}`, { headers: { Accept: 'application/vnd.api+json' } });
  if (!response.ok) throw new Error(`Kitsu ${response.status}`);
  return response.json();
}

/** Kitsu's number for an AniList anime, or null. */
async function kitsuId(anilistId) {
  const json = await kitsu(`/mappings?filter[externalSite]=anilist/anime&filter[externalId]=${anilistId}&include=item`);
  const item = (json.included || []).find((i) => i.type === 'anime');
  return item ? item.id : null;
}

const PAGE = 20;

/**
 * Gets title, airing date and picture of the episodes on the phone that are not known yet
 * (Kitsu pages of 20, only those that hold one of them). Resolves to true when something new came.
 */
async function describeEpisodes(collections) {
  let found = false;
  for (const { series, entries } of collections) {
    if (series.local) continue;
    const wanted = [...new Set(entries.map((e) => e.view?.episode).filter((n) => Number.isInteger(n) && n > 0))];
    if (!wanted.length) continue;
    const record = (await storeGet('episodes', series.id)) || { seriesId: series.id, kitsuId: undefined, list: {}, asked: [], checkedAt: 0 };
    const stale = Date.now() - record.checkedAt > RETRY_UNKNOWN_MS;
    const asked = new Set(stale ? [] : record.asked);
    const missing = wanted.filter((n) => !record.list[n] && !asked.has(n));
    if (!missing.length) continue;
    if (record.kitsuId === undefined || (record.kitsuId === null && stale)) record.kitsuId = await kitsuId(series.id);
    if (record.kitsuId) {
      for (const offset of new Set(missing.map((n) => Math.floor((n - 1) / PAGE) * PAGE))) {
        const json = await kitsu(
          `/anime/${record.kitsuId}/episodes?page[limit]=${PAGE}&page[offset]=${offset}&sort=number` +
            '&fields[episodes]=number,titles,canonicalTitle,synopsis,airdate,thumbnail',
        );
        for (const item of json.data || []) {
          const a = item.attributes || {};
          if (!missing.includes(a.number)) continue;
          const titles = a.titles || {};
          record.list[a.number] = {
            title: titles.ja_jp || a.canonicalTitle || titles.en_jp || titles.en_us || '',
            romaji: titles.en_jp || '',
            english: titles.en_us || a.canonicalTitle || '',
            synopsis: String(a.synopsis || '').trim(),
            airdate: a.airdate || null,
            // Kitsu's picture server sends no CORS header: the app fetches it (MediaLibrary /picture).
            picture: a.thumbnail?.original ? await download(`/picture?u=${encodeURIComponent(a.thumbnail.original)}`) : null,
          };
          found = true;
        }
      }
    }
    record.asked = [...asked, ...missing];
    if (stale) record.checkedAt = Date.now();
    await storePut('episodes', record);
  }
  return found;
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
        return found; // offline or AniList busy: try again next time
      }
    }
    try {
      if (await completeSeasons(entries)) found = true;
      const { collections } = await groupHistory(entries);
      if (await describeEpisodes(collections)) found = true;
    } catch (_) {
      // Kitsu or AniList unreachable: what is known stays; asked again next time.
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
