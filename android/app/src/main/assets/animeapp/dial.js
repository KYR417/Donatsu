// The floating button's link to the page (native side: FloatingDial.kt). The app injects this
// into every page of ours. A page with actions of its own sets
//   window.animeAppDial = { actions: () => [{label, icon: [w, h, svgPath], run, tap?}],
//                           icon?: [w, h, svgPath], idle?: () => boolean, hidden?: () => boolean,
//                           lift?: () => number (px higher than usual),
//                           watching?: () => boolean (a video is open),
//                           small?: () => boolean (a smaller button, closer to the corner),
//                           nav?: () => boolean | undefined (whether the bottom bar shows; undefined: by scrolling) }
// (tap: the action needs a real tap, e.g. to open the file picker). Pages in the User tab
// that don't, get the shortcuts below.
(function () {
  const host = window.AnimeAppDialHost;
  if (!host || window.top !== window || window.animeAppDialMenu) return;

  const TTSU = 'https://appassets.androidplatform.net';
  const PLAYER = 'https://player.appassets.androidplatform.net';
  const SETTINGS_ICON = [256, 256, 'M128,76a52,52,0,1,0,52,52A52.06,52.06,0,0,0,128,76Zm0,80a28,28,0,1,1,28-28A28,28,0,0,1,128,156Zm113.86-49.57A12,12,0,0,0,236,98.34L208.21,82.49l-.11-31.31a12,12,0,0,0-4.25-9.12,116,116,0,0,0-38-21.41,12,12,0,0,0-9.68.89L128,37.27,99.83,21.53a12,12,0,0,0-9.7-.9,116.06,116.06,0,0,0-38,21.47,12,12,0,0,0-4.24,9.1l-.14,31.34L20,98.35a12,12,0,0,0-5.85,8.11,110.7,110.7,0,0,0,0,43.11A12,12,0,0,0,20,157.66l27.82,15.85.11,31.31a12,12,0,0,0,4.25,9.12,116,116,0,0,0,38,21.41,12,12,0,0,0,9.68-.89L128,218.73l28.14,15.74a12,12,0,0,0,9.7.9,116.06,116.06,0,0,0,38-21.47,12,12,0,0,0,4.24-9.1l.14-31.34,27.81-15.81a12,12,0,0,0,5.85-8.11A110.7,110.7,0,0,0,241.86,106.43Zm-22.63,33.18-26.88,15.28a11.94,11.94,0,0,0-4.55,4.59c-.54,1-1.11,1.93-1.7,2.88a12,12,0,0,0-1.83,6.31L184.13,199a91.83,91.83,0,0,1-21.07,11.87l-27.15-15.19a12,12,0,0,0-5.86-1.53h-.29c-1.14,0-2.3,0-3.44,0a12.08,12.08,0,0,0-6.14,1.51L93,210.82A92.27,92.27,0,0,1,71.88,199l-.11-30.24a12,12,0,0,0-1.83-6.32c-.58-.94-1.16-1.91-1.7-2.88A11.92,11.92,0,0,0,63.7,155L36.8,139.63a86.53,86.53,0,0,1,0-23.24l26.88-15.28a12,12,0,0,0,4.55-4.58c.54-1,1.11-1.94,1.7-2.89a12,12,0,0,0,1.83-6.31L71.87,57A91.83,91.83,0,0,1,92.94,45.17l27.15,15.19a11.92,11.92,0,0,0,6.15,1.52c1.14,0,2.3,0,3.44,0a12.08,12.08,0,0,0,6.14-1.51L163,45.18A92.27,92.27,0,0,1,184.12,57l.11,30.24a12,12,0,0,0,1.83,6.32c.58.94,1.16,1.91,1.7,2.88A11.92,11.92,0,0,0,192.3,101l26.9,15.33A86.53,86.53,0,0,1,219.23,139.61Z'];
  const isBook = () => location.origin === TTSU && location.pathname.replace(/\/$/, '') === '/b';
  const isShelf = () => location.origin === TTSU && /^\/(manage\/?)?$/.test(location.pathname);
  const isPlayer = () => location.origin === PLAYER && /^\/(index\.html)?$/.test(location.pathname);
  const isUserList = () => location.origin === PLAYER && location.pathname === '/user.html';

  /** In the app's language (Japanese: from i18n.js). */
  const word = (id, en) => {
    let language = 'id';
    try {
      language = window.AnimeAppLanguage.get();
    } catch (e) {
      /* keep Indonesian */
    }
    if (language === 'en') return en;
    return (language === 'ja' && window.AnimeAppI18n?.translate(id)) || id;
  };
  const go = (url) => () => {
    location.href = url;
  };
  const shortcuts = () =>
    [
      !isUserList() && ['Semua setelan', 'All settings', 'M76,64A12,12,0,0,1,88,52H216a12,12,0,0,1,0,24H88A12,12,0,0,1,76,64Zm140,52H88a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24Zm0,64H88a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24ZM44,112a16,16,0,1,0,16,16A16,16,0,0,0,44,112Zm0-64A16,16,0,1,0,60,64,16,16,0,0,0,44,48Zm0,128a16,16,0,1,0,16,16A16,16,0,0,0,44,176Z', go(PLAYER + '/user.html')],
      ['Statistik', 'Statistics', 'M236,208a12,12,0,0,1-12,12H32a12,12,0,0,1-12-12V48a12,12,0,0,1,24,0v99l43.51-43.52a12,12,0,0,1,17,0L128,127l43-43H160a12,12,0,0,1,0-24h40a12,12,0,0,1,12,12v40a12,12,0,0,1-24,0V101l-51.51,51.52a12,12,0,0,1-17,0L96,129,44,181v15H224A12,12,0,0,1,236,208Z', go(TTSU + '/statistics')],
      ['Kartu Anki', 'Anki cards', 'M180,72H36A20,20,0,0,0,16,92V204a20,20,0,0,0,20,20H180a20,20,0,0,0,20-20V92A20,20,0,0,0,180,72Zm-4,128H40V96H176ZM240,52V176a12,12,0,0,1-24,0V56H64a12,12,0,0,1,0-24H220A20,20,0,0,1,240,52Z', go(TTSU + '/settings?tab=Dictionary&section=anki')],
      ['Kamus', 'Dictionary', 'M235.57,193.73,202.38,35.93a20,20,0,0,0-23.76-15.48L131.81,30.51a19.82,19.82,0,0,0-11,6.65A20,20,0,0,0,104,28H56A20,20,0,0,0,36,48V208a20,20,0,0,0,20,20h48a20,20,0,0,0,20-20V90.25l25.62,121.82A20,20,0,0,0,169.15,228a20.27,20.27,0,0,0,4.23-.45l46.81-10.06A20.1,20.1,0,0,0,235.57,193.73ZM148.19,88.65l39-8.38,2.53,12-39,8.38Zm7.46,35.5,39-8.38,9.16,43.58-39,8.38Zm24.06-79.39,2.53,12-39,8.38-2.53-12ZM60,88h40v80H60Zm40-36V64H60V52ZM60,204V192h40v12Zm112.29-.76-2.53-12,39-8.38,2.53,12Z', go(TTSU + '/settings?tab=Dictionary')],
      ['Tampilan baca', 'Reading view', 'M90.86,50.89a12,12,0,0,0-21.72,0l-64,136a12,12,0,0,0,21.71,10.22L42.44,164h75.12l15.58,33.11a12,12,0,0,0,21.72-10.22ZM53.74,140,80,84.18,106.27,140ZM200,84c-13.85,0-24.77,3.86-32.45,11.48a12,12,0,1,0,16.9,17c3-3,8.26-4.52,15.55-4.52,11,0,20,7.18,20,16v4.39A47.28,47.28,0,0,0,200,124c-24.26,0-44,17.94-44,40s19.74,40,44,40a47.18,47.18,0,0,0,22-5.38A12,12,0,0,0,244,192V124C244,101.94,224.26,84,200,84Zm0,96c-11,0-20-7.18-20-16s9-16,20-16,20,7.18,20,16S211,180,200,180Z', go(TTSU + '/settings?tab=Reader')],
    ]
      .filter(Boolean)
      .map(([id, en, path, run]) => ({ label: word(id, en), icon: [256, 256, path], run }));

  const ownPage = () => isBook() || isShelf() || isPlayer();
  const dial = () => window.animeAppDial || (ownPage() ? null : { icon: SETTINGS_ICON, actions: shortcuts });

  // ---- Which Anki deck new cards go to: offered while reading or watching ----
  const CARDS = [256, 256, 'M180,72H36A20,20,0,0,0,16,92V204a20,20,0,0,0,20,20H180a20,20,0,0,0,20-20V92A20,20,0,0,0,180,72Zm-4,128H40V96H176ZM240,52V176a12,12,0,0,1-24,0V56H64a12,12,0,0,1,0-24H220A20,20,0,0,1,240,52Z'];
  const CHECK = [256, 256, 'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z'];
  const say = (id, en) => host.toast(word(id, en));

  async function anki(action, params = {}) {
    const answer = JSON.parse(await window.animeappAnkiInvoke(JSON.stringify({ action, params, version: 2 })));
    if (answer && answer.error) throw new Error(answer.error);
    return answer;
  }
  async function decks() {
    const names = await anki('deckNames'); // asks for permission the first time
    const { deck: chosen } = await anki('animeappStatus');
    return names.sort((a, b) => a.localeCompare(b)).map((name) => ({
      label: name,
      icon: name === chosen ? CHECK : CARDS,
      raw: true,
      run: async () => {
        await anki('animeappSetDeck', { deck: name });
        say('Kartu baru masuk ke dek ' + name, 'New cards go to deck ' + name);
      },
    }));
  }
  const deckAction = () => ({ label: word('Ganti dek', 'Change deck'), icon: CARDS, raw: true, menu: decks });

  async function attempt(work) {
    try {
      return await work();
    } catch (error) {
      const message = String(error?.message);
      if (/not installed/.test(message)) say('AnkiDroid belum terpasang', 'AnkiDroid is not installed');
      else if (/not allowed/.test(message)) say('Donatsu belum diizinkan memakai AnkiDroid', 'Donatsu is not allowed to use AnkiDroid');
      else say('AnkiDroid tidak bisa dihubungi', 'Could not reach AnkiDroid');
    }
  }

  const shownItems = () => {
    const translate = window.AnimeAppI18n?.translate || ((text) => text);
    return listed.map(({ label, icon, raw }) => ({ label: raw ? label : translate(label), icon }));
  };

  let listed = [];
  window.animeAppDialMenu = {
    list() {
      listed = dial()?.actions() || [];
      if (listed.length && (isBook() || dial()?.watching?.())) listed = [deckAction(), ...listed];
      return shownItems();
    },
    /** Returns "tap" when the app must tap the page for the action to be allowed. */
    run(index) {
      const action = listed[index];
      if (!action) return '';
      if (action.menu) {
        void attempt(async () => {
          listed = await action.menu();
          host.menu(JSON.stringify(shownItems()));
        });
        return '';
      }
      if (!action.tap) {
        void attempt(() => action.run());
        return '';
      }
      const shield = document.createElement('div');
      shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;opacity:0';
      const remove = () => shield.remove();
      shield.addEventListener('click', (event) => {
        event.stopPropagation();
        remove();
        action.run();
      });
      document.body.append(shield);
      setTimeout(remove, 800);
      return 'tap';
    },
  };

  const lift = () => Number(dial()?.lift?.()) || 0;

  // ---- The bottom bar: scrolling down hides it, scrolling up brings it back ----
  // Only scrolling by finger counts: the subtitle list also scrolls by itself.
  const NAV_HEIGHT = 74;
  let nav = true;
  let navPage = location.pathname;
  let wasWatching = false;
  let touchedAt = 0;
  let touchX = 0;
  let touchY = 0;
  const scrolledTo = new WeakMap();

  function setNav(visible) {
    nav = visible;
    report();
  }
  window.animeAppNav = {
    show() {
      last = ''; // the app has just shown the bar by itself: tell it again
      setNav(true);
    },
  };

  const passive = { capture: true, passive: true };
  addEventListener('touchstart', (event) => {
    touchedAt = Date.now();
    ({ clientX: touchX, clientY: touchY } = event.touches[0]);
  }, passive);
  addEventListener('touchmove', (event) => {
    touchedAt = Date.now();
    const { clientX, clientY } = event.touches[0];
    // Pulling down also works where nothing scrolls (a list already at its top, the video).
    if (clientY - touchY > 48 && clientY - touchY > 2 * Math.abs(clientX - touchX)) setNav(true);
  }, passive);
  addEventListener('scroll', (event) => {
    const area = event.target === document ? document.scrollingElement : event.target;
    if (!area) return;
    const before = scrolledTo.get(area) ?? { top: area.scrollTop, height: area.scrollHeight };
    const now = { top: area.scrollTop, height: area.scrollHeight };
    const moved = now.top - before.top;
    if (Date.now() - touchedAt > 1500) {
      scrolledTo.set(area, now);
    } else if (now.top <= 8) {
      scrolledTo.set(area, now);
      if (moved < 0) setNav(true);
    } else if (Math.abs(moved) > 12) { // less: a trembling finger
      scrolledTo.set(area, now);
      setNav(moved < 0);
    } else if (!scrolledTo.has(area)) {
      scrolledTo.set(area, now);
    }
  }, passive);
  addEventListener('play', (event) => {
    if (event.target.tagName === 'VIDEO' && dial()?.watching?.()) setNav(false);
  }, true);

  function navVisible(hidden) {
    if (navPage !== location.pathname) {
      navPage = location.pathname;
      nav = true;
    }
    const watching = Boolean(dial()?.watching?.());
    if (watching !== wasWatching) {
      wasWatching = watching;
      nav = !watching;
    }
    return !hidden && !isBook() && (dial()?.nav?.() ?? nav);
  }

  /** Is something (a dialog, a side panel, the dictionary popup) there, [up] px above the bottom? */
  function covered(up) {
    if (!document.body) return false;
    const edges = window.animeAppBars || { left: 0, top: 0 }; // a book lies under the bars too
    const x = isBook() ? edges.left + 36 : innerWidth - 50;
    const y = isBook() ? edges.top + 36 : innerHeight - up;
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit.closest('.toast')) return false;
    // The popup hides in a shadow root: what is hit is a host that lies elsewhere.
    const box = hit.getBoundingClientRect();
    if (hit !== document.body && hit !== document.documentElement) {
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) {
        if (hit.parentElement === document.body || hit.parentElement === document.documentElement) return true;
      }
    }
    for (let element = hit; element && element !== document.body; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.position === 'fixed' && Number(style.zIndex) >= 50) return true;
    }
    return false;
  }

  let last = '';
  function report() {
    if (!document.documentElement) return;
    const own = dial();
    const away = Boolean(own?.hidden?.());
    const bar = navVisible(away || covered(NAV_HEIGHT / 2));
    document.documentElement.toggleAttribute('data-animeapp-nav', bar);
    const hidden = away || covered(50 + lift() + (bar ? NAV_HEIGHT : 0));
    const idle = Boolean(own?.idle?.());
    const icon = own?.icon ? own.icon.join(',') : null;
    const small = Boolean(own?.small?.());
    const now = JSON.stringify([hidden, idle, icon, lift(), bar, small]);
    if (now === last) return;
    last = now;
    host.update(hidden, idle, icon, lift(), bar, small);
  }
  report();
  setInterval(report, 200);
})();
