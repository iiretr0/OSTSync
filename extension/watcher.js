// Runs in the manga tab. Reports the page in view after the reader stops moving.
(() => {
  window.mangaMusicStop?.();
  const SETTLE_MS = 600;
  const MIN_SIZE = 200;
  const AHEAD = 3;
  const LAZY = ['data-src', 'data-lazy-src', 'data-original', 'data-url']; // where sites keep images not loaded yet
  let timer = null;
  let lastReport = null;
  let turns = 0; // canvas readers can change page without changing any address

  /** The image's address, or null when it is not a page (icon, placeholder...). */
  function address(img) {
    if (img.complete && img.naturalWidth >= 300 && img.naturalHeight >= 300) return img.currentSrc || img.src;
    const lazy = LAZY.map((name) => img.getAttribute(name)).find(Boolean) ?? (img.complete ? null : img.src);
    try { return lazy && /^https?:/.test(new URL(lazy, location.href)) ? new URL(lazy, location.href).href : null; } catch { return null; }
  }

  function pagesAhead(el, rect, slice) {
    const ahead = [];
    const add = (img, url, box) => {
      const slices = box.height > innerHeight * 1.5 ? Math.ceil(box.height / innerHeight) : 1;
      for (let i = img === el ? slice + 1 : 0; i < slices && ahead.length < AHEAD; i++) {
        ahead.push({ key: `${url}#${i}`, url, slice: i, cssWidth: box.width, viewHeight: innerHeight });
      }
    };
    if (el.tagName !== 'IMG') return ahead;
    add(el, el.currentSrc || el.src, rect);
    for (const img of document.images) {
      if (ahead.length >= AHEAD) break;
      if (!(el.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const box = img.getBoundingClientRect();
      if (box.width && box.width < rect.width / 2) continue; // covers, ads, avatars
      const url = address(img);
      const loaded = img.naturalWidth >= 300 && box.width;
      if (url) add(img, url, loaded ? box : { width: rect.width, height: 0 });
    }
    return ahead;
  }

  function pageInView() {
    let best = null;
    for (const el of document.querySelectorAll('img, canvas')) {
      const r = el.getBoundingClientRect();
      const x = Math.max(0, r.left);
      const y = Math.max(0, r.top);
      const width = Math.min(innerWidth, r.right) - x;
      const height = Math.min(innerHeight, r.bottom) - y;
      if (width < MIN_SIZE || height < MIN_SIZE) continue;
      if (el.tagName === 'IMG' && !(el.complete && el.naturalWidth)) continue;
      if (!best || width * height > best.width * best.height) best = { el, r, x, y, width, height };
    }
    if (!best) return null;
    const { el, r, x, y, width, height } = best;
    // Long strips (webtoons) are read one screen at a time.
    const slice = r.height > innerHeight * 1.5 ? Math.floor((innerHeight / 2 - r.top) / innerHeight) : 0;
    const name = el.tagName === 'CANVAS' ? `canvas ${location.href} ${turns}` : el.currentSrc || el.src;
    return { key: `${name}#${slice}`, x, y, width, height, viewWidth: innerWidth, ahead: pagesAhead(el, r, slice) };
  }

  function check() {
    timer = null;
    if (document.visibilityState !== 'visible') return;
    const page = pageInView();
    if (!page) return;
    const report = [page, ...page.ahead].map((p) => p.key).join('\n');
    if (report === lastReport) return;
    lastReport = report;
    chrome.runtime.sendMessage({ type: 'page', page }).catch(() => {}); // the panel may be closed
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
      const img = [...document.images].find((i) => (i.currentSrc || i.src) === message.url);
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
