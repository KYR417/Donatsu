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
  if (version) el.textContent = `AnimeApp ${version}`;
}
const about = document.getElementById('about-link');
if (about && version) about.href = `about.html?v=${encodeURIComponent(version)}`;
