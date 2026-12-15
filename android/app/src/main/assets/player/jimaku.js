// Japanese subtitles from jimaku.cc. The app does the asking (JimakuBridge.kt), because it keeps
// the user's API key; a page never sees the key again once it is saved.

const bridge = () => window.AnimeAppJimaku;
export const hasJimaku = () => Boolean(bridge());
export const hasKey = () => Boolean(bridge()?.hasKey());
export const removeKey = () => bridge()?.removeKey();

const SUBTITLE = /\.(srt|vtt|ass|ssa)$/i;

const waiting = new Map();
let lastRequest = 0;
window.animeAppJimaku = (request, answer) => {
  waiting.get(request)?.(answer);
  waiting.delete(request);
};

/** Asks the app; rejects with an Error whose message can be shown. */
async function ask(method, ...args) {
  const answer = await new Promise((resolve) => {
    const request = ++lastRequest;
    waiting.set(request, resolve);
    bridge()[method](request, ...args);
  });
  if (answer.status === 200) return answer;
  const error = new Error(messageOf(answer.status));
  error.status = answer.status;
  throw error;
}

function messageOf(status) {
  if (status === 0) return 'Jimaku tidak bisa dihubungi. Periksa internet.';
  if (status === 401) return 'API key ditolak Jimaku. Periksa lagi key-nya.';
  if (status === 429) return 'Terlalu banyak permintaan ke Jimaku. Coba lagi sebentar lagi.';
  return 'Jimaku sedang bermasalah. Coba lagi nanti.';
}

const list = (answer) => {
  const items = JSON.parse(answer.body);
  return Array.isArray(items) ? items : [];
};

export const searchById = async (anilistId) => list(await ask('search', anilistId, ''));
export const searchByTitle = async (title) => list(await ask('search', 0, title));

/** { files: the subtitle files, others: how many files the app can't open (zip, 7z...) }. */
export async function filesOf(entryId, episode = null) {
  const all = list(await ask('files', entryId, episode ?? -1));
  const files = all.filter((file) => SUBTITLE.test(file.name));
  files.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
  return { files, others: all.length - files.length };
}

/** The subtitle as a File, like one picked on the phone. */
export async function downloadFile(file) {
  const { data } = await ask('download', file.url);
  return new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], file.name);
}

/**
 * The form for the API key (in the Player and in the settings): an input, a button and a
 * .jimaku-key-status line. The key is only kept when Jimaku accepts it.
 */
export function setupKeyForm(form, onSaved) {
  const input = form.querySelector('input');
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('.jimaku-key-status');
  const say = (text) => {
    status.textContent = text;
    status.hidden = !text;
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!input.value.trim() || button.disabled) return;
    button.disabled = true;
    say('Memeriksa key…');
    try {
      await ask('saveKey', input.value);
      input.value = '';
      input.blur();
      say('');
      onSaved();
    } catch (error) {
      say(error.message);
    } finally {
      button.disabled = false;
    }
  });
}
