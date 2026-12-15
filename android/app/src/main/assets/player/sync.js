// Automatic subtitle sync, like Entei's "Sinkron Subtitle":
//  - "audio": move the lines to where people start to speak in the video's audio track,
//  - "subtitle": move them to the lines of a text subtitle track inside the video (any
//    language). Fast, but only as good as that track: fansubs often come up too early,
//  - "auto": the audio; the subtitle track when the audio is unreadable or not clear enough.

import { blockFrames, framesToCues, isTextSubtitle, readMatroska, TRACK_AUDIO } from './mkv.js';

const SILENCE_DB = -60;

const isMatroska = (file) => /\.(mkv|mka|webm)$/i.test(file.name) || /matroska|webm/.test(file.type);

function fileReader(file) {
  return async (position, length) => new Uint8Array(await file.slice(position, position + length).arrayBuffer());
}

/**
 * Finds the right times for `cues` (sorted by start).
 * `options`: durationMs (of the video), onProgress(fraction, label), signal.
 * Returns {cues, blocks: [{from, to, shiftMs}], source: 'audio'|'subtitle'}.
 */
export async function syncCues(file, cues, mode, options = {}) {
  let failure = null;
  if (mode !== 'subtitle') {
    try {
      const result = alignCues(cues, startsInAudio(await loudnessOf(file, options)));
      if (result) return { ...result, source: 'audio' };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      failure = error;
    }
  }
  if (mode !== 'audio' && (mode === 'subtitle' || await videoHasSubtitleTrack(file))) {
    try {
      const result = alignCues(cues, await startsInTrack(file, options));
      if (result) return { ...result, source: 'subtitle' };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      failure ??= error;
    }
  }
  throw failure || new Error('Waktu yang cocok tidak ditemukan, jadi subtitle tidak diubah. Mungkin subtitle ini untuk episode lain.');
}

/** The start curve of the video's own subtitles. */
async function startsInTrack(file, { durationMs, onProgress, signal }) {
  if (!isMatroska(file)) throw new Error('Video ini tidak punya subtitle bawaan (hanya file MKV yang dibaca).');
  if (!(await videoHasSubtitleTrack(file))) throw new Error('Video ini tidak punya subtitle bawaan. Pakai mode "Suara".');
  const result = await readMatroska(fileReader(file), file.size, {
    wantTrack: isTextSubtitle,
    onProgress: (f) => onProgress?.(f, 'Membaca subtitle di video'),
    signal,
  });
  let lines = [];
  for (const track of result.tracks.filter(isTextSubtitle)) {
    const cues = framesToCues(track, result.frames.get(track.number) || []);
    if (cues.length > lines.length) lines = cues;
  }
  if (lines.length < 20) throw new Error('Subtitle bawaan video terlalu sedikit untuk dipakai.');
  return startsInCues(lines, durationMs || Math.max(...lines.map((c) => c.end)) + 1000);
}

/** True if the video (MKV) has a text subtitle track to sync to. */
export async function videoHasSubtitleTrack(file) {
  if (!file || !isMatroska(file)) return false;
  return (await trackList(file)).some(isTextSubtitle);
}

/** Only the track list (stops at the first cluster). */
async function trackList(file) {
  return (await readMatroska(fileReader(file), file.size, { tracksOnly: true })).tracks;
}

// ---------------------------------------------------------------------------
// Audio: decode with WebCodecs, then measure how loud the voices are
// ---------------------------------------------------------------------------

/** Loudness (dB) of the video's speech, per FRAME_MS. */
async function loudnessOf(file, options) {
  if (!isMatroska(file)) return loudnessOfWholeFile(file, options);
  const track = (await trackList(file)).find((t) => t.type === TRACK_AUDIO && /^A_(AAC|OPUS|VORBIS|MPEG\/L3|FLAC)/.test(t.codec));
  if (!track) throw new Error('Trek suara video ini tidak bisa dibaca.');
  return loudnessOfTrack(file, track, options);
}

async function loudnessOfTrack(file, track, { onProgress, signal }) {
  if (typeof AudioDecoder === 'undefined') throw new Error('Browser ini tidak bisa membaca suara video (WebCodecs).');
  const codec = webCodecsName(track);
  const config = { codec, sampleRate: Math.round(track.sampleRate) || 48000, numberOfChannels: track.channels || 2 };
  if (track.codecPrivate && !/MPEG\/L3/.test(track.codec)) config.description = track.codecPrivate;
  const support = await AudioDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!support.supported) throw new Error(`Format suara ${track.codec} tidak didukung untuk sinkron.`);

  const result = await readMatroska(fileReader(file), file.size, {
    wantTrack: (t) => t.number === track.number,
    onProgress: (f) => onProgress?.(f * 0.6, 'Membaca suara video'),
    signal,
  });
  const frames = result.frames.get(track.number) || [];
  if (frames.length === 0) throw new Error('Trek suara kosong.');

  const meter = new LoudnessMeter();
  const endTime = frames[frames.length - 1].time || 1;
  let measured = 0;
  let failure = null;
  const decoder = new AudioDecoder({
    output: (data) => {
      meter.add(data);
      if (++measured % 400 === 0) onProgress?.(0.6 + 0.4 * Math.min(1, data.timestamp / 1000 / endTime), 'Mendengarkan suara video');
      data.close();
    },
    error: (error) => {
      failure = error;
    },
  });
  decoder.configure(config);
  for (let i = 0; i < frames.length; i++) {
    if (failure) break;
    if (signal?.aborted) {
      if (decoder.state !== 'closed') decoder.close();
      throw new DOMException('Dibatalkan', 'AbortError');
    }
    const block = frames[i];
    const parts = blockFrames(block);
    // laced frames share the block's time: spread them until the next block
    const nextTime = frames[i + 1]?.time ?? block.time + parts.length * (block.lastStep || 21);
    const step = (nextTime - block.time) / parts.length;
    if (frames[i + 1]) frames[i + 1].lastStep = step;
    parts.forEach((data, p) => {
      decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((block.time + p * step) * 1000), data }));
    });
    frames[i] = null;
    if (decoder.decodeQueueSize > 64) {
      // Not only a timer: those are slow while the app is in the background.
      await new Promise((resolve) => {
        decoder.addEventListener('dequeue', resolve, { once: true });
        setTimeout(resolve, 1000);
      });
    }
  }
  if (!failure) await decoder.flush().catch((error) => (failure = error));
  if (decoder.state !== 'closed') decoder.close();
  if (failure && meter.bins.length === 0) throw new Error(`Suara video tidak bisa dibaca (${failure.message || failure}).`);
  return meter.loudness();
}

function webCodecsName(track) {
  if (/^A_AAC/.test(track.codec)) {
    const objectType = track.codecPrivate?.length ? track.codecPrivate[0] >> 3 : 2;
    return `mp4a.40.${objectType || 2}`;
  }
  if (/^A_OPUS/.test(track.codec)) return 'opus';
  if (/^A_VORBIS/.test(track.codec)) return 'vorbis';
  if (/^A_FLAC/.test(track.codec)) return 'flac';
  return 'mp3';
}

/** Other formats (MP4…): let the browser decode the whole file at a low sample rate. */
async function loudnessOfWholeFile(file, { onProgress, signal }) {
  if (file.size > 600 * 1024 * 1024) throw new Error('File terlalu besar untuk sinkron suara.');
  onProgress?.(0.1, 'Membaca suara video');
  const bytes = await file.arrayBuffer();
  if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
  onProgress?.(0.4, 'Mendengarkan suara video');
  const context = new OfflineAudioContext(1, 1, 8000);
  const buffer = await context.decodeAudioData(bytes).catch(() => {
    throw new Error('Suara video ini tidak bisa dibaca.');
  });
  const meter = new LoudnessMeter();
  meter.addSamples(buffer.getChannelData(0), buffer.sampleRate, 0);
  return meter.loudness();
}

class LoudnessMeter {
  constructor() {
    this.bins = []; // sum of squares per FRAME_MS
    this.counts = [];
    this.before = 0; // the filters' memory: last sample, high-pass, low-pass
    this.high = 0;
    this.low = 0;
  }
  add(data) {
    const frames = data.numberOfFrames;
    const channels = data.numberOfChannels;
    const samples = new Float32Array(frames);
    try {
      const plane = new Float32Array(frames);
      for (let c = 0; c < channels; c++) {
        data.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
        for (let i = 0; i < frames; i++) samples[i] += plane[i] / channels;
      }
    } catch (_) {
      // some decoders only give interleaved output
      const all = new Float32Array(frames * channels);
      data.copyTo(all, { planeIndex: 0, format: 'f32' });
      samples.fill(0);
      for (let i = 0; i < all.length; i++) samples[Math.floor(i / channels)] += all[i] / channels;
    }
    this.addSamples(samples, data.sampleRate, data.timestamp / 1000);
  }
  /** Keeps 250 to 3400 Hz, where voices are: less music, bass and hiss. */
  addSamples(samples, rate, startMs) {
    const perBin = (rate * FRAME_MS) / 1000;
    const first = (startMs * rate) / 1000;
    const keepHigh = Math.exp((-2 * Math.PI * 250) / rate);
    const keepLow = 1 - Math.exp((-2 * Math.PI * 3400) / rate);
    let { before, high, low } = this;
    for (let i = 0; i < samples.length; i++) {
      high = keepHigh * (high + samples[i] - before);
      before = samples[i];
      low += keepLow * (high - low);
      const bin = Math.max(0, Math.floor((first + i) / perBin));
      this.bins[bin] = (this.bins[bin] || 0) + low * low;
      this.counts[bin] = (this.counts[bin] || 0) + 1;
    }
    Object.assign(this, { before, high, low });
  }
  loudness() {
    return Float32Array.from({ length: this.bins.length }, (_, i) => (
      this.counts[i] ? Math.max(SILENCE_DB, 10 * Math.log10(this.bins[i] / this.counts[i] + 1e-10)) : SILENCE_DB));
  }
}

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------

const FRAME_MS = 10; // resolution of the start curves
const STEP_MS = 50; // resolution of the search; the result is refined to FRAME_MS
const MAX_SHIFT_MS = 5 * 60 * 1000;
const SPLIT_PENALTY = 150; // what a new shift has to gain: some 15 lines that start on time
const MAX_SCORE = 15;
const MIN_SCORE = -10;
const CLEAR_SCORE = 3.5; // mean per line; lines in the wrong place stay under it
const CLEAR_LINES = 8;
const SMALL_SHIFT_MS = 150; // not worth moving: the lines already fit
const SONG_MS = 90_000; // an opening or ending: what releases leave out

/** Per 10 ms: how clearly someone starts to speak there (dB louder than just before). */
export function startsInAudio(loudness) {
  const n = loudness.length;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + loudness[i];
  const mean = (from, to) => {
    const a = Math.max(0, from);
    const b = Math.min(n, to);
    return b > a ? (sum[b] - sum[a]) / (b - a) : SILENCE_DB;
  };
  const starts = new Float32Array(n);
  for (let i = 0; i < n; i++) starts[i] = Math.min(MAX_SCORE, Math.max(MIN_SCORE, mean(i, i + 20) - mean(i - 30, i - 3)));
  return starts;
}

/** The same curve from another subtitle: high where one of its lines starts. */
export function startsInCues(cues, durationMs) {
  const starts = new Float32Array(Math.ceil(durationMs / FRAME_MS)).fill(-1);
  for (const cue of cues) {
    const at = Math.round(cue.start / FRAME_MS);
    for (let i = Math.max(0, at - 50); i <= Math.min(starts.length - 1, at + 50); i++) {
      starts[i] = Math.max(starts[i], MAX_SCORE * (1 - Math.abs(i - at) / 50));
    }
  }
  return starts;
}

/**
 * Moves the cues (sorted by start) so that they begin where `starts` is high. Parts of the
 * episode may get different shifts, similar to the "alass" tool: changing the shift between two
 * lines costs a penalty, so the result is a few long blocks.
 * Returns {cues, blocks: [{from, to, shiftMs}]}, or null when nothing fits clearly.
 */
export function alignCues(cues, starts) {
  const n = cues.length;
  const middle = MAX_SHIFT_MS / STEP_MS;
  const k = 2 * middle + 1;
  const videoEnd = starts.length * FRAME_MS;
  const scoreAt = (ms) => {
    const i = Math.round(ms / FRAME_MS);
    return i >= 0 && i < starts.length ? starts[i] : MIN_SCORE;
  };

  // Dynamic programming over lines: best[j] = best score with the current line shifted by j.
  let best = new Float64Array(k).fill(-SPLIT_PENALTY / 2);
  best[middle] = 0;
  const previous = []; // per line: the previous line's shift index
  const top = new Int32Array(k); // the best index up to here
  for (let i = 0; i < n; i++) {
    const { start } = cues[i];
    const next = new Float64Array(k);
    const back = new Int32Array(k);
    for (let j = 0; j < k; j++) top[j] = j > 0 && best[top[j - 1]] >= best[j] ? top[j - 1] : j;
    // Lines keep their order: a line may not move before the previous line's new start.
    const gap = i === 0 ? 0 : Math.floor((start - cues[i - 1].start) / STEP_MS);
    for (let j = 0; j < k; j++) {
      const jump = top[Math.min(k - 1, j + gap)];
      const from = i === 0 || best[j] >= best[jump] - SPLIT_PENALTY ? j : jump;
      next[j] = best[from] - (from === j ? 0 : SPLIT_PENALTY) + scoreAt(start + (j - middle) * STEP_MS);
      back[j] = from;
    }
    best = next;
    previous.push(back);
  }
  let j = 0;
  for (let x = 1; x < k; x++) if (best[x] > best[j]) j = x;
  const blocks = [];
  for (let i = n - 1; i >= 0; i--) {
    const shiftMs = (j - middle) * STEP_MS;
    if (blocks[0]?.shiftMs === shiftMs) blocks[0].from = i;
    else blocks.unshift({ from: i, to: i, shiftMs });
    j = previous[i][j];
  }

  for (const block of blocks) {
    const around = block.shiftMs;
    block.score = -Infinity;
    for (let shift = around - 150; shift <= around + 150; shift += FRAME_MS) {
      let total = 0;
      for (let i = block.from; i <= block.to; i++) total += scoreAt(cues[i].start + shift);
      const score = total / (block.to - block.from + 1);
      if (score > block.score) Object.assign(block, { score, shiftMs: shift });
    }
    if (Math.abs(block.shiftMs) <= SMALL_SHIFT_MS) block.shiftMs = 0;
    block.clear = block.score >= CLEAR_SCORE && block.to - block.from + 1 >= CLEAR_LINES;
  }
  const clearLines = blocks.reduce((sum, b) => sum + (b.clear ? b.to - b.from + 1 : 0), 0);
  if (clearLines < n / 2) return null;

  // Parts without a clear place (the fast talk in a preview, lines over a song) go along with
  // their neighbour; past the end of the video, the song before them was left out.
  const first = blocks.findIndex((b) => b.clear);
  for (let i = first - 1; i >= 0; i--) blocks[i].shiftMs = blocks[i + 1].shiftMs;
  for (let i = first + 1; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.clear) continue;
    block.shiftMs = blocks[i - 1].shiftMs;
    const over = cues[block.to].start + block.shiftMs - videoEnd;
    if (over > 0) block.shiftMs -= Math.ceil(over / SONG_MS) * SONG_MS;
  }

  const merged = [];
  for (const { from, to, shiftMs } of blocks) {
    if (merged.at(-1)?.shiftMs === shiftMs) merged.at(-1).to = to;
    else merged.push({ from, to, shiftMs });
  }
  const moved = merged.flatMap(({ from, to, shiftMs }) => cues.slice(from, to + 1).map((cue) => (
    { ...cue, start: Math.max(0, cue.start + shiftMs), end: Math.max(0, cue.end + shiftMs) })));
  return { cues: moved.sort((a, b) => a.start - b.start), blocks: merged };
}
