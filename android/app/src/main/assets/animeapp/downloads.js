// Lets ttsu's "Export" / backup buttons save files on Android.
//
// ttsu creates a temporary blob: link and clicks it. A WebView cannot download
// blob: links by itself, so we catch the click, read the file here, and hand it
// to Android (AnimeAppBridge) in small base64 pieces. Android saves it to
// Download/AnimeApp.
(() => {
  if (window.__animeappDownloads || !window.AnimeAppBridge) return;
  window.__animeappDownloads = true;

  const bridge = window.AnimeAppBridge;
  const CHUNK_SIZE = 768 * 1024; // multiple of 3, so base64 pieces join cleanly

  function isBlobLink(anchor) {
    return anchor.hasAttribute('download') && /^(blob|data):/.test(anchor.href);
  }

  function toBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function save(href, name) {
    const blob = await (await fetch(href)).blob();
    const id = bridge.beginDownload(name || 'download', blob.type || 'application/octet-stream');
    if (id < 0) return;
    try {
      for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
        const piece = new Uint8Array(await blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer());
        if (!bridge.appendChunk(id, toBase64(piece))) return;
      }
      bridge.finishDownload(id);
    } catch (error) {
      bridge.cancelDownload(id, String(error));
    }
  }

  function handle(anchor) {
    save(anchor.href, anchor.getAttribute('download')).catch((error) =>
      bridge.reportError(String(error))
    );
  }

  // ttsu calls a.click() on a link that is not on the page.
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (isBlobLink(this)) {
      handle(this);
      return;
    }
    return originalClick.call(this);
  };

  // Links the user taps directly.
  document.addEventListener(
    'click',
    (event) => {
      const anchor = event.target instanceof Element ? event.target.closest('a[download]') : null;
      if (anchor && isBlobLink(anchor)) {
        event.preventDefault();
        handle(anchor);
      }
    },
    true
  );
})();
