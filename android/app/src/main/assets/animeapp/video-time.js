// AnimeApp: runs in every frame of the Anime browser. Tells the app where the video is
// (its time), so the app can show the right subtitle line on top.
(() => {
  if (window.__animeappVideoTime) return;
  window.__animeappVideoTime = true;
  const channel = window.AnimeAppVideo;
  if (!channel) return;

  /**
   * Videos in this frame, plus those in child frames we can reach (frames without their own
   * address, e.g. about:blank or srcdoc, don't get this script, so look into them from here).
   */
  function allVideos(doc, depth = 0) {
    const videos = [...doc.querySelectorAll('video')];
    if (depth < 3) {
      for (const frame of doc.querySelectorAll('iframe, frame')) {
        let inner = null;
        try {
          inner = frame.contentDocument;
        } catch (e) {
          inner = null;
        }
        if (inner && !(frame.contentWindow && frame.contentWindow.__animeappVideoTime)) {
          videos.push(...allVideos(inner, depth + 1));
        }
      }
    }
    return videos;
  }

  /** The biggest loaded video (a playing one wins). */
  function mainVideo() {
    let best = null;
    let bestScore = 0;
    for (const video of allVideos(document)) {
      if (!video.readyState) continue;
      const rect = video.getBoundingClientRect();
      const score = rect.width * rect.height + (video.paused ? 0 : 1e9);
      if (score > bestScore) {
        best = video;
        bestScore = score;
      }
    }
    return best;
  }

  let lastMessage = '';
  function report() {
    const video = mainVideo();
    if (!video) return;
    const message = JSON.stringify({
      t: video.currentTime,
      p: video.paused || video.ended,
      r: video.playbackRate || 1
    });
    // While paused nothing changes, so don't repeat ourselves.
    if (message === lastMessage && video.paused) return;
    lastMessage = message;
    channel.postMessage(message);
  }

  setInterval(report, 250);
  for (const type of ['play', 'pause', 'seeked', 'ratechange', 'ended']) {
    document.addEventListener(type, () => setTimeout(report, 0), true);
  }

  channel.onmessage = (event) => {
    if (event.data === 'pause') {
      allVideos(document).forEach((video) => video.pause());
    }
  };
})();
