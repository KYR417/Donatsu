// Reads a Matroska (.mkv/.webm) file without loading it whole: the track list, the timing of
// embedded text subtitles, and the raw frames of an audio track. Used for subtitle sync.
//
// `read(position, length)` returns a Promise<Uint8Array> (File.slice in the page, fs in tests).

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  Language: 0x22b59c,
  LanguageIETF: 0x22b59d,
  Name: 0x536e,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  BlockDuration: 0x9b,
};

const CHUNK = 8 * 1024 * 1024;

/** Sequential reader with an 8 MB window. */
class Reader {
  constructor(read, size) {
    this.read = read;
    this.size = size;
    this.start = 0;
    this.bytes = new Uint8Array(0);
  }
  async ensure(position, length) {
    if (position >= this.start && position + length <= this.start + this.bytes.length) return;
    const want = Math.min(Math.max(CHUNK, length), this.size - position);
    this.bytes = await this.read(position, want);
    this.start = position;
  }
  async bytesAt(position, length) {
    await this.ensure(position, length);
    const from = position - this.start;
    return this.bytes.subarray(from, from + length);
  }
  /** EBML variable-size number; `keepMarker` for IDs. Returns {value, length, unknown}. */
  async vint(position, keepMarker) {
    const [first] = await this.bytesAt(position, 1);
    let length = 1;
    while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
    if (length > 8) throw new Error('Bukan file MKV yang valid.');
    const bytes = await this.bytesAt(position, length);
    let value = keepMarker ? first : first & (0xff >> length);
    let allOnes = value === (0xff >> length);
    for (let i = 1; i < length; i++) {
      value = value * 256 + bytes[i];
      if (bytes[i] !== 0xff) allOnes = false;
    }
    return { value, length, unknown: !keepMarker && allOnes };
  }
  async header(position) {
    const id = await this.vint(position, true);
    const size = await this.vint(position + id.length, false);
    return { id: id.value, dataStart: position + id.length + size.length, size: size.unknown ? Infinity : size.value };
  }
}

const readUint = (bytes) => bytes.reduce((n, b) => n * 256 + b, 0);
const readFloat = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return bytes.length === 4 ? view.getFloat32(0) : view.getFloat64(0);
};
const readText = (bytes) => new TextDecoder().decode(bytes).replace(/\0+$/, '');

function blockHeader(bytes) {
  // track number (vint), int16 relative timestamp, flags
  let length = 1;
  while (length <= 8 && !(bytes[0] & (0x80 >> (length - 1)))) length++;
  let track = bytes[0] & (0xff >> length);
  for (let i = 1; i < length; i++) track = track * 256 + bytes[i];
  const relative = (bytes[length] << 24) >> 16 | bytes[length + 1];
  return { track, relative, headerLength: length + 3, lacing: (bytes[length + 2] >> 1) & 3 };
}

/**
 * Walks the file once. `wantTrack(track)` says which tracks' frames to collect.
 * Returns {tracks, frames: Map<trackNumber, [{time, duration, data}]>} with times in ms.
 * `onProgress(fraction)` is called now and then. `tracksOnly` stops before the first cluster.
 */
export async function readMatroska(read, size, { wantTrack = () => false, tracksOnly = false, onProgress, signal } = {}) {
  const reader = new Reader(read, size);
  const head = await reader.header(0);
  if (head.id !== ID.EBML) throw new Error('Bukan file MKV/WebM.');
  let scale = 1e6; // ns per timestamp unit
  const tracks = [];
  const frames = new Map();
  let clusterTime = 0;
  let wanted = null;

  const CONTAINERS = new Set([ID.Segment, ID.Tracks, ID.TrackEntry, ID.Audio, ID.Cluster, ID.BlockGroup, ID.Info]);
  // stack of container ends; elements are read in order
  const ends = [size];
  let track = null;
  let group = null;
  let position = head.dataStart + head.size;
  let lastProgress = 0;

  while (position < size) {
    while (ends.length > 1 && position >= ends[ends.length - 1]) {
      const closed = ends.pop();
      if (closed === group?.end) finishGroup();
      if (closed === track?.end) track = null;
    }
    if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    let element;
    try {
      element = await reader.header(position);
    } catch (_) {
      break;
    }
    const { id, dataStart } = element;
    const end = Math.min(size, dataStart + element.size);
    if (onProgress && position - lastProgress > 4 * 1024 * 1024) {
      lastProgress = position;
      onProgress(position / size);
    }

    if (CONTAINERS.has(id)) {
      if (id === ID.TrackEntry) {
        track = { end, number: 0, type: 0, codec: '', language: 'und', name: '', codecPrivate: null, sampleRate: 0, channels: 0 };
        tracks.push(track);
      }
      if (id === ID.Tracks) wanted = null;
      if (id === ID.BlockGroup) group = { end, block: null, duration: null };
      if (id === ID.Cluster && tracksOnly) return { tracks, frames };
      if (id === ID.Cluster && wanted === null) wanted = new Set(tracks.filter((t) => wantTrack(t)).map((t) => t.number));
      ends.push(end);
      position = dataStart;
      continue;
    }

    const small = element.size <= 1024 * 1024;
    switch (id) {
      case ID.TimestampScale: scale = readUint(await reader.bytesAt(dataStart, element.size)); break;
      case ID.TrackNumber: if (track) track.number = readUint(await reader.bytesAt(dataStart, element.size)); break;
      case ID.TrackType: if (track) track.type = readUint(await reader.bytesAt(dataStart, element.size)); break;
      case ID.CodecID: if (track) track.codec = readText(await reader.bytesAt(dataStart, element.size)); break;
      case ID.Language: if (track) track.language = readText(await reader.bytesAt(dataStart, element.size)); break;
      case ID.LanguageIETF: if (track) track.language = readText(await reader.bytesAt(dataStart, element.size)); break;
      case ID.Name: if (track) track.name = readText(await reader.bytesAt(dataStart, element.size)); break;
      case ID.CodecPrivate: if (track && small) track.codecPrivate = (await reader.bytesAt(dataStart, element.size)).slice(); break;
      case ID.SamplingFrequency: if (track) track.sampleRate = readFloat(await reader.bytesAt(dataStart, element.size)); break;
      case ID.Channels: if (track) track.channels = readUint(await reader.bytesAt(dataStart, element.size)); break;
      case ID.Timestamp: clusterTime = readUint(await reader.bytesAt(dataStart, element.size)); break;
      case ID.SimpleBlock:
      case ID.Block: {
        const first = await reader.bytesAt(dataStart, Math.min(12, element.size));
        const info = blockHeader(first);
        if (wanted?.has(info.track)) {
          const data = (await reader.bytesAt(dataStart, element.size)).slice(info.headerLength);
          const frame = { track: info.track, time: ((clusterTime + info.relative) * scale) / 1e6, duration: null, data, lacing: info.lacing };
          if (id === ID.Block && group) group.block = frame;
          else addFrame(frame);
        }
        break;
      }
      case ID.BlockDuration: if (group) group.duration = (readUint(await reader.bytesAt(dataStart, element.size)) * scale) / 1e6; break;
      default: break;
    }
    if (element.size === Infinity) break;
    position = end;
  }
  if (group) finishGroup();
  onProgress?.(1);
  return { tracks, frames };

  function finishGroup() {
    if (group?.block) {
      group.block.duration = group.duration;
      addFrame(group.block);
    }
    group = null;
  }
  function addFrame(frame) {
    if (!frames.has(frame.track)) frames.set(frame.track, []);
    frames.get(frame.track).push(frame);
  }
}

export const TRACK_VIDEO = 1;
export const TRACK_AUDIO = 2;
export const TRACK_SUBTITLE = 0x11;

/** Text subtitle tracks (ASS/SSA/SRT) of a file. */
export const isTextSubtitle = (t) => t.type === TRACK_SUBTITLE && /^S_TEXT\//.test(t.codec);

const NOT_DIALOGUE_STYLE = /^(op|ed)|(op|ed)$|song|lyric|kara|insert|roma|sign|title|next|credit|staff/i;

/** Cues {start, end, text} (ms) from an embedded text subtitle track's frames. */
export function framesToCues(track, frames) {
  const ass = /ASS|SSA/.test(track.codec);
  const cues = [];
  for (const frame of frames) {
    if (frame.duration == null) continue;
    let text = new TextDecoder().decode(frame.data);
    let signs = false;
    if (ass) {
      // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
      const parts = text.split(',');
      text = parts.slice(8).join(',');
      // Signs (positioned text) and songs (karaoke, OP/ED styles) are not dialogue.
      signs = /\\(pos|move|p[1-9]|k[fo]?\d)/i.test(text) || NOT_DIALOGUE_STYLE.test(parts[2] || '');
      text = text.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
    } else {
      text = text.replace(/<[^>]+>/g, '');
    }
    text = text.trim();
    if (!text || signs) continue;
    cues.push({ start: frame.time, end: frame.time + frame.duration, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/**
 * The frames inside one block. Blocks may hold several frames ("lacing"), mostly audio.
 * Returns an array of Uint8Array.
 */
export function blockFrames(block) {
  const { data, lacing } = block;
  if (!lacing) return [data];
  const count = data[0] + 1;
  let position = 1;
  const sizes = [];
  if (lacing === 1) {
    // Xiph: sizes as runs of 255
    for (let i = 0; i < count - 1; i++) {
      let size = 0;
      let byte;
      do {
        byte = data[position++];
        size += byte;
      } while (byte === 255);
      sizes.push(size);
    }
  } else if (lacing === 3) {
    // EBML: first size, then signed differences
    const read = () => {
      const first = data[position];
      let length = 1;
      while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
      let value = first & (0xff >> length);
      for (let i = 1; i < length; i++) value = value * 256 + data[position + i];
      position += length;
      return { value, length };
    };
    let size = read().value;
    sizes.push(size);
    for (let i = 1; i < count - 1; i++) {
      const { value, length } = read();
      size += value - (2 ** (7 * length - 1) - 1);
      sizes.push(size);
    }
  } else {
    // fixed: all equal
    const size = Math.floor((data.length - 1) / count);
    for (let i = 0; i < count - 1; i++) sizes.push(size);
  }
  const frames = [];
  for (const size of sizes) {
    frames.push(data.subarray(position, position + size));
    position += size;
  }
  frames.push(data.subarray(position));
  return frames;
}
