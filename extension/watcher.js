// Runs in the manga tab. Reports the page in view after the reader stops moving.
(() => {
  window.mangaMusicStop?.();
  const SETTLE_MS = 600;
  const MIN_SIZE = 200;
  let timer = null;
  let lastKey = null;
  let turns = 0; // canvas readers can change page without changing any address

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
    return { key: `${name}#${slice}`, x, y, width, height, viewWidth: innerWidth };
  }

  function check() {
    timer = null;
    if (document.visibilityState !== 'visible') return;
    const page = pageInView();
    if (!page || page.key === lastKey) return;
    lastKey = page.key;
    chrome.runtime.sendMessage({ type: 'page', page }).catch(() => {}); // the panel may be closed
  }
  const moved = () => { clearTimeout(timer); timer = setTimeout(check, SETTLE_MS); };
  const turned = () => { turns++; moved(); };
  const changed = () => { timer ??= setTimeout(check, SETTLE_MS); };

  const stop = new AbortController();
  const on = (target, type, handler) => target.addEventListener(type, handler, { capture: true, passive: true, signal: stop.signal });
  on(window, 'scroll', moved);
  on(window, 'resize', moved);
  on(window, 'load', changed); // images finishing
  on(window, 'click', turned);
  on(window, 'keydown', turned);
  on(document, 'visibilitychange', changed);
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class'] });
  window.mangaMusicStop = () => { stop.abort(); observer.disconnect(); clearTimeout(timer); };
  check();
})();
