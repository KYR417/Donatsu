// Automatic subtitle sync, like Entei's "Sinkron Subtitle":
//  - "subtitle": align to a text subtitle track inside the video (any language; its timing
//    was made for this exact video),
//  - "audio": align to where people speak in the video's audio track,
//  - "auto": the first if the video has one, otherwise the second.
//
// The alignment may use different shifts for different parts of the episode (e.g. a release
// with a longer intro), similar to the "alass" tool: every line gets a shift, and changing
// the shift between two lines costs a penalty, so the result is a few long blocks.

import { blockFrames, framesToCues, isTextSubtitle, readMatroska, TRACK_AUDIO } from './mkv.js';

const BIN_MS = 50; // timeline resolution
const STEP_MS = 100; // shift resolution
const MAX_SHIFT_MS = 5 * 60 * 1000;
const SPLIT_PENALTY_BINS = 80; // 4 s of covered speech must be gained to change the shift

const isMatroska = (file) => /\.(mkv|mka|webm)$/i.test(file.name) || /matroska|webm/.test(file.type);

function fileReader(file) {
  return async (position, length) => new Uint8Array(await file.slice(position, position + length).arrayBuffer());
}

/**
 * Speech timeline of the video: Uint8Array of BIN_MS bins (1 = someone speaks).
 * Returns {activity, source: 'subtitle'|'audio', detail}.
 */
export async function referenceActivity(file, mode, { onProgress, signal } = {}) {
  if (!isMatroska(file)) {
    if (mode === 'subtitle') throw new Error('Video ini tidak punya subtitle bawaan (hanya file MKV yang dibaca).');
    return audioActivityFromWholeFile(file, { onProgress, signal });
  }
  const read = fileReader(file);
  const tracks = await trackList(file);
  const textTracks = tracks.filter(isTextSubtitle);
  const audio = tracks.find((t) => t.type === TRACK_AUDIO && /^A_(AAC|OPUS|VORBIS|MPEG\/L3|FLAC)/.test(t.codec));

  if (mode !== 'audio' && textTracks.length > 0) {
    const result = await readMatroska(read, file.size, {
      wantTrack: isTextSubtitle,
      onProgress: (f) => onProgress?.(f, 'Membaca subtitle di video'),
      signal,
    });
    let best = null;
    for (const track of result.tracks.filter(isTextSubtitle)) {
      const cues = framesToCues(track, result.frames.get(track.number) || []);
      if (!best || cues.length > best.cues.length) best = { track, cues };
    }
    if (best && best.cues.length >= 20) {
      return { activity: cuesToActivity(best.cues), source: 'subtitle', detail: best.track.name || best.track.language };
    }
    if (mode === 'subtitle') throw new Error('Subtitle bawaan video terlalu sedikit untuk dipakai.');
  } else if (mode === 'subtitle') {
    throw new Error('Video ini tidak punya subtitle bawaan. Pakai mode "Suara".');
  }

  if (!audio) throw new Error('Trek suara video ini tidak bisa dibaca.');
  return audioActivityFromMatroska(file, audio, { onProgress, signal });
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

function cuesToActivity(cues) {
  const end = Math.max(0, ...cues.map((c) => c.end));
  const activity = new Uint8Array(Math.ceil(end / BIN_MS) + 1);
  for (const cue of cues) activity.fill(1, Math.floor(cue.start / BIN_MS), Math.ceil(cue.end / BIN_MS));
  return activity;
}

// ---------------------------------------------------------------------------
// Audio: decode with WebCodecs, then a simple loudness-based voice detector
// ---------------------------------------------------------------------------

async function audioActivityFromMatroska(file, track, { onProgress, signal }) {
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
  let failure = null;
  const decoder = new AudioDecoder({
    output: (data) => {
      meter.add(data);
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
    if (decoder.decodeQueueSize > 64) await new Promise((resolve) => setTimeout(resolve, 0));
    if (i % 200 === 0) onProgress?.(0.6 + (0.4 * i) / frames.length, 'Mendengarkan suara video');
  }
  if (!failure) await decoder.flush().catch((error) => (failure = error));
  if (decoder.state !== 'closed') decoder.close();
  if (failure && meter.bins.length === 0) throw new Error(`Suara video tidak bisa dibaca (${failure.message || failure}).`);
  return { activity: meter.activity(), source: 'audio', detail: track.codec };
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
async function audioActivityFromWholeFile(file, { onProgress, signal }) {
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
  return { activity: meter.activity(), source: 'audio', detail: '' };
}

class LoudnessMeter {
  constructor() {
    this.bins = []; // mean square per BIN_MS
    this.counts = [];
  }
  add(data) {
    const frames = data.numberOfFrames;
    const samples = new Float32Array(frames);
    try {
      data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
    } catch (_) {
      // some decoders only give interleaved output
      const all = new Float32Array(frames * data.numberOfChannels);
      data.copyTo(all, { planeIndex: 0, format: 'f32' });
      for (let i = 0; i < frames; i++) samples[i] = all[i * data.numberOfChannels];
    }
    this.addSamples(samples, data.sampleRate, data.timestamp / 1000);
  }
  addSamples(samples, rate, startMs) {
    const perBin = (rate * BIN_MS) / 1000;
    const first = (startMs * rate) / 1000;
    for (let i = 0; i < samples.length; i++) {
      const bin = Math.floor((first + i) / perBin);
      this.bins[bin] = (this.bins[bin] || 0) + samples[i] * samples[i];
      this.counts[bin] = (this.counts[bin] || 0) + 1;
    }
  }
  /** Bins louder than the quiet parts by a margin; short gaps filled, blips removed. */
  activity() {
    const n = this.bins.length;
    const db = new Float32Array(n);
    for (let i = 0; i < n; i++) db[i] = this.counts[i] ? 10 * Math.log10(this.bins[i] / this.counts[i] + 1e-10) : -100;
    const sorted = [...db].filter((v) => v > -99).sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.15)] ?? -60;
    const loud = sorted[Math.floor(sorted.length * 0.9)] ?? -20;
    const threshold = floor + Math.max(6, (loud - floor) * 0.35);
    const activity = new Uint8Array(n);
    for (let i = 0; i < n; i++) activity[i] = db[i] > threshold ? 1 : 0;
    fillRuns(activity, 0, 6); // gaps under 300 ms
    fillRuns(activity, 1, 4, 0); // blips under 200 ms
    return activity;
  }
}

function fillRuns(activity, value, maxLength, replacement = 1 - value) {
  let start = -1;
  for (let i = 0; i <= activity.length; i++) {
    if (i < activity.length && activity[i] === value) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start < maxLength && start > 0 && i < activity.length) activity.fill(replacement, start, i);
      start = -1;
    }
  }
}

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------

/**
 * Returns {cues, blocks: [{from, to, shiftMs}]} with each cue moved. `cues` sorted by start.
 */
export function alignCues(cues, activity) {
  const n = cues.length;
  if (n === 0) return { cues, blocks: [] };
  const prefix = new Int32Array(activity.length + 1);
  for (let i = 0; i < activity.length; i++) prefix[i + 1] = prefix[i] + activity[i];
  const covered = (startMs, endMs) => {
    const a = Math.min(activity.length, Math.max(0, Math.round(startMs / BIN_MS)));
    const b = Math.min(activity.length, Math.max(0, Math.round(endMs / BIN_MS)));
    return b > a ? prefix[b] - prefix[a] : 0;
  };

  const steps = Math.round(MAX_SHIFT_MS / STEP_MS);
  const k = 2 * steps + 1;
  const shiftOf = (j) => (j - steps) * STEP_MS;

  // One shift for everything first: the starting point, and the fallback.
  const total = new Float64Array(k);
  for (const cue of cues) for (let j = 0; j < k; j++) total[j] += covered(cue.start + shiftOf(j), cue.end + shiftOf(j));
  let global = steps;
  for (let j = 0; j < k; j++) if (total[j] > total[global] || (total[j] === total[global] && Math.abs(j - steps) < Math.abs(global - steps))) global = j;

  // Dynamic programming over lines: best[j] = best score with the current line shifted by j.
  let best = new Float64Array(k);
  for (let j = 0; j < k; j++) best[j] = j === global ? 0 : -SPLIT_PENALTY_BINS;
  const from = []; // per line: Int32Array of the previous line's shift index
  // Lines keep their order: a line may not move before the previous line's new start.
  const prefixTop = new Int32Array(k);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < k; j++) prefixTop[j] = j > 0 && best[prefixTop[j - 1]] >= best[j] ? prefixTop[j - 1] : j;
    const gapSteps = i === 0 ? k : Math.floor((cues[i].start - cues[i - 1].start) / STEP_MS);
    const next = new Float64Array(k);
    const back = new Int32Array(k);
    const cue = cues[i];
    for (let j = 0; j < k; j++) {
      const top = prefixTop[Math.min(k - 1, j + gapSteps)];
      const stay = best[j];
      const jump = best[top] - SPLIT_PENALTY_BINS;
      const score = covered(cue.start + shiftOf(j), cue.end + shiftOf(j));
      if (stay >= jump) {
        next[j] = stay + score;
        back[j] = j;
      } else {
        next[j] = jump + score;
        back[j] = top;
      }
    }
    from.push(back);
    best = next;
  }
  let j = 0;
  for (let x = 1; x < k; x++) if (best[x] > best[j] || (best[x] === best[j] && x === global)) j = x;
  const shifts = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    shifts[i] = j;
    j = from[i][j];
  }

  const moved = cues.map((cue, i) => ({ ...cue, start: Math.max(0, cue.start + shiftOf(shifts[i])), end: Math.max(0, cue.end + shiftOf(shifts[i])) }));
  const blocks = [];
  for (let i = 0; i < n; i++) {
    const shiftMs = shiftOf(shifts[i]);
    if (blocks.length && blocks[blocks.length - 1].shiftMs === shiftMs) blocks[blocks.length - 1].to = i;
    else blocks.push({ from: i, to: i, shiftMs });
  }
  const before = total[steps];
  let after = 0;
  for (const cue of moved) after += covered(cue.start, cue.end);
  return { cues: moved.sort((a, b) => a.start - b.start), blocks, coveredBefore: before * BIN_MS, coveredAfter: after * BIN_MS };
}
