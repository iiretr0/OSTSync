// Runs in the manga tab, in the page and in its larger frames. After the reader stops moving, reports which images are where. lib/frames.js puts
// the reports together, and lib/layout.js finds the pages.
(() => {
  window.mangaMusicStop?.();
  const SETTLE_MS = 600;
  const MAX_ITEMS = 600;
  const MIN_FRAME = 200;
  const ANSWER_MS = 1500; // how long a frame may take to answer, which includes starting a watcher in it
  const LAZY = ['data-src', 'data-lazy-src', 'data-original', 'data-url']; // where sites keep images not loaded yet
  let timer = null;
  let lastReport = null;
  const id = Math.random().toString(36).slice(2);
  const here = location.protocol === 'about:' ? id : location.href; // frames written by their page all have the same address
  const inside = new WeakMap(); // frame -> { id } of the watcher in it: null when not known yet, '' when there is none
  let turns = 0; // canvas readers can change page without changing any address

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
    for (const frame of document.querySelectorAll('iframe, frame')) {
      const outer = boxOf(frame);
      const box = outer && insideOf(frame, outer);
      if (!box || box.width < MIN_FRAME || box.height < MIN_FRAME) continue;
      if (!inside.has(frame)) {
        inside.set(frame, { id: null });
        frame.contentWindow?.postMessage({ mangaMusic: 'who' }, '*');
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
    const items = [];
    let canvases = 0;
    for (const el of document.querySelectorAll('img, canvas')) {
      if (items.length === MAX_ITEMS) break;
      if (el.tagName === 'CANVAS') {
        const box = boxOf(el);
        const url = `canvas ${canvases++} ${here} ${turns}`;
        if (box) items.push({ url, box, ratio: box.width / box.height, canvas: true });
        continue;
      }
      const url = address(el);
      if (!url) continue;
      const loaded = isLoaded(el);
      items.push({ url, box: loaded ? boxOf(el) : null, ratio: loaded ? el.naturalWidth / el.naturalHeight : 0, canvas: false });
    }
    return { viewWidth: innerWidth, viewHeight: innerHeight, id, items, frames: listFrames() };
  }

  function check() {
    timer = null;
    if (document.visibilityState !== 'visible') return;
    const view = look();
    const report = JSON.stringify(view);
    if (report === lastReport) return;
    const again = lastReport === null; // first report, or shown again: worth another try
    lastReport = report;
    chrome.runtime.sendMessage({ type: 'view', view, again }).catch(() => {}); // the panel may be closed
  }
  const moved = () => { clearTimeout(timer); timer = setTimeout(check, SETTLE_MS); };
  const turned = () => { turns++; moved(); };
  const changed = () => { if (document.visibilityState === 'visible') timer ??= setTimeout(check, SETTLE_MS); };

  const stop = new AbortController();
  const on = (target, type, handler) => target.addEventListener(type, handler, { capture: true, passive: true, signal: stop.signal });
  on(window, 'scroll', moved);
  on(window, 'resize', moved);
  // Images finishing, and frames opening another page. The window itself does not hear about these.
  on(document, 'load', ({ target }) => { inside.delete(target); changed(); });
  on(window, 'load', changed);
  const tellName = () => { if (window !== parent) parent.postMessage({ mangaMusic: 'here', id }, '*'); };
  on(window, 'message', ({ data, source }) => {
    if (data?.mangaMusic === 'who' && source === parent) tellName();
    if (data?.mangaMusic !== 'here' || typeof data.id !== 'string' || !data.id) return;
    const frame = [...document.querySelectorAll('iframe, frame')].find(({ contentWindow }) => contentWindow === source);
    if (!frame || inside.get(frame)?.id === data.id) return;
    inside.set(frame, { id: data.id });
    changed();
  });
  on(window, 'click', turned);
  on(window, 'keydown', turned);
  on(document, 'visibilitychange', () => { lastReport = null; changed(); });
  // Images the panel cannot download itself (made inside the page) are copied from the page.
  const copyImage = (message, sender, reply) => {
    if (message.type !== 'copy-image') return;
    try {
      const img = [...document.images].find((i) => shorten(i.currentSrc || i.src) === message.url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      reply(canvas.toDataURL('image/jpeg', 0.85));
    } catch { reply(null); }
  };
  chrome.runtime.onMessage.addListener(copyImage);
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class', 'height', ...LAZY] });
  window.mangaMusicStop = () => { stop.abort(); observer.disconnect(); chrome.runtime.onMessage.removeListener(copyImage); clearTimeout(timer); };
  tellName();
  check();
})();
