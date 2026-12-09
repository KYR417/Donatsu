// Reads subtitle files (.srt, .vtt, .ass/.ssa) into cues: {start, end, text} in milliseconds.

/** Japanese subtitle files are often Shift_JIS or UTF-16 instead of UTF-8. */
export async function readSubtitleText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_) {
    return new TextDecoder('shift_jis').decode(bytes);
  }
}

export function parseSubtitles(text, fileName) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const isAss = /\.(ass|ssa)$/i.test(fileName) || /^\s*\[Script Info\]/i.test(text);
  let cues = (isAss ? parseAss(text) : parseSrtOrVtt(text)).filter((cue) => cue.text.trim() !== '' && cue.end > cue.start);
  // Files with two languages (e.g. "….ja-en.ass") or with many English signs: keep the Japanese lines.
  const japanese = cues.filter((cue) => JAPANESE.test(cue.text));
  if (japanese.length < cues.length && (japanese.length >= 20 || japanese.length >= cues.length / 2)) cues = japanese;
  const seen = new Set();
  return cues
    .filter((cue) => {
      const key = `${cue.start}|${cue.end}|${cue.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

const JAPANESE = /[぀-ヿ㐀-鿿]/; // kana and kanji

// 00:01:02,345 / 01:02.345 / 0:01:02.34
function parseTime(value) {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return NaN;
  const [, h, m, s, frac] = match;
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0;
  return ((Number(h || 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + ms;
}

function cleanHtml(text) {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

function parseSrtOrVtt(text) {
  const cues = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex < 0) continue;
    const [from, rest] = lines[timeIndex].split('-->');
    const to = rest.trim().split(/\s+/)[0];
    const start = parseTime(from);
    const end = parseTime(to);
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    cues.push({ start, end, text: cleanHtml(lines.slice(timeIndex + 1).join('\n')) });
  }
  return cues;
}

function parseAss(text) {
  const cues = [];
  let format = null;
  let inEvents = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      inEvents = /^\[events\]$/i.test(trimmed);
      continue;
    }
    if (!inEvents) continue;
    if (/^format\s*:/i.test(trimmed)) {
      format = trimmed.replace(/^format\s*:/i, '').split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue\s*:/i.test(trimmed) || !format) continue;
    const values = trimmed.replace(/^dialogue\s*:/i, '').split(',');
    // The text is the last field and may itself contain commas.
    const fields = values.slice(0, format.length - 1).map((v) => v.trim());
    fields.push(values.slice(format.length - 1).join(','));
    const get = (name) => fields[format.indexOf(name)];
    const start = parseTime(get('start') || '');
    const end = parseTime(get('end') || '');
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const body = (get('text') || '')
      .replace(/\{[^}]*\}/g, '') // styling like {\i1} or {\pos(…)}
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    // Signs/karaoke drawn with \p are pictures, not text.
    if (/\{\\p[1-9]/.test(get('text') || '')) continue;
    cues.push({ start, end, text: body });
  }
  return cues;
}

/** Index of the last cue starting at or before `ms` (or -1). Cues are sorted by start. */
export function lastCueStartingBefore(cues, ms) {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= ms) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Indexes of all cues shown at `ms`. */
export function cuesAt(cues, ms) {
  const result = [];
  for (let i = lastCueStartingBefore(cues, ms); i >= 0; i--) {
    if (cues[i].end > ms) result.unshift(i);
    // Long cues are rare; stop after looking a while back.
    if (ms - cues[i].start > 60000) break;
  }
  return result;
}

export function formatTime(seconds, withHours = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 || withHours ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
