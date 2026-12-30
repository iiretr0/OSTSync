// Runs in the manga tab, in the page and in its larger frames. After the reader stops moving, reports which images are where. lib/frames.js puts
// the reports together, and lib/layout.js finds the pages.
//
// Sites turn pages in many ways: scrolling, sliding, fading, stacking, drawing. This does not follow the clicks and keys
// that turn them, but what is on screen afterwards, so it needs no rules for single sites.
(() => {
  window.ostSyncStop?.();
  const SETTLE_MS = 600;
  const MAX_ITEMS = 600;
  const MIN_FRAME = 200;
  const BEAT_MS = 1500; // how often to look without being told: scripts can move and draw pages without any event
  const PACE_MS = 2000; // a scroll that goes on for this long, slower than a screen in that time, is somebody reading
  const COVERS = 0.3; // an image on top of another one that hides this much of it: the lower one is not being read
  const DRAWING_MS = 300; // a drawing that changed is looked at again after this
  const DRAWING_LOOKS = 5; // one that still changes after so many looks never stops
  const ANSWER_MS = 1500; // how long a frame may take to answer, which includes starting a watcher in it
  const LAZY = ['data-src', 'data-lazy-src', 'data-original', 'data-url']; // where sites keep images not loaded yet
  let timer = null;
  let lastReport = null;
  const id = Math.random().toString(36).slice(2);
  const here = location.protocol === 'about:' ? id : location.href; // frames written by their page all have the same address
  const inside = new WeakMap(); // frame -> { id } of the watcher in it: null when not known yet, '' when there is none
  let turns = 0; // canvas readers can change page without changing any address, and not all drawings can be compared
  let pace = null; // { at, target, place } where a scroll was a moment ago
  const drawings = new WeakMap(); // canvas -> { print, changes } when last looked at
  const pictures = new Map(); // address of a background -> an Image of it, which tells its size
  const shadows = new WeakSet(); // the shadow roots that are listened to

  /** The document and the shadow roots in it, where web components keep their images. */
  function findRoots() {
    const roots = [document];
    for (const root of roots) {
      for (const el of root.querySelectorAll('*')) {
        if (!el.localName.includes('-')) continue;
        const shadow = chrome.dom?.openOrClosedShadowRoot(el) ?? el.openOrClosedShadowRoot ?? el.shadowRoot;
        if (!shadow) continue;
        roots.push(shadow);
        if (!shadows.has(shadow)) { shadows.add(shadow); listen(shadow); }
      }
    }
    return roots;
  }
  const findAll = (selector) => findRoots().flatMap((root) => [...root.querySelectorAll(selector)]);

  const isLoaded = (img) => img.complete && img.naturalWidth >= 300 && img.naturalHeight >= 100;

  /** Images made inside the page can have addresses of several megabytes. */
  const shorten = (url) => (url.startsWith('data:') && url.length > 300 ? `data:${url.length},${url.slice(-200)}` : url);

  /** The image's address, or null when it is not a page (icon, placeholder...). */
  function address(img) {
    if (isLoaded(img)) return shorten(img.currentSrc || img.src);
    const lazy = LAZY.map((name) => img.getAttribute(name)).find(Boolean) ?? (img.complete ? null : img.src);
    try { return lazy && /^https?:/.test(new URL(lazy, document.baseURI)) ? new URL(lazy, document.baseURI).href : null; } catch { return null; }
  }

  /** Where it is on screen. Null when it is hidden: some readers keep all pages in one place and show one. */
  function boxOf(el) {
    const { left, top, width, height } = el.getBoundingClientRect();
    return width && height && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ? { left, top, width, height } : null;
  }

  const overlap = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const width = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - left);
    const height = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - top);
    return { left, top, width, height };
  };
  const size = ({ width, height }) => width * height;
  const whole = () => ({ left: 0, top: 0, width: innerWidth, height: innerHeight });

  /**
   * Returns a function that finds the part of the window an element can show in, or null for all of it. Sliders keep
   * the other pages beside the one in view, cut off by a box around them, where they would otherwise seem in view.
   */
  function clipFinder() {
    const found = new Map(); // element -> [what cuts off its children, the same for those placed out of the flow]
    const around = (el) => el.parentElement ?? el.getRootNode().host ?? null;
    function inside(el) {
      if (!el || el === document.body || el === document.documentElement) return [null, null];
      if (found.has(el)) return found.get(el);
      const style = getComputedStyle(el);
      const outer = clipOf(el, style);
      const cuts = `${style.overflowX} ${style.overflowY}` !== 'visible visible';
      const box = cuts && el.getBoundingClientRect();
      const own = cuts ? overlap(outer ?? { left: -1e6, top: -1e6, width: 2e6, height: 2e6 }, box) : outer;
      const placed = style.position !== 'static' || (style.transform || 'none') !== 'none';
      const clips = [own, placed ? own : inside(around(el))[1]];
      found.set(el, clips);
      return clips;
    }
    const clipOf = (el, { position }) => (position === 'fixed' ? null : inside(around(el))[position === 'absolute' ? 1 : 0]);
    return (el) => clipOf(el, getComputedStyle(el));
  }

  /** The images that others are on top of: some readers pile up all pages, or put a page on a large blurred copy. */
  function findCovered(shown) {
    const covered = new Set();
    for (const [el, box] of shown) {
      if (el.tagName === 'CANVAS' || !size(box)) continue;
      const above = el.getRootNode().elementsFromPoint?.(box.left + box.width / 2, box.top + box.height / 2) ?? [];
      const at = above.indexOf(el); // -1 when clicks go through it: then nothing is known
      if (above.slice(0, Math.max(0, at)).some((other) => other.tagName !== 'CANVAS' && shown.has(other) && size(overlap(shown.get(other), box)) >= COVERS * size(box))) covered.add(el);
    }
    return covered;
  }

  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = 32;
  let brush;

  /** A short name for what is drawn, the same whenever it is drawn again. '' when it cannot be told, null for an empty page. */
  function printOf(canvas) {
    try {
      brush ??= scratch.getContext('2d', { willReadFrequently: true });
      brush.imageSmoothingQuality = 'high';
      brush.clearRect(0, 0, 32, 32);
      brush.drawImage(canvas, 0, 0, 32, 32);
      const pixels = new Uint32Array(brush.getImageData(0, 0, 32, 32).data.buffer);
      if (pixels.every((pixel) => pixel === pixels[0])) return pixels[0] ? null : ''; // nothing at all: some drawings cannot be copied
      return pixels.reduce((hash, pixel) => Math.imul(hash ^ pixel, 0x01000193) >>> 0, 0x811c9dc5).toString(36);
    } catch { return ''; } // it holds images from another site
  }

  /** Whether a drawing changed since the last look, for example because the page is still being turned. */
  function isDrawing() {
    let busy = false;
    for (const canvas of findAll('canvas')) {
      if (!boxOf(canvas)) continue;
      const print = printOf(canvas);
      const before = drawings.get(canvas);
      const changes = !before || before.print === print ? 0 : before.changes + 1;
      drawings.set(canvas, { print, changes: before?.changes > DRAWING_LOOKS ? before.changes : changes }); // one that never stops is not compared again
      busy ||= changes > 0 && changes <= DRAWING_LOOKS;
    }
    return busy;
  }

  /**
   * Pages shown as the background of an element. Only for readers without images of their own: elsewhere, backgrounds
   * are decoration. So is one behind text or behind other images.
   */
  function listBackgrounds() {
    const places = [0.25, 0.5, 0.75].flatMap((x) => [0.25, 0.5, 0.75].map((y) => [x * innerWidth, y * innerHeight]));
    const pointed = places.flatMap(([x, y]) => document.elementsFromPoint?.(x, y) ?? []);
    const found = new Map();
    for (const el of new Set([...document.querySelectorAll('[style*="url("]'), ...pointed])) {
      if (found.size === MAX_ITEMS) break;
      if (el === document.body || el === document.documentElement || el.querySelector('img, canvas, iframe') || el.textContent.trim().length > 40) continue;
      const link = getComputedStyle(el).backgroundImage?.match(/^url\("(.+)"\)$/)?.[1];
      if (link) found.set(el, link);
    }
    const inOrder = [...found].sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return inOrder.flatMap(([el, link]) => {
      const box = boxOf(el);
      const url = shorten(link);
      if (!box) return [{ el, url, box, ratio: 0 }];
      if (box.width < MIN_FRAME || box.height < innerHeight / 2) return [];
      if (!pictures.has(url)) pictures.set(url, Object.assign(new Image(), { onload: changed, src: link }));
      const picture = pictures.get(url);
      return isLoaded(picture) ? [{ el, url, box, ratio: picture.naturalWidth / picture.naturalHeight }] : [];
    });
  }

  /** Where a frame's page is drawn: inside its border and padding, and shrunk when the frame is. */
  function insideOf(frame, { left, top, width }) {
    const scale = width / frame.offsetWidth;
    const style = getComputedStyle(frame);
    const [padLeft, padTop, padRight, padBottom] = ['Left', 'Top', 'Right', 'Bottom'].map((side) => parseFloat(style[`padding${side}`]) || 0);
    return {
      left: left + (frame.clientLeft + padLeft) * scale,
      top: top + (frame.clientTop + padTop) * scale,
      width: (frame.clientWidth - padLeft - padRight) * scale,
      height: (frame.clientHeight - padTop - padBottom) * scale,
    };
  }

  /**
   * The frames shown here, except small ones. Their pages cannot be seen from here, so the panel starts a watcher
   * inside each, when Chrome allows it. Watchers tell the page around them their name, which shows whose frame is where.
   */
  function listFrames() {
    const list = [];
    for (const frame of findAll('iframe, frame')) {
      const outer = boxOf(frame);
      const box = outer && insideOf(frame, outer);
      if (!box || box.width < MIN_FRAME || box.height < MIN_FRAME) continue;
      if (!inside.has(frame)) {
        inside.set(frame, { id: null });
        frame.contentWindow?.postMessage({ ostSync: 'who' }, '*');
        setTimeout(() => { const known = inside.get(frame); if (known?.id === null) { known.id = ''; changed(); } }, ANSWER_MS);
      }
      let address = null;
      try { address = new URL(frame.src, document.baseURI); } catch { /* no address */ }
      const isSite = /^https?:$/.test(address?.protocol);
      const host = isSite && address.hostname !== location.hostname ? address.hostname : '';
      list.push({ id: inside.get(frame).id, box, host, site: isSite ? address.origin : '', turns });
    }
    return list;
  }

  function look() {
    let found = []; // { el, url, box, ratio, canvas, known }
    let canvases = 0;
    let hasPages = false; // or will have, when they are loaded
    const isLarge = (box) => !!box && box.width >= MIN_FRAME && box.height >= innerHeight / 2;
    for (const el of findAll('img, canvas')) {
      if (found.length === MAX_ITEMS) break;
      if (el.tagName === 'CANVAS') {
        const box = boxOf(el);
        const { print, changes } = drawings.get(el) ?? { print: '', changes: 0 };
        const known = !!print && changes <= DRAWING_LOOKS;
        const url = known ? `canvas ${print}` : `canvas ${canvases} ${here} ${turns}`;
        canvases++;
        hasPages ||= isLarge(box);
        if (box && print !== null) found.push({ el, url, box, ratio: box.width / box.height, canvas: true, known });
        continue;
      }
      const loaded = isLoaded(el);
      const box = loaded || !el.complete ? boxOf(el) : null;
      hasPages ||= isLarge(box);
      const url = address(el);
      if (url) found.push({ el, url, box: loaded ? box : null, ratio: loaded ? el.naturalWidth / el.naturalHeight : 0, canvas: false });
    }
    if (!hasPages) found = [...found, ...listBackgrounds().map((item) => ({ ...item, canvas: false }))];

    const clipOf = clipFinder();
    const shown = new Map(); // element -> the part of it in the window
    for (const item of found) {
      if (!item.box) continue;
      item.clip = clipOf(item.el);
      shown.set(item.el, overlap(overlap(item.box, item.clip ?? whole()), whole()));
    }
    const covered = findCovered(shown);
    const items = found.map(({ el, url, box, ratio, canvas, clip, known }) => ({
      url, box: covered.has(el) ? null : box, ratio, canvas, ...(clip && { clip }), ...(known && { known }),
    }));
    return { viewWidth: innerWidth, viewHeight: innerHeight, id, items, frames: listFrames() };
  }

  function check() {
    clearTimeout(timer);
    timer = null;
    if (document.visibilityState !== 'visible') return;
    if (isDrawing()) { timer = setTimeout(check, DRAWING_MS); return; }
    const view = look();
    const report = JSON.stringify(view);
    if (report === lastReport) return;
    const again = lastReport === null; // first report, or shown again: worth another try
    lastReport = report;
    try {
      chrome.runtime.sendMessage({ type: 'view', view, again }).catch(() => {}); // the panel may be closed
    } catch { stopAll(); } // the extension was updated or removed, and nobody can hear this one any more
  }
  const moved = () => { clearTimeout(timer); timer = setTimeout(() => { pace = null; check(); }, SETTLE_MS); };
  const turned = (event) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) turns++; moved(); };
  /** Waits for the end of a scroll, except when it is slow and goes on, as when a reader scrolls by itself. */
  function scrolled({ target }) {
    moved();
    const el = target === document ? document.scrollingElement : target;
    const place = (el?.scrollTop ?? 0) + (el?.scrollLeft ?? 0);
    if (pace && pace.target === target && Date.now() - pace.at < PACE_MS) return;
    const slow = pace?.target === target && Math.abs(place - pace.place) < innerHeight;
    pace = { at: Date.now(), target, place };
    if (slow) check();
  }
  const changed = () => { if (document.visibilityState === 'visible') timer ??= setTimeout(check, SETTLE_MS); };

  const stop = new AbortController();
  const on = (target, type, handler) => target.addEventListener(type, handler, { capture: true, passive: true, signal: stop.signal });
  on(window, 'resize', moved);
  const observer = new MutationObserver(changed);
  /** What happens inside a shadow root is not heard outside. */
  function listen(root) {
    on(root, 'scroll', scrolled);
    // Images finishing, and frames opening another page. The window itself does not hear about these.
    on(root, 'load', ({ target }) => { inside.delete(target); changed(); });
    for (const type of ['transitionend', 'animationend']) on(root, type, changed); // a page has slid or faded in
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class', 'height', ...LAZY] });
  }
  listen(document);
  on(window, 'load', changed);
  const tellName = () => { if (window !== parent) parent.postMessage({ ostSync: 'here', id }, '*'); };
  on(window, 'message', ({ data, source }) => {
    if (data?.ostSync === 'who' && source === parent) tellName();
    if (data?.ostSync !== 'here' || typeof data.id !== 'string' || !data.id) return;
    const frame = findAll('iframe, frame').find(({ contentWindow }) => contentWindow === source);
    if (!frame || inside.get(frame)?.id === data.id) return;
    inside.set(frame, { id: data.id });
    changed();
  });
  on(window, 'click', turned);
  on(window, 'pointerup', turned); // the end of a swipe
  on(window, 'keydown', turned);
  on(document, 'visibilitychange', () => { lastReport = null; changed(); });
  // Images the panel cannot download itself (made inside the page) are copied from the page.
  const answer = (message, sender, reply) => {
    if (message.type === 'look') { isDrawing(); return reply(look()); } // the panel is about to take a picture
    if (message.type !== 'copy-image') return;
    try {
      const img = findAll('img').find((i) => shorten(i.currentSrc || i.src) === message.url) ?? pictures.get(message.url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      reply(canvas.toDataURL('image/jpeg', 0.85));
    } catch { reply(null); }
  };
  chrome.runtime.onMessage.addListener(answer);
  const beat = setInterval(() => { if (timer === null) check(); }, BEAT_MS);
  function stopAll() {
    stop.abort();
    observer.disconnect();
    clearTimeout(timer);
    clearInterval(beat);
    chrome.runtime?.onMessage?.removeListener(answer);
  }
  window.ostSyncStop = stopAll;
  tellName();
  check();
})();
