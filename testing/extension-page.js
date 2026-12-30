// Stands in for Chrome around an extension page: the document, the chrome.* calls, YouTube and the AI providers.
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
export function openExtensionPage(html = '<!doctype html>', { origin = 'chrome-extension://testextension', path = 'panel.html' } = {}) {
  stopClock();
  const { window } = new JSDOM(html, { url: `${origin}/${path}` });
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
    getContext() { return { scale() {}, fillRect() {}, fillText: (text) => this.names.push(text), drawImage: ({ name }) => this.names.push(name) }; }
    async convertToBlob() { return new Blob([this.names.join('+')]); }
  };
}

/** Answers with the part whose feeling is `pages[name].plays`. */
class FakeGemini {
  pages = {};
  asked = []; // the names of the pages in each request
  limited = false;
  listened = []; // the song in each request about a song
  failures = {}; // video ID -> how many requests about it get `failure`
  failure = 503;

  listen(videoId) {
    this.listened.push(videoId);
    if (this.failures[videoId] > 0) {
      this.failures[videoId]--;
      return Response.json({ error: { message: 'Not now' } }, { status: this.failure });
    }
    const parts = [{ start: '00:00', end: '03:20', feeling: `all of ${videoId}`, energy: 5, canLoop: true }];
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ parts }) }] }] });
  }

  read(names, text) {
    return names.map((name) => {
      const { mood, energy, plays } = this.pages[name];
      return { mood, energy, choice: Number(text.match(new RegExp(`^(\\d+)\\. ${plays},`, 'm'))[1]) };
    });
  }

  answer(body) {
    if (body.input[0].type === 'video') return this.listen(new URL(body.input[0].uri).searchParams.get('v'));
    const names = body.input.filter(({ type }) => type === 'image').map(({ data }) => atob(data));
    this.asked.push(names);
    if (this.limited) return Response.json({ error: { message: 'Please retry in 10m0s' } }, { status: 429 });
    const pages = this.read(names, body.input.at(-1).text);
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ pages }) }] }] });
  }
}

/** Any provider with OpenAI's API. Reads the same `pages` as the fake Gemini. */
class FakeProvider {
  asked = []; // { url, key, model, names } of each request about pages
  tested = 0;
  seesImages = true;
  limited = false;

  constructor(gemini) { this.gemini = gemini; }

  /** Ollama has an API of its own. */
  answerLocal(url, { body }) {
    const { model, messages } = JSON.parse(body);
    if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'vision'] });
    const { content, images } = messages.at(-1);
    const names = images.map((data) => atob(data));
    const reply = (value) => Response.json({ message: { content: JSON.stringify(value) }, done: true });
    if (content.startsWith('Which number')) return reply({ number: Number(names[0]) });
    this.asked.push({ url, model, names });
    return reply({ pages: this.gemini.read(names, messages[0].content) });
  }

  answer(url, { headers, body }) {
    const { model, messages: [{ content }] } = JSON.parse(body);
    const { text } = content.at(-1);
    const names = content.slice(0, -1).map(({ image_url: { url: data } }) => atob(data.replace('data:image/jpeg;base64,', '')));
    const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] });
    if (text.startsWith('Which number')) {
      this.tested++;
      return reply({ number: this.seesImages ? Number(names[0]) : -1 });
    }
    this.asked.push({ url, key: headers.Authorization, model, names });
    if (this.limited) return Response.json({ error: { message: 'Slow down' } }, { status: 429, headers: { 'Retry-After': '600' } });
    return reply({ pages: this.gemini.read(names, text) });
  }
}

/** The real side panel, with these things saved in the browser from before. `address` is for another browser, or the panel's own window. */
export async function openPanel(saved = {}, address = {}) {
  const page = openExtensionPage(await readFile(PANEL, 'utf8'), address);
  const { window, youtube, chrome } = page;
  const $ = (id) => window.document.getElementById(id);
  const gemini = new FakeGemini();
  const provider = new FakeProvider(gemini);
  const store = structuredClone(saved);
  if (store.apiKey) store.apiKey += ++opened; // gemini.js remembers for each key that its limit was reached
  const tab = { id: TAB, windowId: 1, active: true, url: MANGA };
  const asked = []; // which tabs the panel looked for
  const injected = []; // tabs where the watcher was started
  const allowed = new Set();
  const access = { granted: true }; // whether the reader says yes when Chrome asks
  let inView = 'no page';
  let view = null; // what the watcher sees in the tab
  fakePictures();

  const port = { postMessage: () => {}, onDisconnect: chromeEvent() };
  Object.assign(chrome.runtime, { onMessage: chromeEvent(), sendMessage: async () => {}, connect: () => port });
  chrome.windows = { getCurrent: async () => ({ id: 1 }), getLastFocused: async () => ({ id: 1 }), onFocusChanged: chromeEvent() };
  chrome.storage = { session: { get: async () => ({}), set: async () => {}, remove: async () => {} }, local: {
    get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, store[key]]))),
    set: async (values) => { Object.assign(store, JSON.parse(JSON.stringify(values))); },
    setAccessLevel: async () => {},
    getBytesInUse: async () => 1000,
  } };
  for (const name of address.missing ?? []) delete chrome.storage.local[name]; // the browser does not have it
  chrome.permissions = {
    contains: async ({ origins }) => origins.every((site) => allowed.has(site)),
    request: async ({ origins }) => { if (access.granted) origins.forEach((site) => allowed.add(site)); return access.granted; },
    remove: async ({ origins }) => { origins.forEach((site) => allowed.delete(site)); return true; }, getAll: async () => ({ origins: [...allowed] }),
    onAdded: chromeEvent(), onRemoved: chromeEvent(),
  };
  chrome.tabs = {
    query: async (which) => { asked.push(which); return [tab]; }, get: async () => tab, sendMessage: async (tabId, { type }) => (type === 'look' ? view : null),
    captureVisibleTab: async () => `data:image/jpeg,${inView}`,
    onActivated: chromeEvent(), onUpdated: chromeEvent(), onRemoved: chromeEvent(),
  };
  chrome.scripting = { executeScript: async ({ target, files = [] }) => { if (files.includes('watcher.js')) injected.push(target.tabId); return []; } };

  const realFetch = globalThis.realFetch ??= globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (url.startsWith('data:')) return realFetch(url);
    if (url.startsWith('https://www.youtube.com/oembed?')) {
      const title = youtube.titles[new URL(new URL(url).searchParams.get('url')).searchParams.get('list')];
      return title ? Response.json({ title }) : new Response('Bad Request', { status: 400 });
    }
    if (url.startsWith('https://generativelanguage.googleapis.com/')) return gemini.answer(JSON.parse(options.body));
    if (url.endsWith('/chat/completions')) return provider.answer(url, options);
    if (url.startsWith('http://localhost:11434/api/')) return provider.answerLocal(url, options);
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
    ...page, $, gemini, provider, store, tab, allowed, access, injected, asked, showPage, allow: (site) => allowed.add(site),
    /** The feeling of the part that the panel shows as playing, or null. */
    get shown() { return $('now').hidden ? null : $('feeling').textContent; },
    partButton: (feeling) => [...window.document.querySelectorAll('#songs button.part')].find((b) => b.textContent.startsWith(feeling)),
    choose(id, value) { $(id).value = value; $(id).dispatchEvent(new window.Event('change')); },
  };
}
