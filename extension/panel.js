import { afterEnd, listOptions, sameOption, shouldSwitch } from './lib/director.js';
import { analyzeWithGemini, readPage } from './lib/gemini.js';
import { importSongs, parsePlaylistId, parseVideoId, validateParts } from './lib/parts.js';
import { Player } from './player.js';

const $ = (id) => document.getElementById(id);
const PAGE_GAP_MS = 5_000; // at most one page request per 5 seconds
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const waitText = (s) => (s >= 3600 ? `about ${Math.ceil(s / 3600)} hours` : `about ${Math.ceil(s / 60)} minutes`);
const say = (text) => { $('status').textContent = text; };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const player = new Player();
let apiKey = '';
let queue = [];  // video IDs in playlist order
let songs = {};  // video ID -> { title, duration, parts, skipped, error }
let analyzing = false;
let reading = null; // { tabId, windowId, cache, pending, busy, mood }
let current = null; // the option chosen last
let since = 0;

const save = () => chrome.storage.local.set({ queue, songs });
const ready = () => queue.map((id) => songs[id]).filter((song) => song?.parts);
const unfinished = () => queue.filter((id) => !songs[id]?.parts && !songs[id]?.skipped);

function render() {
  const left = unfinished().length;
  $('analyze').textContent = analyzing ? 'Stop analyzing' : `Analyze songs (${left})`;
  $('analyze').disabled = !player.ready || !!reading || (!analyzing && !left);
  $('read').textContent = reading ? 'Stop reading' : 'Start reading';
  $('read').disabled = !player.ready || analyzing || (!reading && !ready().length);
  $('load').querySelector('button').disabled = !player.ready || analyzing || !!reading;
  $('clear').disabled = $('import').disabled = analyzing || !!reading;
  $('songs').replaceChildren(...queue.map((id) => {
    const song = songs[id] ?? {};
    const li = document.createElement('li');
    li.append(song.title ?? id);
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = song.skipped ? `Skipped: ${song.skipped}` : song.error ? `Failed: ${song.error}`
      : song.parts ? '' : song.progress ?? 'Not analyzed yet';
    li.append(note);
    for (const part of song.parts ?? []) {
      const option = { videoId: id, title: song.title ?? id, part };
      const row = document.createElement('div');
      row.className = sameOption(option, current) ? 'part active' : 'part';
      const text = document.createElement('span');
      text.textContent = `${clock(part.start)}–${clock(part.end)} ${part.feeling} (${part.energy}/10${part.canLoop ? ', loops' : ''})`;
      const button = Object.assign(document.createElement('button'), { textContent: 'Play', disabled: analyzing });
      button.onclick = () => playOption(option);
      row.append(text, button);
      li.append(row);
    }
    return li;
  }));
}

async function playOption(option) {
  current = option;
  since = Date.now();
  render();
  say('Waiting for YouTube (loading or an ad)…');
  try {
    if (await player.play(option)) {
      since = Date.now();
      say(`Playing “${option.title}” from ${clock(option.part.start)}${reading?.mood ? `. Page: ${reading.mood}` : ''}`);
    }
  } catch (error) {
    say(`“${option.title}”: ${error.message}.`);
    if (current === option) current = null; // nothing is playing, so the next page may choose again
    if (player.unplayable && songs[option.videoId]) { // unplayable, so do not choose it again
      songs[option.videoId] = { ...songs[option.videoId], parts: undefined, skipped: error.message };
      await save();
    }
    render();
  }
}
player.onEnd = (option) => playOption(option.part.canLoop ? option : afterEnd(option, listOptions(ready())));

// --- Songs ---

$('load').onsubmit = async (event) => {
  event.preventDefault();
  const link = $('link').value;
  const list = parsePlaylistId(link);
  const video = parseVideoId(link);
  if (!list && !video) return say('That is not a YouTube playlist or video link.');
  current = null;
  try {
    say('Reading the playlist…');
    const ids = list ? await player.readPlaylist(list) : [video];
    queue = [...new Set([...queue, ...ids])];
    $('link').value = '';
    await save();
    say(`${ids.length} song${ids.length === 1 ? '' : 's'} added. Next: Analyze songs.`);
  } catch (error) { say(error.message); }
  render();
};

$('analyze').onclick = async () => {
  if (analyzing) { analyzing = false; return say('Stopping after this song…'); }
  if (!apiKey) { $('settings').open = true; return say('Add your Gemini key first.'); }
  analyzing = true;
  current = null;
  let limited = false;
  let message = 'All songs are done. Open a manga page and press Start reading.';
  for (const id of unfinished()) {
    if (!analyzing) { message = 'Stopped. Finished songs are saved.'; break; }
    const update = (values) => { songs[id] = { ...songs[id], videoId: id, error: undefined, progress: undefined, ...values }; render(); };
    update({ progress: 'Reading its length…' });
    say(`Analyzing. ${unfinished().length} left.`);
    let details;
    try {
      details = await player.inspect(id);
    } catch (error) {
      update(player.unplayable ? { skipped: error.message } : { error: error.message });
      await save();
      continue;
    }
    try {
      update({ ...details, progress: 'Starting…' });
      const request = () => analyzeWithGemini({
        videoId: id, duration: details.duration, apiKey, onProgress: (text) => update({ progress: `${text}…` }),
      });
      const { rawParts, usage, model } = await request().catch(async (error) => {
        if (!(error.retryAfter <= 90)) throw error;
        update({ progress: `Free limit reached. Continuing in ${error.retryAfter}s…` });
        await wait(error.retryAfter * 1000);
        return request();
      });
      update({ ...validateParts(rawParts, details.duration), model, usage });
    } catch (error) {
      update({ error: error.message });
      if (error.limited) { limited = true; message = `Gemini's free limits are used up. Finished songs are saved. Press Analyze songs again in ${waitText(error.retryAfter)}.`; }
    }
    await save();
    if (limited) break;
  }
  analyzing = false;
  const failed = queue.filter((id) => songs[id]?.error).length;
  say(failed && message.startsWith('All') ? `Finished, but ${failed} failed. Press Analyze songs to retry.` : message);
  render();
};

$('export').onclick = () => {
  const blob = new Blob([JSON.stringify(ready(), null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'manga-music-songs.json' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('import').onclick = () => $('files').click();
$('files').onchange = async () => {
  try {
    const imported = (await Promise.all([...$('files').files].map(async (file) => importSongs(await file.text())))).flat();
    for (const song of imported) songs[song.videoId] = song;
    queue = [...new Set([...queue, ...imported.map((song) => song.videoId)])];
    await save();
    say(`Imported ${imported.length} song${imported.length === 1 ? '' : 's'}.`);
  } catch (error) { say(`Import failed: ${error.message}`); }
  $('files').value = '';
  render();
};
$('clear').onclick = async () => { queue = []; await player.stop(); current = null; await save(); say('List cleared. Saved analyses are kept.'); render(); };

// --- Reading ---

const inject = (tabId) => chrome.scripting.executeScript({ target: { tabId }, files: ['watcher.js'] });

$('read').onclick = async () => {
  if (reading) return stopReading('Stopped.');
  if (!apiKey) { $('settings').open = true; return say('Add your Gemini key first.'); }
  // Needed to see the page and to follow the reader across chapters. Must come first, while the click counts.
  if (!(await chrome.permissions.request({ origins: ['<all_urls>'] }))) return say('Chrome needs that permission to see the manga page.');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  reading = { tabId: tab.id, windowId: tab.windowId, cache: new Map(), pending: null, busy: false, mood: '' };
  render();
  say('Looking for a manga page…');
  try { await inject(tab.id); } catch { stopReading('Chrome does not allow this page. Open a manga page and try again.'); }
};

async function stopReading(message) {
  const { tabId } = reading;
  reading = null;
  current = null;
  render();
  say(message);
  chrome.scripting.executeScript({ target: { tabId }, func: () => window.mangaMusicStop?.() }).catch(() => {});
  await player.stop();
}

chrome.tabs.onUpdated.addListener((tabId, change) => { // next chapter
  if (tabId === reading?.tabId && change.status === 'complete') inject(tabId).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => { if (tabId === reading?.tabId) stopReading('The manga tab was closed.'); });
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type !== 'page' || !reading || sender.tab?.id !== reading.tabId) return;
  reading.pending = message.page; // only the newest page matters
  handlePages(reading);
});

async function capture({ windowId, tabId }, page) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) return null; // never photograph another tab
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 });
  if (!(await chrome.tabs.get(tabId)).active) return null;
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const scale = bitmap.width / page.viewWidth;
  const shrink = Math.min(1, 768 / (Math.max(page.width, page.height) * scale));
  const canvas = new OffscreenCanvas(Math.round(page.width * scale * shrink), Math.round(page.height * scale * shrink));
  canvas.getContext('2d').drawImage(bitmap, page.x * scale, page.y * scale, page.width * scale, page.height * scale, 0, 0, canvas.width, canvas.height);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

async function handlePages(session) {
  if (session.busy) return;
  session.busy = true;
  while (session.pending && session === reading) {
    const page = session.pending;
    session.pending = null;
    try {
      const options = listOptions(ready());
      if (!options.length) { stopReading('No playable songs are left.'); break; }
      let result = session.cache.get(page.key);
      if (!result) {
        await wait(Math.max(0, (session.nextRequest ?? 0) - Date.now()));
        if (session !== reading) break;
        if (session.pending) continue; // the reader already moved on
        const image = await capture(session, page);
        if (!image) continue;
        session.nextRequest = Date.now() + PAGE_GAP_MS;
        const answer = await readPage({
          image, options, apiKey, previousMood: session.mood,
          currentIndex: options.findIndex((option) => sameOption(option, current)),
        });
        result = { mood: answer.mood, option: options[answer.choice] };
        session.cache.set(page.key, result);
      }
      if (session !== reading) break;
      session.mood = result.mood;
      if (shouldSwitch(current, result.option, (Date.now() - since) / 1000)) playOption(result.option);
      else say(`Page: ${result.mood}. Keeping the music.`);
    } catch (error) {
      if (session === reading) say(`${error.message} The music stays as it is.`);
      if (error.limited) session.nextRequest = Date.now() + Math.min(error.retryAfter, 600) * 1000;
    }
  }
  session.busy = false;
}

// --- Start ---

$('volume').oninput = () => { player.setVolume(Number($('volume').value)); chrome.storage.local.set({ volume: player.volume }); };
$('keyForm').onsubmit = async (event) => {
  event.preventDefault();
  apiKey = $('key').value.trim();
  await chrome.storage.local.set({ apiKey });
  $('key').value = '';
  $('settings').open = !apiKey;
  say(apiKey ? 'Key saved.' : 'Key removed.');
};

await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }); // keep the key away from web pages
({ apiKey = '', queue = [], songs = {} } = await chrome.storage.local.get(['apiKey', 'queue', 'songs']));
const { volume = 70 } = await chrome.storage.local.get('volume');
$('volume').value = player.volume = player.level = volume;
for (const song of Object.values(songs)) delete song.progress; // left over from an interruption
$('settings').open = !apiKey;
render();
try {
  await player.open($('player'));
  say(ready().length ? 'Ready. Open a manga page and press Start reading.' : 'Ready. Add a YouTube playlist to begin.');
} catch (error) { say(error.message); }
render();
