// AnimeApp: runs Yomitan (a browser extension) inside a normal Android WebView.
//
// A WebView has no extension system, so this file provides a small stand-in for
// the parts of the `chrome.*` extension API that Yomitan needs:
//   - runtime / tabs messaging (sendMessage, onMessage, connect, ports)
//   - storage.local / storage.session
//   - getURL / getManifest, and harmless stubs for desktop-only features.
//
// Layout (all inside one WebView):
//   ttsu page  (https://appassets.androidplatform.net)          "content" context
//     ├─ hidden iframe  yomitan/background.html                 "background" + HUB
//     └─ popup iframe   yomitan/popup.html                      "extension page"
//   Yomitan settings page (yomitan origin) as top page         "extension page"
//     └─ hidden iframe  yomitan/background.html                 "background" + HUB
//
// The HUB lives in the background frame and routes every message, like the
// browser does for a real extension. Frames on the Yomitan origin talk to the
// hub directly; the ttsu page (other origin) talks to it over a MessagePort.
//
// This script is injected at document start into every frame of both origins.
(() => {
  'use strict';
  if (window.__animeappYomitanShim) return;
  window.__animeappYomitanShim = true;

  const YOMITAN_ORIGIN = '__ANIMEAPP_YOMITAN_ORIGIN__';
  const TTSU_ORIGIN = '__ANIMEAPP_TTSU_ORIGIN__';
  // Yomitan's "Settings" buttons open ttsu's Dictionary tab (it links on to the full Yomitan settings).
  const SETTINGS_URL = `${TTSU_ORIGIN}/settings?tab=Dictionary`;
  const MANIFEST = __ANIMEAPP_YOMITAN_MANIFEST__;
  const EXTENSION_ID = 'animeapp-yomitan';
  const TAB_ID = 1;
  const HUB_MSG = '__animeappYomitanHub';

  const isYomitanOrigin = location.origin === YOMITAN_ORIGIN;
  const isTop = window === window.top;
  const isBackground = isYomitanOrigin && location.pathname === '/background.html';

  // ---------------------------------------------------------------------------
  // AnkiDroid: Yomitan's AnkiConnect client calls this instead of the
  // AnkiConnect server (patches/yomitan-animeapp.patch). The Android app
  // injects `AnimeAppAnki` (a WebMessageListener) into our own pages only.
  // ---------------------------------------------------------------------------
  const ankiRequests = new Map();
  let nextAnkiRequestId = 1;
  let ankiChannel = null;
  /** @param {string} bodyJson AnkiConnect request body. @returns {Promise<string>} response JSON */
  function animeappAnkiInvoke(bodyJson) {
    return new Promise((resolve, reject) => {
      const channel = window.AnimeAppAnki;
      if (!channel) { reject(new Error('AnkiDroid connection is not available')); return; }
      if (ankiChannel !== channel) {
        ankiChannel = channel;
        channel.addEventListener('message', (event) => {
          const { id, response } = JSON.parse(event.data);
          const done = ankiRequests.get(id);
          ankiRequests.delete(id);
          if (done) done(response);
        });
      }
      const id = nextAnkiRequestId++;
      ankiRequests.set(id, resolve);
      channel.postMessage(JSON.stringify({ id, body: bodyJson }));
    });
  }
  Object.defineProperty(window, 'animeappAnkiInvoke', { value: animeappAnkiInvoke, configurable: true });

  // ---------------------------------------------------------------------------
  // asbplayer: its Anki export talks to AnkiConnect (http://127.0.0.1:8765) with
  // fetch(). Answer those calls with AnkiDroid instead, in AnkiConnect's
  // version-6 format ({result, error}).
  // ---------------------------------------------------------------------------
  const ASBPLAYER_ORIGIN = '__ANIMEAPP_ASBPLAYER_ORIGIN__';
  const isAsbplayer = location.origin === ASBPLAYER_ORIGIN;
  if (isAsbplayer) {
    const isAnkiConnectUrl = (url) => /^https?:\/\/(127\.0\.0\.1|localhost):8765\/?$/.test(url);
    const bridge = async (action, params) => {
      const raw = JSON.parse(await animeappAnkiInvoke(JSON.stringify({ action, params: params || {}, version: 2 })));
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'error' in raw && raw.error !== null) {
        throw new Error(String(raw.error));
      }
      return raw;
    };
    // AnkiConnect lets addNote carry media ({filename, data, fields}); AnkiDroid's bridge needs
    // the files stored first, then a [sound:...] or <img> reference in the field.
    const storeInlineMedia = async (note) => {
      for (const kind of ['audio', 'video', 'picture']) {
        const items = note[kind] ? (Array.isArray(note[kind]) ? note[kind] : [note[kind]]) : [];
        delete note[kind];
        for (const item of items) {
          if (!item || !item.data || !item.filename) continue;
          const name = await bridge('storeMediaFile', { filename: item.filename, data: item.data });
          const ref = kind === 'picture' ? `<img src="${name}">` : `[sound:${name}]`;
          for (const field of item.fields || []) {
            if (!field) continue;
            const old = note.fields[field];
            note.fields[field] = old ? `${old}${ref}` : ref;
          }
        }
      }
      return note;
    };
    const runAction = async (action, params) => {
      switch (action) {
        case 'requestPermission':
          return { permission: 'granted', requireApiKey: false, version: 6 };
        case 'addNote':
        case 'guiAddCards': {
          const note = await storeInlineMedia(params.note);
          // A card made in the Player without a looked-up word becomes a sentence card:
          // the note type's first field (Word) must not be empty.
          if (note.modelName === 'AnimeApp Japanese' && !note.fields.Word && note.fields.Sentence) {
            note.fields.Word = note.fields.Sentence;
          }
          return bridge('addNote', { note });
        }
        case 'addTags':
          return null; // the bridge cannot change tags of existing notes; skip quietly
        case 'areSuspended':
          return (params.cards || []).map(() => false);
        case 'cardsModTime':
        case 'notesModTime':
          return [];
        default:
          return bridge(action, params);
      }
    };
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      if (!isAnkiConnectUrl(url)) return originalFetch(input, init);
      let reply;
      try {
        const body = JSON.parse((init && init.body) || '{}');
        reply = { result: await runAction(body.action, body.params || {}), error: null };
      } catch (error) {
        reply = { result: null, error: (error && error.message) || String(error) };
      }
      return new Response(JSON.stringify(reply), { headers: { 'Content-Type': 'application/json' } });
    };
  }

  // asbplayer shows the video and its subtitles in an inner frame (/?video=...): Yomitan runs
  // there (not on asbplayer's outer page). On other pages only the top frame gets Yomitan.
  const isAsbplayerVideo = isAsbplayer && new URLSearchParams(location.search).has('video');
  if (!isYomitanOrigin && (isAsbplayer ? !isAsbplayerVideo : !isTop)) return;
  // The frame where Yomitan works counts as the tab's main frame (frameId 0).
  const isMainFrame = isTop || isAsbplayerVideo;

  const log = (...args) => console.log('[yomitan-shim]', ...args);
  const asyncCall = (fn) => setTimeout(fn, 0);

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  /** Simple chrome.events.Event stand-in. */
  function makeEvent(onFirstListener) {
    const listeners = new Set();
    return {
      _listeners: listeners,
      addListener(fn) {
        const wasEmpty = listeners.size === 0;
        listeners.add(fn);
        if (wasEmpty && onFirstListener) onFirstListener();
      },
      removeListener(fn) { listeners.delete(fn); },
      hasListener(fn) { return listeners.has(fn); },
      hasListeners() { return listeners.size > 0; },
    };
  }

  const runtimeState = { lastError: undefined };

  /** Calls `callback` with chrome.runtime.lastError set, like the browser does. */
  function callWithLastError(callback, errorMessage, ...args) {
    if (typeof callback !== 'function') return;
    runtimeState.lastError = errorMessage ? { message: errorMessage } : undefined;
    try {
      callback(...args);
    } finally {
      runtimeState.lastError = undefined;
    }
  }

  /** Supports both callback style and promise style (MV3) API calls. */
  function callbackOrPromise(callback, run) {
    if (typeof callback === 'function') {
      run((value) => callWithLastError(callback, null, value), (msg) => callWithLastError(callback, msg));
      return undefined;
    }
    return new Promise((resolve, reject) => run(resolve, (msg) => reject(new Error(msg))));
  }

  function extensionUrl(path) {
    return `${YOMITAN_ORIGIN}/${String(path).replace(/^\/+/, '')}`;
  }

  // ---------------------------------------------------------------------------
  // HUB (only in the background frame)
  // ---------------------------------------------------------------------------

  function createHub() {
    /** @type {Map<number, {uid:number, tabId:?number, frameId:number, url:string, isExtensionPage:boolean, isBackground:boolean, deliver:(obj:any)=>void, listening:boolean}>} */
    const endpoints = new Map();
    let nextUid = 1;
    let nextChildFrameId = 1;
    const pendingRequests = new Map(); // requestKey -> {from, waiting, done}
    const ports = new Map(); // portId -> {a: uid, b: uid}
    const queuedForBackground = [];
    const sessionStorage = new Map();
    const LOCAL_PREFIX = 'animeapp.chrome.storage.local:';

    function register(info, deliver) {
      const uid = nextUid++;
      let frameId = 0;
      let tabId = TAB_ID;
      if (info.isBackground) {
        tabId = null;
      } else if (!info.isTop) {
        frameId = nextChildFrameId++;
      }
      const endpoint = {
        uid, tabId, frameId, url: info.url,
        isExtensionPage: info.isExtensionPage, isBackground: info.isBackground,
        deliver, listening: false,
      };
      endpoints.set(uid, endpoint);
      return { uid, tabId, frameId };
    }

    function unregister(uid) {
      endpoints.delete(uid);
      for (const [portId, pair] of ports) {
        if (pair.a === uid || pair.b === uid) {
          const other = pair.a === uid ? pair.b : pair.a;
          ports.delete(portId);
          const target = endpoints.get(other);
          if (target) target.deliver({ t: 'portDisconnect', portId });
        }
      }
    }

    function topTab() {
      let url = '';
      for (const e of endpoints.values()) {
        if (e.tabId === TAB_ID && e.frameId === 0) { url = e.url; break; }
      }
      return { id: TAB_ID, windowId: 1, index: 0, active: true, url, title: '' };
    }

    function senderOf(endpoint) {
      const sender = { id: EXTENSION_ID, frameId: endpoint.frameId, url: endpoint.url, origin: new URL(endpoint.url).origin };
      if (endpoint.tabId !== null) sender.tab = topTab();
      return sender;
    }

    function backendEndpoint() {
      for (const e of endpoints.values()) { if (e.isBackground) return e; }
      return null;
    }

    function deliverMessage(fromUid, requestId, targets, msg) {
      const from = endpoints.get(fromUid);
      if (!from) return;
      const key = `${fromUid}:${requestId}`;
      if (targets.length === 0) {
        from.deliver({ t: 'resp', requestId, noReceiver: true });
        return;
      }
      pendingRequests.set(key, { from: fromUid, waiting: targets.length, done: false });
      const sender = senderOf(from);
      for (const target of targets) {
        target.deliver({ t: 'msg', requestId, from: fromUid, msg, sender });
      }
    }

    function handle(fromUid, obj) {
      const from = endpoints.get(fromUid);
      if (!from) return;
      switch (obj.t) {
        case 'listening': {
          from.listening = true;
          if (from.isBackground) {
            while (queuedForBackground.length > 0) {
              const [uid, o] = queuedForBackground.shift();
              handle(uid, o);
            }
          }
          break;
        }
        case 'send': {
          // runtime.sendMessage -> all extension pages except the sender.
          // tabs.sendMessage -> frames of that tab (optionally one frame).
          if (obj.tabId === undefined) {
            const backend = backendEndpoint();
            if (!from.isBackground && (backend === null || !backend.listening)) {
              queuedForBackground.push([fromUid, obj]);
              return;
            }
          }
          const targets = [];
          for (const e of endpoints.values()) {
            if (e.uid === fromUid) continue;
            if (obj.tabId === undefined) {
              if (e.isExtensionPage) targets.push(e);
            } else if (e.tabId === obj.tabId && (obj.frameId === undefined || obj.frameId === e.frameId)) {
              targets.push(e);
            }
          }
          deliverMessage(fromUid, obj.requestId, targets, obj.msg);
          break;
        }
        case 'resp': {
          const key = `${obj.to}:${obj.requestId}`;
          const pending = pendingRequests.get(key);
          if (!pending || pending.done) return;
          const requester = endpoints.get(obj.to);
          if (obj.noResponse) {
            pending.waiting--;
            if (pending.waiting <= 0) {
              pendingRequests.delete(key);
              if (requester) requester.deliver({ t: 'resp', requestId: obj.requestId, noReceiver: true });
            }
            return;
          }
          pending.done = true;
          pendingRequests.delete(key);
          if (requester) requester.deliver({ t: 'resp', requestId: obj.requestId, response: obj.response });
          break;
        }
        case 'connect': {
          // runtime.connect -> background; tabs.connect -> a frame of a tab.
          let target = null;
          for (const e of endpoints.values()) {
            if (e.uid === fromUid) continue;
            if (obj.tabId === undefined ? e.isBackground : (e.tabId === obj.tabId && e.frameId === (obj.frameId ?? 0))) {
              target = e;
              break;
            }
          }
          if (target === null) {
            from.deliver({ t: 'portDisconnect', portId: obj.portId, error: 'Could not establish connection. Receiving end does not exist.' });
            return;
          }
          ports.set(obj.portId, { a: fromUid, b: target.uid });
          target.deliver({ t: 'connect', portId: obj.portId, name: obj.name, sender: senderOf(from) });
          break;
        }
        case 'portMsg':
        case 'portDisconnect': {
          const pair = ports.get(obj.portId);
          if (!pair) return;
          const otherUid = pair.a === fromUid ? pair.b : pair.a;
          if (obj.t === 'portDisconnect') ports.delete(obj.portId);
          const other = endpoints.get(otherUid);
          if (other) other.deliver(obj);
          break;
        }
        case 'storage': {
          const result = storageOp(obj);
          from.deliver({ t: 'storageResult', requestId: obj.requestId, result });
          break;
        }
        case 'insertCSS': {
          void insertCss(fromUid, obj);
          break;
        }
        case 'tabGet': {
          from.deliver({ t: 'storageResult', requestId: obj.requestId, result: topTab() });
          break;
        }
        case 'dictTask': {
          void dictionaryTask(from, obj);
          break;
        }
        default:
          break;
      }
    }

    // --- storage -------------------------------------------------------------
    function readLocal(key) {
      const raw = localStorage.getItem(LOCAL_PREFIX + key);
      return raw === null ? undefined : JSON.parse(raw);
    }
    function allLocalKeys() {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k !== null && k.startsWith(LOCAL_PREFIX)) keys.push(k.slice(LOCAL_PREFIX.length));
      }
      return keys;
    }
    function storageOp({ area, op, arg }) {
      const isLocal = area === 'local';
      const get = (k) => (isLocal ? readLocal(k) : sessionStorage.get(k));
      const keysAll = () => (isLocal ? allLocalKeys() : [...sessionStorage.keys()]);
      const changes = {};
      if (op === 'get') {
        const out = {};
        if (arg === null || arg === undefined) {
          for (const k of keysAll()) out[k] = get(k);
        } else if (typeof arg === 'string') {
          const v = get(arg); if (v !== undefined) out[arg] = v;
        } else if (Array.isArray(arg)) {
          for (const k of arg) { const v = get(k); if (v !== undefined) out[k] = v; }
        } else {
          for (const [k, def] of Object.entries(arg)) { const v = get(k); out[k] = v !== undefined ? v : def; }
        }
        return out;
      }
      if (op === 'set') {
        for (const [k, v] of Object.entries(arg)) {
          changes[k] = { oldValue: get(k), newValue: v };
          if (isLocal) localStorage.setItem(LOCAL_PREFIX + k, JSON.stringify(v)); else sessionStorage.set(k, v);
        }
      } else if (op === 'remove') {
        for (const k of (Array.isArray(arg) ? arg : [arg])) {
          changes[k] = { oldValue: get(k) };
          if (isLocal) localStorage.removeItem(LOCAL_PREFIX + k); else sessionStorage.delete(k);
        }
      } else if (op === 'clear') {
        for (const k of keysAll()) {
          changes[k] = { oldValue: get(k) };
          if (isLocal) localStorage.removeItem(LOCAL_PREFIX + k);
        }
        if (!isLocal) sessionStorage.clear();
      }
      if (Object.keys(changes).length > 0) {
        for (const e of endpoints.values()) e.deliver({ t: 'storageChanged', area, changes });
      }
      return {};
    }

    // --- scripting.insertCSS -------------------------------------------------
    async function insertCss(fromUid, { requestId, details }) {
      const from = endpoints.get(fromUid);
      try {
        let css = details.css || '';
        if (Array.isArray(details.files)) {
          for (const file of details.files) {
            css += '\n' + await (await fetch(extensionUrl(file))).text();
          }
        }
        const target = details.target || {};
        for (const e of endpoints.values()) {
          if (e.tabId !== target.tabId) continue;
          if (Array.isArray(target.frameIds) && !target.frameIds.includes(e.frameId)) continue;
          if (!target.allFrames && !Array.isArray(target.frameIds) && e.frameId !== 0) continue;
          e.deliver({ t: 'insertCSS', css });
        }
        if (from) from.deliver({ t: 'storageResult', requestId, result: null });
      } catch (error) {
        if (from) from.deliver({ t: 'storageResult', requestId, error: String(error) });
      }
    }

    // --- dictionary import / delete (for the ttsu "Dictionary" settings tab) ---
    // The dictionary database belongs to the Yomitan origin, so the work runs
    // here (in the background frame) with Yomitan's own DictionaryWorker.
    async function dictionaryTask(from, { requestId, op, title, archive, details }) {
      const onProgress = (...args) => from.deliver({ t: 'dictProgress', requestId, args });
      try {
        const { DictionaryWorker } = await import(extensionUrl('js/dictionary/dictionary-worker.js'));
        const worker = new DictionaryWorker();
        let result;
        if (op === 'import') {
          const { result: summary, errors } = await worker.importDictionary(archive, details, onProgress);
          result = { summary, errors: errors.map((e) => String(e && e.message ? e.message : e)) };
        } else if (op === 'delete') {
          await worker.deleteDictionary(title, onProgress);
          result = {};
        } else {
          throw new Error(`Unknown dictionary task: ${op}`);
        }
        from.deliver({ t: 'storageResult', requestId, result });
      } catch (error) {
        from.deliver({ t: 'storageResult', requestId, error: String(error && error.message ? error.message : error) });
      }
    }

    return { register, unregister, handle };
  }

  // ---------------------------------------------------------------------------
  // Transport: how this frame reaches the hub.
  // ---------------------------------------------------------------------------

  const outbox = [];
  let sendToHub = (obj) => { outbox.push(obj); };
  let identity = null; // {uid, tabId, frameId}
  const identityWaiters = [];

  function onConnected(newSend, newIdentity) {
    identity = newIdentity;
    sendToHub = newSend;
    while (outbox.length > 0) newSend(outbox.shift());
    while (identityWaiters.length > 0) identityWaiters.shift()();
  }

  const frameInfo = () => ({
    url: location.href,
    isTop: isMainFrame,
    isBackground,
    isExtensionPage: isYomitanOrigin,
  });

  function connectLocally(hubWindow) {
    const hub = hubWindow.__animeappYomitanHubObject;
    const deliver = (obj) => {
      const copy = structuredClone(obj);
      asyncCall(() => receive(copy));
    };
    const id = hub.register(frameInfo(), deliver);
    window.addEventListener('pagehide', () => hub.unregister(id.uid));
    onConnected((obj) => {
      const copy = structuredClone(obj);
      asyncCall(() => hub.handle(id.uid, copy));
    }, id);
    hubWindowRef = hubWindow;
  }

  let hubWindowRef = null;

  function findHubWindow() {
    const visit = (win) => {
      try {
        if (win.__animeappYomitanHubObject) return win;
      } catch (_) { /* other origin */ }
      for (let i = 0; i < win.frames.length; i++) {
        const found = visit(win.frames[i]);
        if (found) return found;
      }
      return null;
    };
    return visit(window.top);
  }

  function createBackgroundFrame() {
    const iframe = document.createElement('iframe');
    iframe.src = extensionUrl('background.html');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText = 'display:none !important';
    (document.documentElement || document).appendChild(iframe);
    return iframe;
  }

  if (isBackground) {
    // This frame hosts the hub.
    const hub = createHub();
    window.__animeappYomitanHubObject = hub;
    connectLocally(window);
    // The ttsu page (other origin) connects with a MessagePort.
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data[HUB_MSG] !== 'connect' || event.ports.length === 0) return;
      const port = event.ports[0];
      const id = hub.register(data.info, (obj) => port.postMessage(obj));
      port.onmessage = (e) => hub.handle(id.uid, e.data);
      port.postMessage({ t: 'hello', identity: id });
      port.start();
    });
    if (window.parent !== window) {
      window.parent.postMessage({ [HUB_MSG]: 'ready' }, '*');
    }
  } else if (isYomitanOrigin) {
    // Yomitan page (popup, settings, search...). Find the hub, or create it.
    if (isTop) createBackgroundFrame();
    const tryConnect = () => {
      const hubWindow = findHubWindow();
      if (hubWindow) connectLocally(hubWindow); else setTimeout(tryConnect, 10);
    };
    tryConnect();
  } else {
    // ttsu page: create the background frame, then connect over a MessagePort.
    const iframe = createBackgroundFrame();
    window.addEventListener('message', (event) => {
      if (event.source !== iframe.contentWindow || !event.data || event.data[HUB_MSG] !== 'ready') return;
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => {
        if (e.data && e.data.t === 'hello') {
          onConnected((obj) => channel.port1.postMessage(obj), e.data.identity);
        } else {
          receive(e.data);
        }
      };
      iframe.contentWindow.postMessage({ [HUB_MSG]: 'connect', info: frameInfo() }, YOMITAN_ORIGIN, [channel.port2]);
    });
  }

  // ---------------------------------------------------------------------------
  // Receiving side: deliver hub messages to this frame's chrome.* listeners.
  // ---------------------------------------------------------------------------

  let nextRequestId = 1;
  const responseCallbacks = new Map();
  const resultCallbacks = new Map();
  const progressCallbacks = new Map();
  const openPorts = new Map();

  const onMessage = makeEvent(() => sendToHub({ t: 'listening' }));
  const onConnect = makeEvent();
  const storageOnChanged = makeEvent();

  function receive(obj) {
    switch (obj.t) {
      case 'msg': {
        let responded = false;
        let keepOpen = false;
        const sendResponse = (response) => {
          if (responded) return;
          responded = true;
          sendToHub({ t: 'resp', to: obj.from, requestId: obj.requestId, response: response === undefined ? null : response });
        };
        for (const listener of [...onMessage._listeners]) {
          try {
            if (listener(obj.msg, obj.sender, sendResponse) === true) keepOpen = true;
          } catch (error) {
            console.error(error);
          }
        }
        if (!responded && !keepOpen) {
          sendToHub({ t: 'resp', to: obj.from, requestId: obj.requestId, noResponse: true });
        }
        break;
      }
      case 'resp': {
        const callback = responseCallbacks.get(obj.requestId);
        responseCallbacks.delete(obj.requestId);
        if (obj.noReceiver) {
          callWithLastError(callback, 'Could not establish connection. Receiving end does not exist.');
        } else {
          callWithLastError(callback, null, obj.response);
        }
        break;
      }
      case 'storageResult': {
        const cb = resultCallbacks.get(obj.requestId);
        resultCallbacks.delete(obj.requestId);
        if (cb) cb(obj.error, obj.result);
        break;
      }
      case 'storageChanged': {
        for (const l of [...storageOnChanged._listeners]) {
          try { l(obj.changes, obj.area); } catch (e) { console.error(e); }
        }
        break;
      }
      case 'connect': {
        const port = makePort(obj.portId, obj.name, obj.sender);
        for (const l of [...onConnect._listeners]) {
          try { l(port); } catch (e) { console.error(e); }
        }
        break;
      }
      case 'portMsg': {
        const port = openPorts.get(obj.portId);
        if (port) for (const l of [...port.onMessage._listeners]) {
          try { l(obj.msg, port); } catch (e) { console.error(e); }
        }
        break;
      }
      case 'portDisconnect': {
        const port = openPorts.get(obj.portId);
        if (port) {
          openPorts.delete(obj.portId);
          for (const l of [...port.onDisconnect._listeners]) {
            callWithLastError(l, obj.error || null, port);
          }
        }
        break;
      }
      case 'dictProgress': {
        const cb = progressCallbacks.get(obj.requestId);
        if (cb) { try { cb(...obj.args); } catch (e) { console.error(e); } }
        break;
      }
      case 'insertCSS': {
        const style = document.createElement('style');
        style.textContent = obj.css;
        (document.head || document.documentElement).appendChild(style);
        break;
      }
      default:
        break;
    }
  }

  function makePort(portId, name, sender) {
    const port = {
      name,
      sender,
      onMessage: makeEvent(),
      onDisconnect: makeEvent(),
      postMessage(msg) {
        if (!openPorts.has(portId)) throw new Error('Attempting to use a disconnected port object');
        sendToHub({ t: 'portMsg', portId, msg });
      },
      disconnect() {
        if (!openPorts.has(portId)) return;
        openPorts.delete(portId);
        sendToHub({ t: 'portDisconnect', portId });
      },
    };
    openPorts.set(portId, port);
    return port;
  }

  let nextPortNumber = 1;
  function connect(tabId, frameId, name) {
    const portId = `${Math.random().toString(36).slice(2)}-${nextPortNumber++}`;
    const port = makePort(portId, name || '', undefined);
    sendToHub({ t: 'connect', portId, name: name || '', tabId, frameId });
    return port;
  }

  function sendMessage(tabId, frameId, msg, callback) {
    const requestId = nextRequestId++;
    if (typeof callback === 'function') {
      // receive() calls it with chrome.runtime.lastError set when nobody answered.
      responseCallbacks.set(requestId, callback);
      sendToHub({ t: 'send', requestId, msg, tabId, frameId });
      return undefined;
    }
    return new Promise((resolve, reject) => {
      responseCallbacks.set(requestId, (response) => {
        const error = runtimeState.lastError;
        if (error) reject(new Error(error.message)); else resolve(response);
      });
      sendToHub({ t: 'send', requestId, msg, tabId, frameId });
    });
  }

  function hubCall(obj, callback) {
    const requestId = nextRequestId++;
    return callbackOrPromise(callback, (resolve, reject) => {
      resultCallbacks.set(requestId, (error, result) => { if (error) reject(error); else resolve(result); });
      sendToHub({ ...obj, requestId });
    });
  }

  function storageArea(area) {
    return {
      get: (keys, cb) => hubCall({ t: 'storage', area, op: 'get', arg: typeof keys === 'function' ? null : keys }, typeof keys === 'function' ? keys : cb),
      set: (items, cb) => hubCall({ t: 'storage', area, op: 'set', arg: items }, cb),
      remove: (keys, cb) => hubCall({ t: 'storage', area, op: 'remove', arg: keys }, cb),
      clear: (cb) => hubCall({ t: 'storage', area, op: 'clear', arg: null }, cb),
      onChanged: makeEvent(),
    };
  }

  function navigateTop(url) {
    try {
      window.top.location.href = url;
    } catch (error) {
      log('navigate failed', error);
    }
  }

  const noopEvent = () => makeEvent();
  // API stub that answers `value`. The callback, if any, is the last function argument.
  const resolved = (value) => (...args) => {
    const callback = args.find((arg) => typeof arg === 'function');
    return callbackOrPromise(callback, (resolve) => resolve(value));
  };
  const lastFn = (args) => args.find((arg) => typeof arg === 'function');

  // ---------------------------------------------------------------------------
  // The fake `chrome` object
  // ---------------------------------------------------------------------------

  const chromeShim = {
    runtime: {
      id: EXTENSION_ID,
      get lastError() { return runtimeState.lastError; },
      getURL: extensionUrl,
      getManifest: () => JSON.parse(JSON.stringify(MANIFEST)),
      getPlatformInfo: resolved({ os: 'android', arch: 'arm64', nacl_arch: 'arm' }),
      getContexts: resolved([]),
      sendMessage: (msg, cb) => sendMessage(undefined, undefined, msg, cb),
      connect: (info) => connect(undefined, undefined, info && info.name),
      connectNative: () => { throw new Error('Native messaging is not available in AnimeApp'); },
      openOptionsPage: (cb) => { navigateTop(SETTINGS_URL); if (cb) asyncCall(cb); },
      onMessage,
      onConnect,
      onInstalled: noopEvent(),
      onStartup: noopEvent(),
    },
    tabs: {
      sendMessage: (tabId, msg, options, cb) => {
        if (typeof options === 'function') { cb = options; options = {}; }
        return sendMessage(tabId, options && options.frameId, msg, cb);
      },
      connect: (tabId, info) => connect(tabId, info && info.frameId, info && info.name),
      get: (_id, cb) => hubCall({ t: 'tabGet' }, cb),
      getCurrent: (cb) => {
        if (!isMainFrame || isBackground) return callbackOrPromise(cb, (resolve) => resolve(undefined));
        return hubCall({ t: 'tabGet' }, cb);
      },
      query: (_q, cb) => callbackOrPromise(cb, (resolve, reject) => {
        hubCall({ t: 'tabGet' }, (tab) => (tab ? resolve([tab]) : reject('No tab')));
      }),
      create: (props, cb) => {
        const url = props && props.url;
        // Yomitan opens its welcome page on first install; skip that, keep the reader open.
        if (url && /\/settings\.html$/.test(url)) navigateTop(SETTINGS_URL);
        else if (url && !/\/welcome\.html/.test(url)) navigateTop(url);
        return callbackOrPromise(cb, (resolve) => resolve({ id: TAB_ID, url }));
      },
      update: (_id, props, cb) => {
        if (props && props.url) navigateTop(props.url);
        return callbackOrPromise(cb, (resolve) => resolve({ id: TAB_ID }));
      },
      remove: resolved(undefined),
      getZoom: resolved(1),
      captureVisibleTab: (...args) => callbackOrPromise(lastFn(args), (_r, reject) => reject('Screenshots are not available in AnimeApp')),
      onZoomChange: noopEvent(),
      onUpdated: noopEvent(),
      onRemoved: noopEvent(),
    },
    storage: {
      local: storageArea('local'),
      session: storageArea('session'),
      onChanged: storageOnChanged,
    },
    permissions: {
      contains: resolved(true),
      getAll: resolved({ permissions: [...(MANIFEST.permissions || [])], origins: ['<all_urls>'] }),
      request: resolved(true),
      remove: resolved(false),
      onAdded: noopEvent(),
      onRemoved: noopEvent(),
    },
    scripting: {
      insertCSS: (details, cb) => hubCall({ t: 'insertCSS', details }, cb),
      registerContentScripts: resolved(undefined),
      unregisterContentScripts: resolved(undefined),
      getRegisteredContentScripts: resolved([]),
    },
    declarativeNetRequest: {
      getSessionRules: resolved([]),
      getDynamicRules: resolved([]),
      updateSessionRules: resolved(undefined),
      updateDynamicRules: resolved(undefined),
      RuleActionType: { MODIFY_HEADERS: 'modifyHeaders' },
      HeaderOperation: { SET: 'set', REMOVE: 'remove' },
      ResourceType: { XMLHTTPREQUEST: 'xmlhttprequest' },
    },
    extension: {
      isAllowedFileSchemeAccess: resolved(false),
      isAllowedIncognitoAccess: resolved(false),
    },
    // Not provided on purpose (Yomitan checks for them): windows, commands,
    // contextMenus, omnibox, action, offscreen.
  };

  Object.defineProperty(window, 'chrome', { value: chromeShim, configurable: true, writable: true });

  // ---------------------------------------------------------------------------
  // postMessage channel to the backend (Yomitan calls it via navigator.serviceWorker)
  // ---------------------------------------------------------------------------
  if (isYomitanOrigin && !isBackground) {
    const ready = new Promise((resolve) => {
      const check = () => {
        if (hubWindowRef) {
          resolve({
            active: {
              postMessage: (message, transfer) => hubWindowRef.postMessage(message, YOMITAN_ORIGIN, transfer || []),
            },
          });
        } else {
          setTimeout(check, 10);
        }
      };
      check();
    });
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready }, configurable: true });
  }

  if (isBackground) {
    // The backend expects a SharedWorker on Firefox; the hub replaces it.
    window.SharedWorker = class {
      constructor() {
        this.port = { postMessage() {}, addEventListener() {}, removeEventListener() {}, start() {}, close() {} };
      }
    };
  }


  /** Promise-style helper for our own UI: returns the result or throws the error. */
  async function animeappAnki(action, params) {
    const result = JSON.parse(await animeappAnkiInvoke(JSON.stringify({ action, params: params || {}, version: 2 })));
    if (result && typeof result === 'object' && !Array.isArray(result) && 'error' in result && result.error !== null) {
      throw new Error(String(result.error));
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // ttsu page: start Yomitan's content script once the page is ready.
  // ---------------------------------------------------------------------------
  if (!isYomitanOrigin) {
    const start = () => {
      import(extensionUrl('js/app/content-script-main.js')).catch((error) => log('content script failed', error));
    };
    const whenConnected = () => {
      if (identity) start(); else identityWaiters.push(start);
    };
    if (document.readyState === 'complete') whenConnected();
    else window.addEventListener('load', whenConnected, { once: true });

    // Small API for ttsu's "Dictionary" settings tab (patches/ttsu-*.patch).
    const dictTask = (task, onProgress) => {
      const requestId = nextRequestId++;
      return new Promise((resolve, reject) => {
        if (onProgress) progressCallbacks.set(requestId, onProgress);
        resultCallbacks.set(requestId, (error, result) => {
          progressCallbacks.delete(requestId);
          if (error) reject(new Error(error)); else resolve(result);
        });
        sendToHub({ t: 'dictTask', requestId, ...task });
      });
    };
    Object.defineProperty(window, 'animeappYomitan', {
      value: Object.freeze({
        /** Calls a Yomitan backend API action, e.g. api('optionsGetFull'). */
        api: (action, params) => new Promise((resolve, reject) => {
          sendMessage(undefined, undefined, { action, params }, (response) => {
            const error = runtimeState.lastError;
            if (error) { reject(new Error(error.message)); return; }
            if (response && typeof response === 'object' && 'error' in response) {
              reject(new Error((response.error && response.error.message) || 'Yomitan error'));
            } else {
              resolve(response ? response.result : undefined);
            }
          });
        }),
        version: MANIFEST.version,
        importDictionary: (archive, details, onProgress) => dictTask({ op: 'import', archive, details }, onProgress),
        deleteDictionary: (title, onProgress) => dictTask({ op: 'delete', title }, onProgress),
        openFullSettings: () => navigateTop(extensionUrl('settings.html')),
        /** Calls AnkiDroid with an AnkiConnect-style action, e.g. anki('deckNames'). */
        anki: animeappAnki,
      }),
    });
  }
})();
