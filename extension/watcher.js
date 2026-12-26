// Runs in the manga tab. After the reader stops moving, reports which images are where. lib/layout.js finds the pages.
(() => {
  window.mangaMusicStop?.();
  const SETTLE_MS = 600;
  const MAX_ITEMS = 600;
  const LAZY = ['data-src', 'data-lazy-src', 'data-original', 'data-url']; // where sites keep images not loaded yet
  let timer = null;
  let lastReport = null;
  let turns = 0; // canvas readers can change page without changing any address

  const isLoaded = (img) => img.complete && img.naturalWidth >= 300 && img.naturalHeight >= 100;

  /** Images made inside the page can have addresses of several megabytes. */
  const shorten = (url) => (url.startsWith('data:') && url.length > 300 ? `data:${url.length},${url.slice(-200)}` : url);

  /** The image's address, or null when it is not a page (icon, placeholder...). */
  function address(img) {
    if (isLoaded(img)) return shorten(img.currentSrc || img.src);
    const lazy = LAZY.map((name) => img.getAttribute(name)).find(Boolean) ?? (img.complete ? null : img.src);
    try { return lazy && /^https?:/.test(new URL(lazy, location.href)) ? new URL(lazy, location.href).href : null; } catch { return null; }
  }

  /** Where it is on screen. Null when it is hidden: some readers keep all pages in one place and show one. */
  function boxOf(el) {
    const { left, top, width, height } = el.getBoundingClientRect();
    return width && height && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ? { left, top, width, height } : null;
  }

  function visibleArea({ left, top, width, height }) {
    return Math.max(0, Math.min(innerWidth, left + width) - Math.max(0, left)) * Math.max(0, Math.min(innerHeight, top + height) - Math.max(0, top));
  }

  /** A frame that fills most of the window probably holds the reader. Its pages cannot be seen from here. */
  function largeFrame() {
    for (const frame of document.querySelectorAll('iframe')) {
      const box = boxOf(frame);
      const size = box ? visibleArea(box) : 0;
      if (size < innerWidth * innerHeight * 0.4) continue;
      let host = '';
      try { host = new URL(frame.src, location.href).hostname; } catch { /* no address */ }
      return { area: size, host: host === location.hostname ? '' : host };
    }
    return null;
  }

  function look() {
    const items = [];
    let canvases = 0;
    for (const el of document.querySelectorAll('img, canvas')) {
      if (items.length === MAX_ITEMS) break;
      if (el.tagName === 'CANVAS') {
        const box = boxOf(el);
        const url = `canvas ${canvases++} ${location.href} ${turns}`;
        if (box) items.push({ url, box, ratio: box.width / box.height, canvas: true });
        continue;
      }
      const url = address(el);
      if (!url) continue;
      const loaded = isLoaded(el);
      items.push({ url, box: loaded ? boxOf(el) : null, ratio: loaded ? el.naturalWidth / el.naturalHeight : 0, canvas: false });
    }
    return { viewWidth: innerWidth, viewHeight: innerHeight, items, frame: largeFrame() };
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
  on(window, 'load', changed); // images finishing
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
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class', ...LAZY] });
  window.mangaMusicStop = () => { stop.abort(); observer.disconnect(); chrome.runtime.onMessage.removeListener(copyImage); clearTimeout(timer); };
  check();
})();
