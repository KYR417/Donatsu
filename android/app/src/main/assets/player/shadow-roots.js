// Keeps a reference to every shadow root made on this page, also "closed" ones. Yomitan puts
// its dictionary popup inside a closed shadow root; with this, player.js can still tell whether
// the popup is open (to keep the video paused while you read it).
(() => {
  const roots = (window.__animeAppShadowRoots = []);
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.push(root);
    return root;
  };
})();
