// The Home tab (home.html). Videos come from the same database as the Watch tab; books, reading
// statistics and dictionaries from the other pages through the app (HomeBridge.kt, home-books.js);
// cards from AnkiDroid (AnkiBridge.kt, "animeappHome").
import { ICONS, icon } from './icons.js';
import { listHistory } from './library.js';
import { groupHistory, inOrder, isFinished, isStarted, nextEpisode, pictureUrl, seriesTitle } from './collections.js';
import { dayKey, lastDays, watchedDays } from './days.js';

const $ = (selector) => document.querySelector(selector);
const app = window.AnimeAppHome;
const TTSU = 'https://appassets.androidplatform.net';
const SETUP_HIDDEN = 'animeapp.home.setupHidden';

const facts = { videos: [], groups: [], books: null, dictionaries: null, anki: null };
let chosenDay = dayKey();

for (const element of document.querySelectorAll('[data-icon]')) element.prepend(icon(element.dataset.icon));

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function locale() {
  const language = window.AnimeAppLanguage?.get() || 'id';
  return { id: 'id-ID', en: 'en-GB', ja: 'ja-JP' }[language];
}

// ---- Dictionary search ----
$('#search').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('#search-input').value.trim();
  if (text) app?.search(text);
});

// ---- Persiapan: only what is still missing, until all is done or it is hidden ----
function drawSetup() {
  const { books, dictionaries, anki } = facts;
  // Wait for every answer, so finished steps don't flash by as missing.
  const ready = books && dictionaries !== null && anki;
  const steps = ready
    ? [
        [dictionaries > 0, 'books', 'Pasang kamus', 'Ketuk kata untuk melihat artinya', () => goTo('/settings?tab=Dictionary')],
        [anki.ready, 'cards', 'Sambungkan AnkiDroid', 'Simpan kata jadi kartu hafalan', () => goTo('/settings?tab=Dictionary&section=anki')],
        [books.count > 0, 'bookOpen', 'Tambah buku', 'File EPUB dari HP', () => app?.openTab('read')],
        [facts.videos.length > 0, 'film', 'Tambah video', 'Video dan subtitle dari HP', () => app?.openTab('watch')],
      ]
    : [];
  const done = steps.filter(([finished]) => finished).length;
  $('#setup').hidden = done === steps.length || localStorage.getItem(SETUP_HIDDEN) === '1';
  $('#setup-count').textContent = `${done} dari ${steps.length} selesai`;
  $('#setup-list').replaceChildren(
    ...steps.map(([finished, iconName, title, detail, go]) => {
      const li = element('li', finished ? 'done' : '');
      const link = element('a');
      link.href = '#';
      link.append(icon(finished ? 'check' : iconName), title, element('small', '', detail));
      if (finished) {
        link.setAttribute('aria-disabled', 'true');
        link.tabIndex = -1;
      } else {
        const caret = icon('caretRight');
        caret.setAttribute('class', 'caret');
        link.append(caret);
      }
      link.addEventListener('click', (event) => {
        event.preventDefault();
        if (!finished) go();
      });
      li.append(link);
      return li;
    }),
  );
}
$('#setup-hide').addEventListener('click', () => {
  localStorage.setItem(SETUP_HIDDEN, '1');
  drawSetup();
});
function goTo(path) {
  location.href = TTSU + path;
}

// ---- Lanjutkan ----

/** The video to go on with: the last one if stopped halfway, else the episode after it. */
function videoToContinue() {
  const watched = facts.videos.filter((entry) => isStarted(entry) || isFinished(entry)).sort((a, b) => b.watchedAt - a.watchedAt);
  for (const entry of watched) {
    const group = facts.groups.find((g) => g.entries.some((e) => e.id === entry.id));
    const part = group?.parts.find((p) => p.entries.some((e) => e.id === entry.id));
    const next = isStarted(entry) ? entry : part && nextEpisode(inOrder(part.entries));
    if (next && !isFinished(next)) return { entry: next, part, readAt: entry.watchedAt };
  }
  return null;
}

function videoCard({ entry, part }) {
  const series = part?.series;
  const card = element('button', 'hero-card');
  card.type = 'button';
  if (series?.color) card.style.setProperty('--tint', series.color);
  const backdrop = element('div', 'hero-backdrop');
  const picture = pictureUrl(series?.banner || series?.cover) || entry.thumbnail;
  if (picture) {
    const img = element('img');
    img.src = picture;
    img.alt = '';
    backdrop.append(img);
  }
  const title = element('div', 'hero-title');
  const name = series ? seriesTitle(series) : entry.name.replace(/\.[^.]+$/, '');
  if (part?.logo) {
    const img = element('img', 'title-logo');
    img.src = pictureUrl(part.logo);
    img.alt = name;
    title.classList.add('with-logo');
    title.append(img);
  } else {
    title.textContent = name;
  }
  const started = isStarted(entry);
  const minutes = Math.max(1, Math.round(((entry.duration || 0) - entry.position) / 60));
  const left = started ? `${minutes} menit tersisa` : 'Belum ditonton';
  const episode = entry.view?.episode ?? entry.episode;
  const hasEpisode = series && episode !== null && episode !== undefined;
  const detail = element('div', 'hero-detail', hasEpisode ? `Episode ${episode} · ${left}` : left);
  const row = element('div', 'hero-row');
  const bar = element('div', 'hero-progress');
  bar.style.setProperty('--done', started ? `${Math.max(2, Math.round((entry.position / entry.duration) * 100))}%` : '0%');
  const play = element('span', 'hero-play');
  play.append(icon('play'), started ? 'Lanjutkan' : 'Putar');
  row.append(bar, play);
  const text = element('div', 'hero-text');
  text.append(title, detail, row);
  card.append(backdrop, text);
  card.addEventListener('click', () => app?.openVideo(entry.id));
  return card;
}

function bookCard(book) {
  const card = element('button', 'card book-card');
  card.type = 'button';
  const cover = element('span', 'book-cover');
  if (book.cover) {
    const img = element('img');
    img.src = book.cover;
    img.alt = '';
    cover.append(img);
  } else {
    cover.append(icon('bookOpen'));
  }
  const info = element('div', 'book-info');
  const title = element('div', 'book-title', book.title);
  title.translate = false;
  const percent = Math.round(book.progress * 100);
  const bar = element('div', 'book-progress');
  bar.style.setProperty('--done', `${percent}%`);
  info.append(title, element('div', 'book-detail', percent ? `${percent}% dibaca` : 'Baru dibuka'), bar);
  card.append(cover, info);
  card.addEventListener('click', () => app?.openBook(book.id));
  return card;
}

function nothingCard() {
  const card = element('div', 'card nothing');
  const buttons = element('div');
  for (const [iconName, label, tab] of [['film', 'Pilih video', 'watch'], ['bookOpen', 'Pilih buku', 'read']]) {
    const button = element('button', 'open');
    button.type = 'button';
    button.append(icon(iconName), label);
    button.addEventListener('click', () => app?.openTab(tab));
    buttons.append(button);
  }
  card.append(element('p', '', 'Video dan buku yang sudah dibuka muncul di sini.'), buttons);
  return card;
}

function drawContinue() {
  if (!facts.books) return;
  const video = videoToContinue();
  const book = facts.books.book;
  const cards = [];
  if (video) cards.push([video.readAt, videoCard(video)]);
  if (book) cards.push([book.readAt, bookCard(book)]);
  cards.sort((a, b) => b[0] - a[0]);
  $('#continue-list').replaceChildren(...(cards.length ? cards.map(([, card]) => card) : [nothingCard()]));
}

// ---- 7 hari terakhir ----
function drawWeek() {
  const watched = watchedDays();
  const days = lastDays(7).map((date) => {
    const key = dayKey(date);
    const read = facts.books?.days[key] || { characters: 0, seconds: 0 };
    const watchedMinutes = Math.round((watched[key] || 0) / 60);
    return {
      key,
      date,
      watchedMinutes,
      minutes: watchedMinutes + Math.round(read.seconds / 60),
      characters: read.characters,
      cards: facts.anki?.made?.[key] || 0,
    };
  });
  const today = days[6];
  if (!days.some((day) => day.key === chosenDay)) chosenDay = today.key;
  const chosen = days.find((day) => day.key === chosenDay);
  const number = new Intl.NumberFormat(locale());
  const longDay = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  $('#date').textContent = longDay.format(today.date);
  $('#day-name').textContent = chosen === today ? 'Hari ini' : chosen === days[5] ? 'Kemarin' : longDay.format(chosen.date);
  $('#day-watched').textContent = number.format(chosen.watchedMinutes);
  $('#day-read').textContent = number.format(chosen.characters);
  $('#day-cards').textContent = number.format(chosen.cards);

  const most = Math.max(15, ...days.map((day) => day.minutes)); // a quiet week stays low
  const shortDay = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
  const bars = $('#bars');
  if (!bars.children.length) {
    bars.append(
      ...days.map(() => {
        const bar = element('button', 'bar');
        bar.type = 'button';
        bar.translate = false;
        const space = element('span', 'bar-space');
        space.append(element('span', 'bar-fill'));
        bar.append(space, element('span', 'bar-day'));
        bar.addEventListener('click', () => {
          chosenDay = bar.dataset.day;
          drawWeek();
        });
        return bar;
      }),
    );
  }
  days.forEach((day, i) => {
    const bar = bars.children[i];
    bar.dataset.day = day.key;
    bar.classList.toggle('none', day.minutes === 0);
    bar.style.setProperty('--height', `${(day.minutes / most) * 100}%`);
    bar.setAttribute('aria-pressed', String(day.key === chosenDay));
    bar.setAttribute('aria-label', `${longDay.format(day.date)}: ${day.minutes}`);
    bar.lastChild.textContent = shortDay.format(day.date);
  });
  $('#statistics-off').hidden = !facts.books || facts.books.statistics || facts.books.count === 0;
}

// ---- Kartu Anki ----
let ankiRequest = 0;
const ankiWaiting = new Map();
function anki(action) {
  const channel = window.AnimeAppAnki;
  if (!channel) return Promise.resolve(null);
  if (!ankiRequest) {
    channel.addEventListener('message', (event) => {
      const { id, response } = JSON.parse(event.data);
      ankiWaiting.get(id)?.(JSON.parse(response));
      ankiWaiting.delete(id);
    });
  }
  const id = ++ankiRequest;
  return new Promise((resolve) => {
    ankiWaiting.set(id, resolve);
    channel.postMessage(JSON.stringify({ id, body: JSON.stringify({ action, params: {}, version: 2 }) }));
  });
}

function drawAnki() {
  const { ready, review = 0, fresh = 0 } = facts.anki || {};
  $('#anki').hidden = !ready;
  $('#anki-review').textContent = review ? `${review} kartu perlu diulang` : 'Tidak ada kartu yang perlu diulang';
  $('#anki-fresh').textContent = `${fresh} kartu baru`;
  $('#anki-fresh').hidden = !fresh;
}
$('#anki-open').addEventListener('click', () => void anki('guiBrowse'));

// ---- Keeping up to date ----

/** Draws a section again only when its facts changed, so the page stays still while it slides in. */
const drawn = new Map();
function draw(name, key, action) {
  const now = JSON.stringify(key);
  if (drawn.get(name) === now) return;
  drawn.set(name, now);
  action();
}
function drawAll() {
  const { videos, groups, books, dictionaries } = facts;
  draw('setup', [books?.count, dictionaries, facts.anki?.ready, videos.length], drawSetup);
  const shown = videos.map((e) => [e.id, e.position, e.watchedAt, e.names]);
  const looks = groups.map((g) => [g.name, Boolean(g.logo), g.parts.map((p) => [Boolean(p.logo), Boolean(p.series.banner)])]);
  draw('continue', [Boolean(books), shown, looks, books?.book], drawContinue);
  drawWeek();
  drawAnki();
}

async function readVideos() {
  facts.videos = await listHistory().catch(() => []);
  facts.groups = (await groupHistory(facts.videos).catch(() => null))?.collections || [];
  drawAll();
}

async function refresh() {
  app?.ask();
  void anki('animeappHome').then((answer) => {
    facts.anki = answer && !answer.error ? answer : { ready: false, made: {} };
    drawAll();
  });
  await readVideos();
}

window.homeAnswer = (kind, answer) => {
  facts[kind] = answer;
  drawAll();
};
window.homeRefresh = () => {
  chosenDay = dayKey();
  void refresh();
  setTimeout(() => void readVideos(), 900); // the video just left saves its place in a moment
};

// The floating button.
window.animeAppDial = {
  icon: ICONS.magnifyingGlass,
  actions: () => [
    { label: 'Statistik', icon: ICONS.chartLine, run: () => goTo('/statistics') },
    { label: 'Kamus', icon: ICONS.books, run: () => goTo('/settings?tab=Dictionary') },
    {
      label: 'Cari teks yang disalin',
      icon: ICONS.clipboard,
      run: () => {
        const text = app?.clipboard();
        if (text) app.search(text);
        else window.AnimeAppDialHost?.toast(say('Belum ada teks yang disalin'));
      },
    },
    { label: 'Cari kata', icon: ICONS.magnifyingGlass, tap: true, run: () => $('#search-input').focus() },
  ],
};
const say = (text) => window.AnimeAppI18n?.translate(text) || text;

void refresh();
// The other pages start at the same time as this one: ask again until they answer.
let asked = 0;
const asking = setInterval(() => {
  if ((facts.books && facts.dictionaries !== null) || ++asked > 20) clearInterval(asking);
  else app?.ask();
}, 700);
