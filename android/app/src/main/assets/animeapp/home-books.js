// Run in the Reader's page for the Home tab: the book read last, and the last 7 days of ttsu's
// reading statistics. Only reads ttsu's database, and leaves it alone until ttsu has made it.
(async () => {
  const give = (facts) => window.AnimeAppHomeAnswers.give('books', JSON.stringify(facts));
  const statistics = localStorage.getItem('statisticsEnabled') === '1';
  const known = await indexedDB.databases();
  if (!known.some((database) => database.name === 'books')) return give({ count: 0, book: null, days: {}, statistics });

  const result = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await result(indexedDB.open('books'));
  try {
    const store = (name) => db.transaction(name).objectStore(name);
    const count = await result(store('data').count());
    // The newest bookmark: ttsu forgets its own "last book" when the book is closed.
    const marks = await result(store('bookmark').getAll());
    const mark = marks.sort((a, b) => (b.lastBookmarkModified || 0) - (a.lastBookmarkModified || 0))[0];
    const id = mark?.dataId;
    const data = mark ? await result(store('data').get(id)) : null;
    let book = null;
    if (data) {
      const progress = typeof mark.progress === 'string' ? parseFloat(mark.progress) / 100 : mark.progress || 0;
      book = {
        id,
        title: data.title,
        progress: Math.min(1, Math.max(0, progress)),
        readAt: Math.max(data.lastBookOpen || 0, mark.lastBookmarkModified || 0),
        cover: await smallCover(id, data.coverImage),
      };
    }
    const from = new Date();
    from.setDate(from.getDate() - 7);
    const key = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
    const days = {};
    for (const row of await result(store('statistic').index('dateKey').getAll(IDBKeyRange.lowerBound(key)))) {
      const day = (days[row.dateKey] ??= { characters: 0, seconds: 0 });
      day.characters += row.charactersRead || 0;
      day.seconds += row.readingTime || 0;
    }
    give({ count, book, days, statistics });
  } finally {
    db.close();
  }

  /** The cover as a small picture the Home tab can show (it can't read this page's files). */
  async function smallCover(bookId, image) {
    if (!image) return '';
    const kept = window.animeAppHomeCover;
    if (kept?.id === bookId) return kept.url;
    try {
      const picture = await createImageBitmap(typeof image === 'string' ? await (await fetch(image)).blob() : image);
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = Math.round((picture.height / picture.width) * 240);
      canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.82);
      window.animeAppHomeCover = { id: bookId, url };
      return url;
    } catch (_) {
      return '';
    }
  }
})().catch((error) => console.warn('home-books', error));
