// Minutes watched per day, for the Home tab. Kept for two weeks in localStorage: { '2026-12-14': seconds }.
const KEY = 'animeapp.watched.days';
const KEPT_DAYS = 14;

/** "2026-12-14" in the phone's own time zone, as ttsu writes its days too. */
export function dayKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/** The last `count` days, oldest first. */
export function lastDays(count) {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (count - 1 - i));
    return date;
  });
}

export function watchedDays() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch (_) {
    return {};
  }
}

let unsaved = 0;
export function addWatched(seconds) {
  unsaved += seconds;
  if (unsaved < 5) return;
  const days = watchedDays();
  const today = dayKey();
  days[today] = Math.round((days[today] || 0) + unsaved);
  unsaved = 0;
  const oldest = dayKey(lastDays(KEPT_DAYS)[0]);
  for (const day of Object.keys(days)) if (day < oldest) delete days[day];
  localStorage.setItem(KEY, JSON.stringify(days));
}
