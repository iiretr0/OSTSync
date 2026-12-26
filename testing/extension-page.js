// Stands in for Chrome around an extension page: the document, the chrome.* calls, YouTube and Gemini.
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { stopClock, until } from './time.js';
import { FakeYouTube } from './youtube.js';

export const TAB = 7;
const MANGA = 'https://manga.example/chapter/1';
const PANEL = new URL('../extension/panel.html', import.meta.url);
let opened = 0;

function chromeEvent() {
  const listeners = new Set();
  return { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f), emit: (...args) => listeners.forEach((f) => f(...args)) };
}

/** An extension page with nothing in it but YouTube. */
export function openExtensionPage(html = '<!doctype html>') {
  stopClock();
  const { window } = new JSDOM(html, { url: 'chrome-extension://testextension/panel.html' });
  const youtube = new FakeYouTube(window);
  window.Element.prototype.scrollIntoView = () => {};
  const rules = new Map();
  const chrome = {
    runtime: { id: 'testextension' },
    declarativeNetRequest: {
      updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
        removeRuleIds.forEach((id) => rules.delete(id));
        addRules.forEach((rule) => rules.set(rule.id, rule));
      },
    },
  };
  Object.assign(globalThis, {
    window, document: window.document, location: window.location, chrome, scrollTo: () => {},
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
  });
  return { window, youtube, chrome, rules };
}

/** Pictures carry only their name, so that the fake Gemini knows which page it was sent. */
function fakePictures() {
  globalThis.createImageBitmap = async (blob) => ({ name: await blob.text(), width: 800, height: 1200, close() {} });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { Object.assign(this, { width, height, names: [] }); }
    getContext() { return { scale() {}, drawImage: ({ name }) => this.names.push(name) }; }
    async convertToBlob() { return new Blob([this.names.join('+')]); }
  };
}

/** Answers with the part whose feeling is `pages[name].plays`. */
class FakeGemini {
  pages = {};
  asked = []; // the names of the pages in each request
  limited = false;

  answer(body) {
    const names = body.input.filter(({ type }) => type === 'image').map(({ data }) => atob(data));
    this.asked.push(names);
    if (this.limited) return Response.json({ error: { message: 'Please retry in 10m0s' } }, { status: 429 });
    const { text } = body.input.at(-1);
    const pages = names.map((name) => {
      const { mood, energy, plays } = this.pages[name];
      return { mood, energy, choice: Number(text.match(new RegExp(`^(\\d+)\\. ${plays},`, 'm'))[1]) };
    });
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ pages }) }] }] });
  }
}

/** The real side panel, with these things saved in the browser from before. */
export async function openPanel(saved = {}) {
  const page = openExtensionPage(await readFile(PANEL, 'utf8'));
  const { window, youtube, chrome } = page;
  const $ = (id) => window.document.getElementById(id);
  const gemini = new FakeGemini();
  const store = structuredClone(saved);
  if (store.apiKey) store.apiKey += ++opened; // gemini.js remembers for each key that its limit was reached
  const tab = { id: TAB, windowId: 1, active: true, url: MANGA };
  const injected = []; // tabs where the watcher was started
  const allowed = new Set();
  let inView = 'no page';
  let view = null; // what the watcher sees in the tab
  fakePictures();

  const port = { postMessage: () => {}, onDisconnect: chromeEvent() };
  Object.assign(chrome.runtime, { onMessage: chromeEvent(), sendMessage: async () => {}, connect: () => port });
  chrome.windows = { getCurrent: async () => ({ id: 1 }) };
  chrome.storage = { session: { get: async () => ({}), set: async () => {}, remove: async () => {} }, local: {
    get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, store[key]]))),
    set: async (values) => { Object.assign(store, JSON.parse(JSON.stringify(values))); },
    setAccessLevel: async () => {},
    getBytesInUse: async () => 1000,
  } };
  chrome.permissions = {
    contains: async ({ origins }) => origins.every((site) => allowed.has(site)),
    request: async ({ origins }) => { origins.forEach((site) => allowed.add(site)); return true; },
    remove: async () => true, getAll: async () => ({ origins: [...allowed] }),
    onAdded: chromeEvent(), onRemoved: chromeEvent(),
  };
  chrome.tabs = {
    query: async () => [tab], get: async () => tab, sendMessage: async (tabId, { type }) => (type === 'look' ? view : null),
    captureVisibleTab: async () => `data:image/jpeg,${inView}`,
    onUpdated: chromeEvent(), onRemoved: chromeEvent(),
  };
  chrome.scripting = { executeScript: async ({ target, files = [] }) => { if (files.includes('watcher.js')) injected.push(target.tabId); return []; } };

  const realFetch = globalThis.realFetch ??= globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (url.startsWith('data:')) return realFetch(url);
    if (url.startsWith('https://generativelanguage.googleapis.com/')) return gemini.answer(JSON.parse(options.body));
    if (url.startsWith('https://img.example/')) return new Response(new URL(url).pathname.slice(1));
    throw new Error(`Unexpected request to ${url}`);
  };

  /**
   * What the watcher reports when page `number` of `count` fills the screen, with the others below it. Not `reported`
   * is the moment between a page turn and its report.
   */
  const showPage = (number, { count = number, tabId = TAB, chapter = MANGA, reported = true } = {}) => {
    const items = Array.from({ length: count }, (_, i) => ({
      url: `https://img.example/page-${i + 1}`, box: { left: 100, top: (i + 1 - number) * 1200, width: 600, height: 900 }, ratio: 600 / 900, canvas: false,
    }));
    const seen = { viewWidth: 800, viewHeight: 900, items, frame: null };
    if (tabId === TAB) { inView = `page-${number}`; view = seen; }
    if (!reported) return;
    const sender = { tab: { ...tab, id: tabId }, frameId: 0, url: chapter };
    chrome.runtime.onMessage.emit({ type: 'view', view: seen, again: false }, sender, () => {});
  };

  let loaded = false;
  let problem;
  import(`../extension/panel.js?${++opened}`).then(() => { loaded = true; }, (error) => { problem = error; loaded = true; });
  await until(() => loaded, 'the panel to open', 60_000);
  if (problem) throw problem;

  return {
    ...page, $, gemini, store, tab, allowed, injected, showPage, allow: (site) => allowed.add(site),
    /** The feeling of the part that the panel shows as playing, or null. */
    get shown() { return $('now').hidden ? null : $('feeling').textContent; },
    partButton: (feeling) => [...window.document.querySelectorAll('#songs button.part')].find((b) => b.textContent.startsWith(feeling)),
    choose(id, value) { $(id).value = value; $(id).dispatchEvent(new window.Event('change')); },
  };
}
