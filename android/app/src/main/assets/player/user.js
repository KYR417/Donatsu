// The User tab (user.html) and the About page (about.html).
import { USER_ICONS } from './user-icons.js';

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

for (const link of document.querySelectorAll('.menu a')) {
  if (link.dataset.ttsu) link.href = TTSU_ORIGIN + link.dataset.ttsu;
  if (link.dataset.icon) link.prepend(svg(USER_ICONS[link.dataset.icon], 'icon'));
  link.append(svg(USER_ICONS.caret, 'caret'));
}

// Version: the app passes it in the address (user.html?v=1.0).
const version = new URLSearchParams(location.search).get('v') || '';
for (const el of document.querySelectorAll('#version-line, .version')) {
  if (version) el.textContent = `Donatsu ${version}`;
}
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

// App language (User tab): Indonesian or English. Saved by the app (AppLanguage.kt), which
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
