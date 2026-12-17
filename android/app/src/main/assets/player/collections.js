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
// account), found through the AniList number. Kitsu has some anime with empty episodes (86): what
// is missing there comes from ani.zip.
//
// The title logo comes from TheTVDB, found through ani.zip (free, no account, only the AniList
// number is sent), or for films from metahub.space. Seasons with a title of their own share one
// logo there, so it is only used where the title fits (see findLogo).
//
// A picked folder is one collection. When it holds several titles (a whole "Monogatari Series"
// folder), each title is looked up by itself and becomes a part (season) of that collection.
// Videos added with "Pakai nama file" (entry.names === 'file') are never looked up.

import { storeAll, storeGet, storePut, updateEntry } from './library.js';

const API = 'https://graphql.anilist.co';
const ANIZIP = 'https://api.ani.zip/mappings';
const KITSU = 'https://kitsu.io/api/edge';
const SETTING = 'animeapp.player.anilist';
/** A title AniList did not know is asked again after this long. */
const RETRY_UNKNOWN_MS = 7 * 24 * 3600 * 1000;
/** Bumped when parseVideoName changes, so stored guesses are made again. */
const PARSE_VERSION = 2;

export const onlineInfoEnabled = () => localStorage.getItem(SETTING) !== 'off';
export const setOnlineInfo = (on) => localStorage.setItem(SETTING, on ? 'on' : 'off');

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
  startDate { year month day }
  relations { edges { relationType node { id type format } } }`;

/** Only for an anime's own page (fetchAnime), not for search results. */
const DETAIL_FIELDS = `source duration endDate { year month day } studios(isMain: true) { nodes { name } }`;

/** AniList allows some 30 questions a minute; `patient` (background work) waits for its turn. */
async function anilist(query, variables, patient = false) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (response.ok) return (await response.json())?.data;
    if (response.status !== 429 || !patient || attempt >= 2) throw new Error(`AniList ${response.status}`);
    const wait = Math.min(65, Number(response.headers.get('Retry-After')) || 60);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}

/** Up to `count` anime AniList finds for `query`, best match first. */
export async function searchAnime(query, count = 8, patient = false) {
  const data = await anilist(
    `query ($search: String, $count: Int) { Page(perPage: $count) {
      media(search: $search, type: ANIME, sort: SEARCH_MATCH) { ${MEDIA_FIELDS} } } }`,
    { search: query, count },
    patient,
  );
  return data?.Page?.media || [];
}

/** One anime by its AniList number, with its details (studio, source...). */
export async function fetchAnime(id) {
  const data = await anilist(
    `query ($id: Int) { Media(id: $id, type: ANIME) { ${MEDIA_FIELDS} ${DETAIL_FIELDS} } }`,
    { id },
    true,
  );
  return data?.Media || null;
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

/** AniList's { year, month, day } as "2009-07-03" ("2009-07" or "2009" when not complete). */
const dateText = (date) =>
  date?.year ? [date.year, date.month, date.month && date.day].filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-') : '';

/** Studio, source, length and end date; null when `media` is only a search result. */
function detailsOf(media) {
  if (!media.studios) return null;
  return {
    studio: (media.studios.nodes || []).map((studio) => studio.name).join(', '),
    source: media.source || '',
    minutes: media.duration || null,
    end: dateText(media.endDate),
  };
}

/** Keeps one anime (details + pictures) on the phone. */
export async function saveSeries(media) {
  const known = await storeGet('series', media.id);
  const details = detailsOf(media);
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
    start: dateText(media.startDate),
    cover: cover || known?.cover || null,
    banner: banner || known?.banner || null,
    details: details || known?.details || null,
    logo: known?.logo,
    logoCheckedAt: known?.logoCheckedAt || 0,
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
function localSeries(id, name) {
  return {
    id,
    local: true,
    title: { native: name, romaji: '', english: '' },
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

/** The folder a video was added with: its videos stay one collection. */
const rootOf = (entry) => entry.work?.root || entry.work?.key || null;

/** Folder names that say nothing about the anime in them. */
const PLAIN_FOLDER = /^(?:anime|animes|downloads?|unduhan|videos?|movies?|films?|series|new folder|folder baru|batch|\d+)$/i;

/**
 * Splits the history into collections and single videos:
 * { collections: [{ id, name, series, parts: [{ series, entries }], entries }], single: [entry] }.
 * A part is one anime (season); a collection has several when a folder held several.
 * Entries stay newest first; collections are ordered by their newest video.
 */
export async function groupHistory(entries) {
  await describeEntries(entries);
  const [lookups, allSeries, allEpisodes] = await Promise.all([storeAll('lookups'), storeAll('series'), storeAll('episodes')]);
  const episodesOf = new Map(allEpisodes.map((record) => [record.seriesId, record.list || {}]));
  const lookupOf = new Map(lookups.map((lookup) => [lookup.key, lookup]));
  const seriesById = new Map(allSeries.map((series) => [series.id, series]));
  const seriesOf = (entry) =>
    entry.names === 'file' ? null : seriesById.get(lookupOf.get(entry.seriesKey)?.seriesId) || null;

  // The episodes a folder has of its main title: "Frieren END 28" (a title AniList does not
  // know) fills the gap there, but an unknown "NCOP 1" beside episode 1 does not.
  const mainEpisodes = new Map();
  for (const entry of entries) {
    const root = rootOf(entry);
    if (!root || entry.seriesKey !== root) continue;
    if (!mainEpisodes.has(root)) mainEpisodes.set(root, new Set());
    mainEpisodes.get(root).add(entry.episode);
  }

  const byRoot = new Map();
  const bySeries = new Map();
  const single = [];
  for (const entry of entries) {
    entry.view = null;
    const root = rootOf(entry);
    let found = seriesOf(entry);
    if (!found && root && entry.names !== 'file' && entry.seriesKey !== root && !lookupOf.get(entry.seriesKey)?.manual) {
      const free = entry.episode !== null && !mainEpisodes.get(root)?.has(entry.episode);
      if (free) found = seriesById.get(lookupOf.get(root)?.seriesId) || null;
    }
    if (!found && !root) {
      single.push(entry);
      continue;
    }
    let series = null;
    if (found) {
      const placed = placeEpisode(found, entry.episode, seriesById);
      series = placed.series;
      const film = series.episodes === 1 && placed.number === null;
      const number = film ? 1 : placed.number;
      const info = number !== null ? episodesOf.get(series.id)?.[number] : null;
      // Only for drawing (not saved): the episode within its season, and its title / picture.
      entry.view = {
        episode: number,
        title: info?.title || (film || series.format === 'MOVIE' ? seriesTitle(series) : ''),
        romaji: info?.romaji || '',
        synopsis: info?.synopsis || '',
        airdate: info?.airdate || (series.episodes === 1 ? series.start || '' : ''),
        picture: info?.picture || null,
      };
    }

    let group = root ? byRoot.get(root) : null;
    const same = series ? bySeries.get(series.id) : null;
    if (group && same && group !== same) {
      // The same anime from two places: one collection.
      for (const [id, part] of same.parts) {
        if (group.parts.has(id)) group.parts.get(id).entries.push(...part.entries);
        else group.parts.set(id, part);
        if (bySeries.get(id) === same) bySeries.set(id, group);
      }
      group.entries.push(...same.entries);
      for (const [key, value] of byRoot) if (value === same) byRoot.set(key, group);
      same.merged = true;
    }
    group ||= same;
    if (!group) {
      group = { id: root || series.id, folder: '', parts: new Map(), entries: [] };
      if (!root) bySeries.set(series.id, group);
    }
    if (root) byRoot.set(root, group);
    if (series) bySeries.set(series.id, group);
    if (root) {
      group.folder ||= entry.work.folder || '';
      group.local ||= entry.work.name;
    }
    const partId = series ? series.id : root;
    if (!group.parts.has(partId)) group.parts.set(partId, { series, entries: [] });
    group.parts.get(partId).entries.push(entry);
    group.entries.push(entry);
  }

  const groups = [...new Set([...byRoot.values(), ...bySeries.values()])].filter((group) => !group.merged);
  const collections = groups.map((group) => {
    const known = [...group.parts.values()].filter((part) => part.series);
    known.sort((a, b) => startOf(a.series).localeCompare(startOf(b.series)) || a.series.id - b.series.id);
    const unknown = [...group.parts.entries()].filter(([, part]) => !part.series);
    const rest = unknown.flatMap(([, part]) => part.entries);
    const folderName = group.folder ? parseVideoName(group.folder).title : '';
    const parts = [...known];
    if (rest.length) {
      const byFile = rest.every((entry) => entry.names === 'file');
      const name = known.length ? 'Lainnya' : byFile && folderName ? folderName : group.local || folderName || 'Video';
      parts.push({ series: localSeries(unknown[0][0], name), entries: rest });
      // Beside known anime these are extras (openings, trailers): their file name says what they are.
      if (known.length) for (const entry of rest) entry.view = { plain: true, episode: null, title: '' };
    }
    const series = parts[0].series;
    const name = known.length > 1 && folderName && !PLAIN_FOLDER.test(folderName) ? folderName : seriesTitle(series);
    group.entries.sort((a, b) => b.watchedAt - a.watchedAt);
    // The title as a picture: one chosen by hand also serves the seasons that have none.
    const choice = lookupOf.get(logoKey(group.id));
    const logoOf = (own) => (choice?.off ? null : (parts.length === 1 && choice?.logo) || own || choice?.logo || null);
    for (const part of parts) part.logo = logoOf(part.series.logo);
    const logo = logoOf(known.length > 1 && name !== seriesTitle(series) ? null : series.logo);
    const hasLogo = Boolean(choice?.logo || parts.some((part) => part.series.logo));
    return { id: group.id, name, logo, logoOff: Boolean(choice?.off), hasLogo, series, parts, entries: group.entries };
  });
  collections.sort((a, b) => b.entries[0].watchedAt - a.entries[0].watchedAt);
  return { collections, single };
}

/** For ordering seasons: the day it started ("9999" when unknown, so it comes last). */
const startOf = (series) => series.start || (series.year ? String(series.year) : '9999');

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
    if (entry.names === 'file') continue;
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
 * (Kitsu pages of 20, only those that hold one of them; then ani.zip for those still without a
 * title). Resolves to true when something new came.
 */
async function describeEpisodes(parts) {
  let found = false;
  for (const { series, entries } of parts) {
    if (series.local) continue;
    const wanted = [...new Set(entries.map((e) => e.view?.episode).filter((n) => Number.isInteger(n) && n > 0))];
    if (!wanted.length) continue;
    const record = (await storeGet('episodes', series.id)) || { seriesId: series.id, kitsuId: undefined, list: {}, asked: [], checkedAt: 0 };
    const stale = Date.now() - record.checkedAt > RETRY_UNKNOWN_MS;
    const asked = new Set(stale ? [] : record.asked);
    const missing = wanted.filter((n) => !record.list[n] && !asked.has(n));
    const untitled = () => wanted.filter((n) => !record.list[n]?.title);
    const zipAsked = new Set(stale ? [] : record.zipAsked || []);
    if (!missing.length && untitled().every((n) => zipAsked.has(n))) continue;
    if (missing.length && (record.kitsuId === undefined || (record.kitsuId === null && stale))) record.kitsuId = await kitsuId(series.id);
    if (missing.length && record.kitsuId) {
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
    const fill = untitled().filter((n) => !zipAsked.has(n));
    if (fill.length && (await fillFromAnizip(series.id, record.list, fill))) found = true;
    record.zipAsked = [...zipAsked, ...fill];
    record.asked = [...asked, ...missing];
    if (stale) record.checkedAt = Date.now();
    await storePut('episodes', record);
  }
  return found;
}

/** Puts what ani.zip knows of the episodes `numbers` into `list`; what is there already stays. */
async function fillFromAnizip(seriesId, list, numbers) {
  const { episodes = {} } = (await anizip(`anilist_id=${seriesId}`)) || {};
  let found = false;
  for (const number of numbers) {
    const info = episodes[number];
    if (!info) continue;
    const text = (value) => String(value || '').replace(/`/g, '’').trim(); // "I`m with You"
    const titles = info.title || {};
    const title = text(titles.ja || titles['x-jat'] || titles.en);
    if (!title) continue;
    const known = list[number] || {};
    list[number] = {
      title,
      romaji: known.romaji || text(titles['x-jat']),
      english: known.english || text(titles.en),
      synopsis: known.synopsis || text(info.overview),
      airdate: known.airdate || info.airdate || info.airDate || null,
      picture: known.picture || (info.image ? await download(`/picture?u=${encodeURIComponent(info.image)}`) : null),
    };
    found = true;
  }
  return found;
}

/**
 * Episode titles for file names that are not in the history yet (the episodes in a magnet link):
 * Map name -> "1 · アンダーテイカー". A name whose anime or title is not known is left out.
 */
export async function episodeTitles(names) {
  const titles = new Map();
  if (!onlineInfoEnabled() || names.length > 60) return titles;
  const byKey = new Map();
  for (const name of names) {
    const { key, search, episode, bare } = parseVideoName(name);
    if (bare || episode === null) continue;
    if (!byKey.has(key)) byKey.set(key, { search, videos: [] });
    byKey.get(key).videos.push({ name, episode });
  }
  for (const [key, { search, videos }] of byKey) {
    let lookup = await storeGet('lookups', key);
    if (!lookup) {
      await chooseSeries(key, bestMatch(await searchAnime(search), search), false);
      lookup = await storeGet('lookups', key);
    }
    const seriesById = new Map((await storeAll('series')).map((series) => [series.id, series]));
    const first = seriesById.get(lookup.seriesId);
    if (!first) continue;
    const parts = new Map();
    for (const video of videos) {
      const { series, number } = placeEpisode(first, video.episode, seriesById);
      if (!parts.has(series.id)) parts.set(series.id, { series, entries: [] });
      parts.get(series.id).entries.push({ name: video.name, episode: video.episode, view: { episode: number } });
    }
    await describeEpisodes([...parts.values()]);
    for (const { series, entries } of parts.values()) {
      const list = (await storeGet('episodes', series.id))?.list || {};
      for (const { name, episode, view } of entries) if (list[view.episode]?.title) titles.set(name, `${episode} · ${list[view.episode].title}`);
    }
  }
  return titles;
}

/** Gets studio, source and dates of the anime on the phone that don't have them yet. */
async function describeSeries(parts) {
  let found = false;
  for (const { series } of parts) {
    if (series.local || series.details) continue;
    const media = await fetchAnime(series.id);
    if (!media) continue;
    await saveSeries(media);
    found = true;
  }
  return found;
}

/** A title for comparing: "進撃の巨人 attack on titan Season 2" and "進撃の巨人" begin alike. */
const bareTitle = (title) => String(title || '').replace(/\(\d{4}\)/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function sameBeginning(one, other) {
  const [a, b] = [bareTitle(one), bareTitle(other)];
  let same = 0;
  while (same < Math.min(a.length, b.length) && a[same] === b[same]) same++;
  return same > 0 && same >= Math.min(4, a.length, b.length);
}

/**
 * The anime meant by a title from a file name: one called exactly that, else AniList's first
 * ("Kimi no Na wa" also finds a commercial with the film's characters, and lists it first).
 */
function bestMatch(results, search) {
  const wanted = bareTitle(search);
  const exact = results.find((media) =>
    [media.title?.romaji, media.title?.english, media.title?.native].some((title) => bareTitle(title) === wanted),
  );
  return exact || results[0] || null;
}

async function anizip(query) {
  const response = await fetch(`${ANIZIP}?${query}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`ani.zip ${response.status}`);
  return response.json();
}

/** The title drawn as a picture (transparent PNG) for an AniList anime, or null. */
async function findLogo(id) {
  const info = await anizip(`anilist_id=${id}`);
  if (!info) return null;
  const { thetvdb_id: tvdb, imdb_id: imdb } = info.mappings || {};
  const logo = (info.images || []).find((image) => image.coverType === 'Clearlogo')?.url;
  if (tvdb) {
    // TheTVDB keeps all seasons as one series with the logo of the first: 偽物語 would get 化物語's.
    const firstEpisode = Object.values(info.episodes || {}).find((episode) => episode.seasonNumber > 0);
    const isFirst = firstEpisode?.seasonNumber === 1 && firstEpisode.episodeNumber === 1;
    const first = isFirst ? info : await anizip(`thetvdb_id=${tvdb}`);
    if (!first || !sameBeginning(first.titles?.ja, info.titles?.ja)) return null;
  }
  const blob = logo ? await download(`/picture?u=${encodeURIComponent(logo)}`) : null;
  return trimLogo(blob || (imdb ? await download(`https://images.metahub.space/logo/medium/${imdb}/img`) : null));
}

/** Cuts the empty border off a logo and makes it at most 800 px wide; null when it is no picture. */
export async function trimLogo(blob) {
  if (!blob) return null;
  let picture;
  try {
    picture = await createImageBitmap(blob);
  } catch (_) {
    return null;
  }
  const scale = Math.min(1, 800 / picture.width, 800 / picture.height);
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(picture, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 16) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < 0) return null;
  const cut = document.createElement('canvas');
  cut.width = right - left + 1;
  cut.height = bottom - top + 1;
  cut.getContext('2d').drawImage(canvas, -left, -top);
  return new Promise((resolve) => cut.toBlob(resolve, 'image/webp', 0.92));
}

/** Gets the title logos not looked up yet (a missing one is asked again after a week). */
async function describeLogos(parts) {
  let found = false;
  for (const { series } of parts) {
    if (series.local || series.logo) continue;
    if (Date.now() - (series.logoCheckedAt || 0) < RETRY_UNKNOWN_MS) continue;
    const logo = await findLogo(series.id);
    const kept = await storeGet('series', series.id);
    if (!kept) continue;
    await storePut('series', { ...kept, logo, logoCheckedAt: Date.now() });
    if (logo) found = true;
  }
  return found;
}

/** A collection's own choice: { logo: picture chosen by hand, off: show the title as text }. */
const logoKey = (groupId) => `logo ${groupId}`;
export async function chooseLogo(groupId, changes) {
  const kept = (await storeGet('lookups', logoKey(groupId))) || {};
  await storePut('lookups', { ...kept, ...changes, key: logoKey(groupId) });
}

/**
 * Looks up several titles ([{ key, search }]) before their videos are added, for the question
 * "info anime or file names?". `onFound(Map key -> media | null)` is called after each one.
 * Stops early when `stopped()` is true; throws when AniList can't be reached at the start.
 */
export async function matchTitles(titles, onFound, stopped) {
  const matches = new Map();
  for (const { key, search } of titles) {
    if (stopped()) break;
    const known = await storeGet('lookups', key);
    const kept = known?.seriesId ? await storeGet('series', known.seriesId) : null;
    if (kept) {
      matches.set(key, { kept });
    } else {
      try {
        const media = bestMatch(await searchAnime(search), search);
        matches.set(key, media ? { media } : null);
      } catch (error) {
        if (!matches.size) throw error;
        break; // too many at once: the rest is looked up after the videos are added
      }
    }
    onFound(matches);
  }
  return matches;
}

/** Keeps what matchTitles found. */
export async function keepMatches(matches) {
  await Promise.all([...matches].filter(([, match]) => match?.media).map(([key, { media }]) => chooseSeries(key, media, false)));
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
      if (entry.names === 'file' || !key || asked.has(key)) continue;
      asked.add(key);
      const known = await storeGet('lookups', key);
      if (known && (known.seriesId !== null || known.manual || Date.now() - known.checkedAt < RETRY_UNKNOWN_MS)) continue;
      try {
        const search = entry.seriesSearch || key;
        const media = bestMatch(await searchAnime(search, 8, true), search);
        await chooseSeries(key, media, false);
        if (media) found = true;
      } catch (_) {
        return found; // offline or AniList busy: try again next time
      }
    }
    try {
      if (await completeSeasons(entries)) found = true;
      const { collections } = await groupHistory(entries);
      const parts = collections.flatMap((collection) => collection.parts);
      if (await describeEpisodes(parts)) found = true;
      if (await describeSeries(parts)) found = true;
      if (await describeLogos(parts)) found = true;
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

export const isFinished = (entry) => Boolean(entry.duration && entry.position > entry.duration - 10);
/** What the "Lanjutkan" card shows: the scene where the video was closed, else the anime's picture. */
export const continuePicture = (entry, series) =>
  (isStarted(entry) && (pictureUrl(entry.scene) || entry.thumbnail)) || pictureUrl(series?.banner || series?.cover) || entry.thumbnail || '';
export const isStarted = (entry) => entry.position >= 5 && !isFinished(entry);

/** Episodes in their order; file names by name ("2" before "10"). */
export function inOrder(entries) {
  const numberOf = (entry) => (entry.names === 'file' || entry.view?.plain ? 0 : entry.view?.episode ?? entry.episode ?? 1e9);
  // File names: subfolder by subfolder, as in the folder itself.
  const folderOf = (entry) => (entry.names === 'file' ? entry.work?.sub || '' : '');
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  return [...entries].sort((a, b) => numberOf(a) - numberOf(b) || byName(folderOf(a), folderOf(b)) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** What to watch now: the one stopped halfway, else the one after the last finished, else the first. */
export function nextEpisode(ordered) {
  const newest = (list) => [...list].sort((a, b) => b.watchedAt - a.watchedAt)[0];
  const started = newest(ordered.filter(isStarted));
  const finished = newest(ordered.filter(isFinished));
  if (started && (!finished || started.watchedAt > finished.watchedAt)) return started;
  const after = finished ? ordered.slice(ordered.indexOf(finished) + 1).find((entry) => !isFinished(entry)) : null;
  return after || started || ordered.find((entry) => !isFinished(entry)) || ordered[0];
}
