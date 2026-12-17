// The User tab (user.html), its pages (look.html, language.html, anime-info.html, jimaku.html)
// and the About page (about.html).
import { USER_ICONS } from './user-icons.js';
import { stepSlider } from './steps.js';
import { hasJimaku, hasKey, removeKey, setupKeyForm } from './jimaku.js';

// ttsu's local address; its settings pages open inside the User tab.
const TTSU_ORIGIN = 'https://appassets.androidplatform.net';

function svg(path, className) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 256 256');
  el.setAttribute('class', className);
  el.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  p.setAttribute('fill', 'currentColor');
  el.append(p);
  return el;
}

// Searching the settings: one row for each, [setting, its page, address]. "find" is the setting's
// name on a ttsu page, which then scrolls to it.
const searchInput = document.getElementById('settings-search');
if (searchInput) {
  const inReader = [
    'Warna halaman', 'Cara membaca', 'Arah tulisan', 'Huruf utama', 'Huruf cadangan', 'Ketebalan huruf', 'Ukuran huruf',
    'Jarak antarbaris', 'Jarak antarparagraf', 'Menjorok awal paragraf', 'Rata kiri-kanan', 'Layar tetap menyala', 'Furigana',
    'Samarkan gambar', 'Penanda otomatis', 'Info di bawah halaman',
  ];
  const inDictionary = ['Daftar kamus', 'Cari arti kata', 'Warna popup', 'Huruf popup', 'Ukuran huruf popup', 'Lebar popup', 'Tinggi popup', 'Semua pengaturan Yomitan'];
  const ttsu = (tab, page) => (name) => [name, page, `${TTSU_ORIGIN}/settings?tab=${tab}&find=${encodeURIComponent(name)}`];
  const settings = [
    ['Tema', 'Tampilan', 'look.html'],
    ['Warna aplikasi', 'Tampilan', 'look.html'],
    ['Bar waktu video', 'Tampilan', 'look.html'],
    ['Ikon aplikasi', 'Tampilan', 'look.html'],
    ['Bahasa', 'Bahasa dan nama', 'language.html'],
    ['Nama aplikasi', 'Bahasa dan nama', 'language.html'],
    ...inReader.map(ttsu('Reader', 'Tampilan baca')),
    ['Urutan buku', 'Membaca', `${TTSU_ORIGIN}/settings?tab=Reader&section=shelf`],
    ['Statistik', 'Membaca', `${TTSU_ORIGIN}/statistics`],
    ...['Catat statistik'].map(ttsu('Statistics', 'Atur statistik')),
    ['Info anime', 'Menonton', 'anime-info.html'],
    ['API key Jimaku', 'Subtitle Jimaku', 'jimaku.html'],
    ...inDictionary.map(ttsu('Dictionary', 'Kamus')),
    ['Kartu Anki', 'Kamus & Anki', `${TTSU_ORIGIN}/settings?tab=Dictionary&section=anki`],
    ...['Ekspor cadangan', 'Impor cadangan'].map(ttsu('Data', 'Cadangan')),
    ['Tentang', 'Lainnya', 'about.html'],
  ];
  const list = document.getElementById('search-list');
  const rows = settings.map(([name, page, href]) => {
    const row = document.createElement('li');
    const link = document.createElement('a');
    const small = document.createElement('small');
    small.textContent = page;
    link.href = href;
    link.append(name, small);
    row.append(link);
    // The shown text is translated (i18n.js), the Indonesian name is always found too.
    return { row, name };
  });
  list.append(...rows.map(({ row }) => row));

  const clear = document.getElementById('search-clear');
  clear.append(svg(USER_ICONS.x, 'icon'));
  searchInput.before(svg(USER_ICONS.magnifyingGlass, 'icon'));
  const plain = (text) => text.normalize('NFKC').toLowerCase();
  const search = () => {
    const words = plain(searchInput.value).split(/\s+/).filter(Boolean);
    let found = 0;
    for (const { row, name } of rows) {
      const text = plain(`${row.textContent} ${name}`);
      row.hidden = !words.every((word) => text.includes(word));
      if (!row.hidden) found++;
    }
    const searching = words.length > 0;
    document.getElementById('search-found').hidden = !searching;
    document.getElementById('search-none').hidden = found > 0;
    list.hidden = found === 0;
    clear.hidden = !searchInput.value;
    for (const group of document.querySelectorAll('.group')) group.hidden = searching;
  };
  searchInput.addEventListener('input', search);
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) searchInput.blur();
  });
  clear.addEventListener('click', () => {
    searchInput.value = '';
    search();
    searchInput.focus();
  });
}

for (const link of document.querySelectorAll('.menu a')) {
  if (link.dataset.ttsu) link.href = TTSU_ORIGIN + link.dataset.ttsu;
  if (link.dataset.icon) link.prepend(svg(USER_ICONS[link.dataset.icon], 'icon'));
  link.append(svg(USER_ICONS.caret, 'caret'));
}

document.querySelector('.back')?.append(svg(USER_ICONS.caret, 'icon'));

// Version: the app passes it in the address (user.html?v=1.0).
const version = new URLSearchParams(location.search).get('v') || '';
// The app's name, chosen in the User tab (AppName.kt).
const nameBridge = window.AnimeAppName;
function showName() {
  const name = nameBridge?.get() ?? 'Donatsu';
  for (const el of document.querySelectorAll('#version-line, .version')) el.textContent = `${name} ${version}`.trim();
  for (const el of document.querySelectorAll('.about h1')) el.textContent = name;
}
showName();
const about = document.getElementById('about-link');
if (about && version) about.href = `about.html?v=${encodeURIComponent(version)}`;

/** Cross-fades the page while `change` recolours or translates it. */
function crossFade(change, settledMs) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change();
    return;
  }
  document.documentElement.dataset.morph = 'recolour';
  const transition = document.startViewTransition(() => {
    change();
    // The app answers through scripts of its own; give them a moment.
    return new Promise((resolve) => {
      window.addEventListener('animeapp-theme', () => resolve(), { once: true });
      setTimeout(resolve, settledMs);
    });
  });
  const tidy = () => delete document.documentElement.dataset.morph;
  transition.ready.catch(() => {});
  transition.finished.then(tidy, tidy);
}

// App language (User tab): Indonesian, English or Japanese. Saved by the app (AppLanguage.kt), which
// also switches every page (assets/animeapp/i18n.js).
const languageBridge = window.AnimeAppLanguage;
const languageSection = document.getElementById('language-section');
if (languageBridge && languageSection) {
  languageSection.hidden = false;
  const buttons = languageSection.querySelectorAll('button[data-language]');
  const show = () => {
    const language = languageBridge.get();
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.language === language));
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      crossFade(() => {
        languageBridge.set(button.dataset.language);
        show();
      }, 120);
    });
  }
  show();
}

// App name (User tab): what the home screen shows under the icon.
const nameSection = document.getElementById('name-section');
if (nameBridge && nameSection) {
  nameSection.hidden = false;
  const buttons = nameSection.querySelectorAll('button[data-name]');
  const show = () => {
    const name = nameBridge.get();
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.name === name));
    showName();
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      nameBridge.set(button.dataset.name);
      show();
      document.getElementById('name-note').hidden = false;
    });
  }
  show();
}

// The app's icon (look.html): one of the app's own, or an extra one with the user's picture.
const iconSection = document.getElementById('icon-section');
if (nameBridge?.iconPicture && iconSection) {
  iconSection.hidden = false;
  const buttons = iconSection.querySelectorAll('button[data-app-icon]');
  const show = () => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.appIcon === nameBridge.icon()));
  };
  for (const button of buttons) {
    button.querySelector('img').src = nameBridge.iconPicture(button.dataset.appIcon);
    button.addEventListener('click', () => {
      nameBridge.setIcon(button.dataset.appIcon);
      show();
      document.getElementById('icon-note').hidden = false;
    });
  }
  show();

  document.getElementById('icon-own').hidden = !nameBridge.canPin();
  const file = document.getElementById('icon-file');
  file.addEventListener('change', async () => {
    const picture = file.files[0];
    file.value = '';
    if (!picture) return;
    try {
      if (!nameBridge.pin(await iconFrom(picture))) throw new Error('The home screen refused');
    } catch {
      document.getElementById('icon-own-note').textContent = 'Gambar ini tidak bisa dipakai. Coba gambar lain.';
    }
  });
}

/** The middle of a picture as an icon of 432px. Phones show only its inner 288px and cut that to their shape. */
async function iconFrom(file) {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 432;
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, 432, 432);
  for (const [at, size] of [[0, 432], [72, 288]]) {
    draw.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, at, at, size, size);
  }
  image.close();
  return canvas.toDataURL('image/png');
}

// Anime info from AniList for the Watch tab's collections (collections.js reads the same key).
const animeInfoSection = document.getElementById('anime-info-section');
if (animeInfoSection) {
  const key = 'animeapp.player.anilist';
  const buttons = animeInfoSection.querySelectorAll('button[data-anilist]');
  const show = () => {
    const value = localStorage.getItem(key) === 'off' ? 'off' : 'on';
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.anilist === value));
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      localStorage.setItem(key, button.dataset.anilist);
      show();
    });
  }
  show();
}

// The API key for Jimaku's subtitles (jimaku.js): enter it, or delete the saved one.
const jimakuForm = document.getElementById('jimaku-key-form');
if (jimakuForm && hasJimaku()) {
  const show = () => {
    document.getElementById('jimaku-saved').hidden = !hasKey();
    jimakuForm.hidden = hasKey();
  };
  setupKeyForm(jimakuForm, show);
  document.getElementById('jimaku-remove').addEventListener('click', () => {
    removeKey();
    show();
  });
  show();
}

// App theme (User tab): dark, light, or follow the phone. Saved by the app (AppTheme.kt),
// which also recolours every page and the bars.
const themeBridge = window.AnimeAppTheme;
const themeSection = document.getElementById('theme-section');
if (themeBridge && themeSection) {
  themeSection.hidden = false;
  const buttons = themeSection.querySelectorAll('button[data-mode]');
  const show = () => {
    const mode = themeBridge.mode();
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      crossFade(() => {
        themeBridge.set(button.dataset.mode);
        show();
      }, 250);
    });
  }
  show();
}

// The two colours (look.html): the app's, and the time bar's (which can be the app's). Saved by
// the app (AppTheme.kt), which also recolours every page and the bars.
const COLORS = ['#5865f2', '#1f8bff', '#1abc9c', '#23a55a', '#f0b232', '#f47b3a', '#ff0033', '#eb459e', '#9b59b6'];
const colorSection = document.getElementById('color-section');

/** "#rrggbb" of hue (0-360), saturation and lightness (0-100), and back. */
function fromHsl(h, s, l) {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const part = (n) => {
    const k = (n + h / 30) % 12;
    const value = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * value).toString(16).padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}
function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const most = Math.max(r, g, b);
  const spread = most - Math.min(r, g, b);
  const l = most - spread / 2;
  let h = 0;
  if (spread) h = most === r ? ((g - b) / spread) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  const s = spread ? spread / (1 - Math.abs(2 * l - 1)) : 0;
  return [(h * 60 + 360) % 360, s * 100, l * 100];
}

if (themeBridge?.colors && colorSection) {
  colorSection.hidden = false;
  const chosen = JSON.parse(themeBridge.colors()); // { accent, seek ('' = the app's), ink }
  const save = () => themeBridge.setColors(chosen.accent, chosen.seek);
  const rows = [];
  const refresh = () => rows.forEach((show) => show());

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function colorRow(key, title) {
    const row = element('div', 'color-row');
    row.append(element('h3', '', title));
    const mixer = element('div', 'color-mix');
    mixer.hidden = true;
    const choose = (color) => {
      mixer.hidden = true;
      chosen[key] = color;
      save();
      refresh();
    };
    let same = null;
    if (key === 'seek') {
      same = element('button', 'color-same', 'Ikut aplikasi');
      same.addEventListener('click', () => choose(''));
      row.append(element('div', 'seek-sample'), same);
    }
    const swatches = element('div', 'swatches');
    const buttons = COLORS.map((color) => {
      const button = element('button', 'swatch');
      button.style.setProperty('--c', color);
      button.setAttribute('aria-label', color);
      button.addEventListener('click', () => choose(color));
      return [color, button];
    });
    const mix = element('button', 'swatch mix');
    mix.title = 'Warna lain';
    swatches.append(...buttons.map(([, button]) => button), mix);

    // Any other colour, from three sliders.
    const sliders = [['Rona', 0, 360], ['Kepekatan', 0, 100], ['Kecerahan', 20, 80]].map(([name, min, max]) => {
      const label = element('label', '', name);
      const input = document.createElement('input');
      Object.assign(input, { type: 'range', min, max, step: 5 });
      label.append(input);
      mixer.append(label);
      return { input, draw: stepSlider(input) };
    });
    sliders[0].input.parentElement.classList.add('hue');
    for (const { input } of sliders) {
      input.addEventListener('input', () => {
        chosen[key] = fromHsl(...sliders.map((slider) => Number(slider.input.value)));
        document.documentElement.style.setProperty(`--user-${key}`, chosen[key]);
        refresh();
      });
      input.addEventListener('change', save);
    }
    mix.addEventListener('click', () => {
      mixer.hidden = !mixer.hidden;
      toHsl(chosen[key] || chosen.accent).forEach((value, i) => {
        sliders[i].input.value = String(value);
        sliders[i].draw();
      });
    });
    row.append(swatches, mixer);

    rows.push(() => {
      const color = chosen[key];
      for (const [preset, button] of buttons) button.setAttribute('aria-pressed', String(preset === color));
      same?.setAttribute('aria-pressed', String(!color));
      mix.setAttribute('aria-pressed', String(Boolean(color) && !COLORS.includes(color)));
      mix.style.setProperty('--c', color || 'transparent');
    });
    return row;
  }
  document.getElementById('color-card').append(colorRow('accent', 'Warna aplikasi'), colorRow('seek', 'Bar waktu video'));
  refresh();
}
