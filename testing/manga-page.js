// A manga page in a tab, with the real watcher.js running in it. jsdom has no layout, so tests say where images are.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { findPages } from '../extension/lib/layout.js';
import { stopClock } from './time.js';

const WATCHER = readFileSync(new URL('../extension/watcher.js', import.meta.url), 'utf8');
export const SITE = 'https://manga.example/chapter/1';

export function openMangaPage() {
  stopClock();
  const { window } = new JSDOM('<!doctype html><body></body>', { url: SITE, runScripts: 'outside-only' });
  const { document } = window;
  const listeners = new Set();
  const views = []; // what the watcher reported
  let scrolled = 0;
  let visible = true;

  window.chrome = { runtime: {
    sendMessage: async (message) => { if (message.type === 'view') views.push(message); },
    onMessage: { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) },
  } };
  Object.assign(window, {
    Date: globalThis.Date,
    setTimeout: (...args) => setTimeout(...args), clearTimeout: (id) => clearTimeout(id),
    setInterval: (...args) => setInterval(...args), clearInterval: (id) => clearInterval(id),
  });
  Object.defineProperty(document, 'visibilityState', { get: () => (visible ? 'visible' : 'hidden') });
  Object.defineProperty(document, 'scrollingElement', { get: () => document.documentElement });
  Object.defineProperty(document, 'hidden', { get: () => !visible });

  const isShown = (el) => { for (let e = el; e; e = e.parentElement) if (window.getComputedStyle(e).display === 'none') return false; return true; };
  window.Element.prototype.checkVisibility = function () { return isShown(this); };
  window.Element.prototype.getBoundingClientRect = function () {
    const { top = 0, width = 0, height = 0 } = isShown(this) ? this.place ?? {} : {};
    return { left: 0, top: top - scrolled, width, height, right: width, bottom: top - scrolled + height };
  };

  const fire = (target, type) => target.dispatchEvent(new window.Event(type, { bubbles: type !== 'load' }));
  const place = (el, top) => { el.place = { top, width: window.innerWidth, height: window.innerHeight }; };

  /** The image has arrived from the server. */
  function finish(img) {
    img.arrived = img.src;
    fire(img, 'load');
  }
  const has = (img) => !!img.src && img.arrived === img.src;
  Object.defineProperties(window.HTMLImageElement.prototype, {
    complete: { get() { return !this.src || has(this); } },
    naturalWidth: { get() { return has(this) ? 800 : 0; } },
    naturalHeight: { get() { return has(this) ? 1200 : 0; } },
    currentSrc: { get() { return this.src; } },
  });

  return {
    window, document, views, finish,
    /** Adds an image that fills the screen, `screen` screens down. */
    addImage({ src, screen = 0, loaded = true, ...attributes }) {
      const img = document.createElement('img');
      if (src) img.src = src;
      for (const [name, value] of Object.entries(attributes)) img.setAttribute(name, value);
      place(img, screen * window.innerHeight);
      document.body.append(img);
      if (loaded && src) finish(img);
      return img;
    },
    addCanvas() {
      const canvas = document.createElement('canvas');
      place(canvas, 0);
      document.body.append(canvas);
      return canvas;
    },
    watch: () => window.eval(WATCHER),
    scrollTo(screen) { document.documentElement.scrollTop = scrolled = screen * window.innerHeight; fire(document, 'scroll'); },
    press(key) { document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })); },
    click(el = document.body) { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); },
    setVisible(value) { visible = value; fire(document, 'visibilitychange'); },
    /** Asks the watcher something, as the panel does. */
    ask: (message) => new Promise((resolve) => listeners.forEach((f) => f(message, {}, resolve))),
    /** The page that the panel finds in the latest report: its images, and those of the pages after it. */
    get inView() { return pageUrls(findPages(views.at(-1).view)); },
    get upcoming() { return findPages(views.at(-1).view).ahead.flatMap(({ urls }) => urls); },
  };
}

/** A page's key holds its addresses, each perhaps with the number of a slice. */
const pageUrls = (page) => page && page.key.split(' ').map((url) => url.replace(/#\d+$/, ''));
