// Card making ("mining"): a picture of the scene and the audio of one subtitle line,
// sent to AnkiDroid through the app's bridge (window.animeappAnkiInvoke, from yomitan-shim.js).

const PICTURE_MAX_WIDTH = 960;
export const AUDIO_PAD_BEFORE = 0.15; // seconds of audio kept before/after the line
export const AUDIO_PAD_AFTER = 0.25;
const AUDIO_RATE = 24000; // mono WAV, plenty for speech

export function hasAnkiBridge() {
  return typeof window.animeappAnkiInvoke === 'function';
}

/** Calls the AnkiDroid bridge (AnkiConnect-style action); throws on error. */
export async function anki(action, params = {}) {
  if (!hasAnkiBridge()) throw new Error('Sambungan ke AnkiDroid tidak tersedia.');
  const result = JSON.parse(await window.animeappAnkiInvoke(JSON.stringify({ action, params, version: 2 })));
  if (result && typeof result === 'object' && !Array.isArray(result) && 'error' in result && result.error !== null) {
    throw new Error(String(result.error));
  }
  return result;
}

const stripHtml = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent || '').trim();
};

const findField = (names, ...patterns) => {
  for (const pattern of patterns) {
    const name = names.find((n) => pattern.test(n));
    if (name) return name;
  }
  return undefined;
};

/** Where pictures, audio and the sentence go in a note type's fields. */
function fieldsOf(names) {
  return {
    picture: findField(names, /^picture$/i, /picture|image|screenshot|gambar|画像/i),
    audio: findField(names, /sentence.?audio/i, /^audio$/i, /audio|sound|suara|音声/i),
    sentence: findField(names, /^sentence$/i, /^(?!.*audio).*(sentence|kalimat|例文|文)/i),
  };
}

/** The newest card added today (to "complete" it), or null. */
export async function lastAddedNote() {
  const ids = await anki('findNotes', { query: 'added:1' });
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const newest = Math.max(...ids);
  const [info] = await anki('notesInfo', { notes: [newest] });
  if (!info || !info.fields) return null;
  const names = Object.keys(info.fields).sort((a, b) => info.fields[a].order - info.fields[b].order);
  const label = stripHtml(info.fields[names[0]]?.value || '') || '(kosong)';
  const pictureField = fieldsOf(names).picture;
  const hasPicture = Boolean(pictureField && info.fields[pictureField].value.trim());
  return { id: newest, info, names, label, hasPicture };
}

// ---------------------------------------------------------------------------
// Picture and audio
// ---------------------------------------------------------------------------

function once(target, event) {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('Video tidak bisa dibaca.')); };
    const cleanup = () => {
      target.removeEventListener(event, ok);
      target.removeEventListener('error', fail);
    };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

function frameToJpeg(video) {
  const scale = Math.min(1, PICTURE_MAX_WIDTH / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gambar gagal dibuat.'))), 'image/jpeg', 0.85);
  });
}

function encodeWav(samples, rate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** Mono samples at `toRate` from a list of Float32Array chunks at `fromRate`. */
function resample(chunks, fromRate, toRate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const input = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) { input.set(c, offset); offset += c.length; }
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const output = new Float32Array(Math.floor(total / ratio));
  for (let i = 0; i < output.length; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = from; j < to; j++) sum += input[j];
    output[i] = to > from ? sum / (to - from) : 0;
  }
  return output;
}

/**
 * Plays [start, end] of a hidden copy of the video into Web Audio (not the speakers) and hands
 * over the sound piece by piece: onChunk(mono samples, rate, time in s of the first piece).
 * Takes as long as the stretch itself. `audioContext` must be made during the tap.
 */
async function recordAudio(video, audioContext, start, end, onChunk, signal) {
  const source = audioContext.createMediaElementSource(video);
  const recorder = audioContext.createScriptProcessor(4096, 2, 1);
  let recording = false;
  let heard = false;
  let from = start;
  recorder.onaudioprocess = (event) => {
    if (!recording) return;
    const input = event.inputBuffer;
    const left = input.getChannelData(0);
    const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
    const mono = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) mono[i] = (left[i] + right[i]) / 2;
    heard = true;
    onChunk(mono, audioContext.sampleRate, from);
  };
  source.connect(recorder);
  recorder.connect(audioContext.destination); // silent: nothing is written to the output

  try {
    await audioContext.resume();
    video.currentTime = start;
    await once(video, 'seeked');
    const playing = once(video, 'playing');
    await video.play();
    await playing;
    from = video.currentTime;
    recording = true;
    await new Promise((resolve) => {
      const tick = () => {
        if (video.currentTime >= end || video.ended || video.paused || signal?.aborted) resolve();
        else setTimeout(tick, 30);
      };
      tick();
    });
    recording = false;
    video.pause();
  } finally {
    source.disconnect();
    recorder.disconnect();
  }
  if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
  if (!heard) throw new Error('Suara tidak terekam.');
}

/** Runs `use` with a hidden copy of the video (so the one on screen is not disturbed). */
async function withCopy(src, use) {
  const copy = document.createElement('video');
  copy.preload = 'auto';
  copy.playsInline = true;
  copy.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(copy);
  try {
    const loaded = once(copy, 'loadedmetadata');
    copy.src = src;
    await loaded;
    return await use(copy);
  } finally {
    copy.removeAttribute('src');
    copy.load();
    copy.remove();
  }
}

/**
 * The scene's picture: the frame on screen if the video is paused inside the line (the scene
 * the user chose), otherwise the middle of the line.
 */
export async function capturePicture({ mainVideo, src, startMs, endMs }) {
  const now = mainVideo.currentTime * 1000;
  if (now >= startMs - 500 && now <= endMs + 500 && mainVideo.readyState >= 2) return frameToJpeg(mainVideo);
  return withCopy(src, async (copy) => {
    copy.currentTime = (startMs + endMs) / 2000;
    await once(copy, 'seeked');
    return frameToJpeg(copy);
  });
}

/** Records the sound of [startMs, endMs]; see recordAudio for onChunk. */
export async function recordStretch({ src, startMs, endMs, audioContext, onChunk, signal }) {
  return withCopy(src, (copy) => {
    const end = endMs / 1000;
    const stop = Number.isFinite(copy.duration) ? Math.min(copy.duration, end) : end;
    return recordAudio(copy, audioContext, Math.max(0, startMs / 1000), stop, onChunk, signal);
  });
}

/** WAV of [start, end] (s) out of recorded chunks that begin at `from` (s). */
export function cutWav(chunks, rate, from, start, end) {
  const first = Math.max(0, Math.round((start - from) * rate));
  const last = Math.max(first, Math.round((end - from) * rate));
  const pieces = [];
  let offset = 0;
  for (const chunk of chunks) {
    const piece = chunk.subarray(Math.max(0, first - offset), Math.max(0, last - offset));
    if (piece.length > 0) pieces.push(piece);
    offset += chunk.length;
  }
  return encodeWav(resample(pieces, rate, AUDIO_RATE), AUDIO_RATE);
}

// ---------------------------------------------------------------------------
// Sending to AnkiDroid
// ---------------------------------------------------------------------------

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function storeMedia({ picture, audio }, baseName) {
  const stamp = Date.now();
  const safe = baseName.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'video';
  const store = async (blob, extension) =>
    blob ? anki('storeMediaFile', { filename: `animeapp_${safe}_${stamp}.${extension}`, data: await blobToBase64(blob) }) : null;
  const pictureName = await store(picture, 'jpg');
  const audioName = await store(audio, 'wav');
  return { img: pictureName ? `<img src="${pictureName}">` : '', sound: audioName ? `[sound:${audioName}]` : '' };
}

/** Adds the picture, the line's audio (and the sentence, if empty) to an existing card. */
export async function completeNote(note, media, sentence, baseName) {
  const fields = fieldsOf(note.names);
  if (!fields.picture && !fields.audio) {
    throw new Error('Tipe kartu ini tidak punya kolom gambar atau audio.');
  }
  const stored = await storeMedia(media, baseName);
  const value = (name) => note.info.fields[name]?.value || '';
  const updates = {};
  if (fields.picture && stored.img) updates[fields.picture] = stored.img;
  if (fields.audio && stored.sound) {
    const old = value(fields.audio);
    updates[fields.audio] = old.includes('[sound:') ? `${old}${stored.sound}` : stored.sound;
  }
  if (fields.sentence) {
    const old = value(fields.sentence);
    const oldText = stripHtml(old).replace(/\s+/g, '');
    const newText = stripHtml(sentence).replace(/\s+/g, '');
    if (!oldText) {
      updates[fields.sentence] = sentence;
    } else if (newText.includes(oldText) && newText.length > oldText.length) {
      // The dictionary saw only part of the line (it stops at a line break): use the whole
      // sentence, with the looked-up word still in bold.
      const word = /<b>([^<]+)<\/b>/.exec(old)?.[1];
      updates[fields.sentence] = word ? sentence.replace(word, `<b>${word}</b>`) : sentence;
    }
  }
  await anki('updateNoteFields', { note: { id: note.id, fields: updates } });
}

/** A new sentence card (the AnimeApp note type) with the picture and audio. */
export async function addSentenceNote(media, sentence, baseName) {
  const setup = await anki('animeappSetup');
  const fields = fieldsOf(setup.fields);
  const stored = await storeMedia(media, baseName);
  const values = { [setup.fields[0]]: sentence };
  if (fields.sentence) values[fields.sentence] = sentence;
  if (fields.picture) values[fields.picture] = stored.img;
  if (fields.audio) values[fields.audio] = stored.sound;
  // Shows the sentence (not a single word) on the front of the card.
  if (setup.fields.includes('IsSentenceCard')) values.IsSentenceCard = '1';
  return anki('addNote', {
    note: {
      deckName: setup.deck,
      modelName: setup.model,
      fields: values,
      tags: ['animeapp', 'kalimat'],
      options: { allowDuplicate: true },
    },
  });
}
