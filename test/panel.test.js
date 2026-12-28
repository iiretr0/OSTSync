import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { TAB, openPanel } from '../testing/extension-page.js';
import { advance, until } from '../testing/time.js';

const CALM = 'aaaaaaaaaaa';
const FIGHT = 'bbbbbbbbbbb';
const song = (videoId, ...parts) => ({
  videoId, title: videoId, duration: 200, parts: parts.map(([start, end, feeling, energy, canLoop = true]) => ({ start, end, feeling, energy, canLoop })),
});
const songs = {
  [CALM]: song(CALM, [0, 60, 'quiet morning', 2], [60, 90, 'sad goodbye', 4, false], [90, 150, 'warm evening', 3]),
  [FIGHT]: song(FIGHT, [0, 60, 'open battle', 9]),
};
const library = { queue: [CALM, FIGHT], songs, noticeSeen: true };
const saved = { ...library, apiKey: 'key' };
const quiet = { mood: 'peaceful', energy: 2, plays: 'quiet morning' };
const warm = { mood: 'friendly', energy: 3, plays: 'warm evening' };
const fight = { mood: 'violent', energy: 9, plays: 'open battle' };
const CHANGED = 4_000; // longer than fading out, loading and fading in
const COOLDOWN = 15_000;

afterEach(() => mock.timers.reset());

/** The panel, following a manga with these pages, with page 1 in view and its music playing. `from`: what was saved. */
async function startReading(...answers) {
  const { from = saved } = answers[0].from ? answers.shift() : {};
  const panel = await openPanel(from);
  answers.forEach((answer, i) => { panel.gemini.pages[`page-${i + 1}`] = answer; });
  panel.allow('https://img.example/*');
  const turnTo = (number) => panel.showPage(number, { count: answers.length });
  panel.$('read').click();
  await until(() => panel.injected.length, 'the watcher to start');
  turnTo(1);
  await until(() => panel.youtube.heard, 'the music to start');
  await advance(CHANGED);
  return Object.assign(panel, { turnTo });
}

// --- Playback ---

test('opens with the saved songs, ready to read', async () => {
  const { $, youtube, partButton } = await openPanel(saved);
  assert.equal($('read').disabled, false);
  for (const feeling of ['quiet morning', 'sad goodbye', 'warm evening', 'open battle']) assert.ok(partButton(feeling), feeling);
  assert.equal(youtube.heard, null);
});

test('plays the part that is clicked, from its beginning, and shows it', async () => {
  const panel = await openPanel(saved);
  panel.partButton('warm evening').click();
  await advance(CHANGED);
  assert.equal(panel.youtube.heard, CALM);
  assert.equal(panel.youtube.starts.at(-1).time, 90);
  assert.equal(panel.shown, 'warm evening');
  assert.equal(panel.$('song').textContent, CALM);
});

test('repeats a part that can loop', async () => {
  const panel = await openPanel(saved);
  panel.partButton('open battle').click();
  await advance(3 * 60_000);
  assert.ok(panel.youtube.starts.length >= 3);
  assert.ok(panel.youtube.starts.every(({ videoId, time }) => videoId === FIGHT && time === 0));
  assert.equal(panel.shown, 'open battle');
});

test('goes on with a similar part after one that cannot loop', async () => {
  const panel = await openPanel(saved);
  panel.partButton('sad goodbye').click();
  await advance(35_000);
  assert.equal(panel.shown, 'warm evening');
  assert.equal(panel.youtube.heard, CALM);
  assert.equal(panel.youtube.starts.at(-1).time, 90);
});

test('replaces a song that YouTube cannot play, and does not choose it again', async () => {
  const panel = await openPanel(saved);
  panel.youtube.errors[FIGHT] = 150;
  panel.partButton('open battle').click();
  await advance(CHANGED);
  assert.equal(panel.youtube.heard, CALM);
  panel.choose('mode', 'intense');
  await advance(CHANGED);
  assert.deepEqual(panel.youtube.audible, [CALM]);
  assert.notEqual(panel.shown, 'open battle');
});

test('keeps a song after a passing problem, and "Try again" plays it', async () => {
  const panel = await openPanel(saved);
  panel.youtube.errors[FIGHT] = 5;
  panel.partButton('open battle').click();
  await advance(CHANGED);
  assert.equal(panel.youtube.heard, null);
  assert.equal(panel.$('retry').hidden, false);
  panel.youtube.errors = {};
  panel.$('retry').click();
  await advance(CHANGED);
  assert.equal(panel.youtube.heard, FIGHT);
  assert.equal(panel.shown, 'open battle');
});

test('says that the music is paused in the player', async () => {
  const panel = await openPanel(saved);
  panel.partButton('open battle').click();
  await advance(CHANGED);
  assert.equal(panel.$('stateLine').hidden, true);
  panel.youtube.pressPause();
  await advance(1_000);
  assert.equal(panel.$('stateLine').hidden, false);
  assert.match(panel.$('state').textContent, /paused/i);
});

test('changes the volume, and remembers it', async () => {
  const panel = await openPanel({ ...saved, volume: 30 });
  panel.partButton('open battle').click();
  await advance(CHANGED);
  assert.equal(panel.youtube.volume, 30);
  panel.$('volume').value = 55;
  panel.$('volume').dispatchEvent(new panel.window.Event('input'));
  panel.$('volume').dispatchEvent(new panel.window.Event('change'));
  await advance(100);
  assert.equal(panel.youtube.volume, 55);
  assert.equal(panel.store.volume, 55);
});

test('plays the closest part for a mood chosen by hand', async () => {
  const panel = await openPanel(saved);
  panel.choose('mode', 'intense');
  await advance(CHANGED);
  assert.equal(panel.shown, 'open battle');
  panel.choose('mode', 'calm');
  await advance(CHANGED);
  assert.equal(panel.shown, 'quiet morning');
  assert.deepEqual(panel.youtube.audible, [FIGHT, CALM]);
});

test('without a Gemini key, plays something and reads nothing', async () => {
  const panel = await openPanel(library);
  panel.$('read').click();
  await advance(CHANGED);
  assert.ok(panel.youtube.heard);
  assert.deepEqual(panel.gemini.asked, []);
  assert.deepEqual(panel.injected, []);
});

test('adds a playlist to the list once', async () => {
  const panel = await openPanel(saved);
  const list = 'PLabcdefghijkl';
  panel.youtube.playlists[list] = [CALM, 'ccccccccccc'];
  panel.$('link').value = `https://www.youtube.com/playlist?list=${list}`;
  panel.$('load').requestSubmit();
  await advance(2_000);
  assert.deepEqual(panel.store.queue, [CALM, FIGHT, 'ccccccccccc']);
});

test('still shows what is playing after a video is added', async () => {
  const panel = await openPanel(saved);
  panel.partButton('open battle').click();
  await advance(CHANGED);
  panel.$('link').value = 'https://www.youtube.com/watch?v=ccccccccccc';
  panel.$('load').requestSubmit();
  await advance(1_000);
  assert.ok(panel.store.queue.includes('ccccccccccc'));
  assert.equal(panel.youtube.heard, FIGHT);
  assert.equal(panel.shown, 'open battle');
});

// --- Following the pages ---

test('sends nothing before the reader has seen what leaves the browser', async () => {
  const panel = await openPanel({ ...saved, noticeSeen: false });
  panel.$('read').click();
  await advance(1_000);
  assert.deepEqual(panel.injected, []);
  assert.equal(panel.$('agree').hidden, false);
  panel.$('agreed').click();
  await advance(1_000);
  assert.deepEqual(panel.injected, [TAB]);
});

test('reads the page in view with the next ones, and plays its music', async () => {
  const panel = await startReading(quiet, quiet, fight, quiet, quiet);
  assert.deepEqual(panel.gemini.asked, [['page-1', 'page-2', 'page-3', 'page-4']]);
  assert.equal(panel.shown, 'quiet morning');
  assert.equal(panel.youtube.heard, CALM);
});

test('changes the music at once when a page turn brings a very different mood', async () => {
  const panel = await startReading(quiet, fight);
  panel.turnTo(2);
  await advance(CHANGED);
  assert.equal(panel.shown, 'open battle');
  assert.equal(panel.youtube.heard, FIGHT);
  assert.equal(panel.gemini.asked.length, 1, 'the answer was already known');
});

test('waits before a small change, and then makes it without another page turn', async () => {
  const panel = await startReading(quiet, warm);
  panel.turnTo(2);
  await advance(2_000);
  assert.equal(panel.shown, 'quiet morning');
  assert.match(panel.$('state').textContent, /cooling down/i);
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'warm evening');
  assert.equal(panel.youtube.starts.at(-1).time, 90);
});

test('waits as long as the cooldown that was saved', async () => {
  const panel = await startReading({ from: { ...saved, cooldown: 60 } }, quiet, warm);
  assert.equal(panel.$('cooldown').value, '60');
  panel.turnTo(2);
  await advance(45_000);
  assert.equal(panel.shown, 'quiet morning');
  await advance(15_000 + CHANGED);
  assert.equal(panel.shown, 'warm evening');
});

test('a new cooldown counts at once, also for a change that is waiting', async () => {
  const panel = await startReading(quiet, warm);
  panel.turnTo(2);
  await advance(1_000);
  panel.choose('cooldown', '40');
  await advance(25_000);
  assert.equal(panel.shown, 'quiet morning', 'the old cooldown is over, the new one is not');
  panel.choose('cooldown', '0');
  await advance(CHANGED);
  assert.equal(panel.shown, 'warm evening');
  assert.equal(panel.store.cooldown, 0);
});

test('keeps the cooldown when what is typed is not a number', async () => {
  const panel = await openPanel({ ...saved, cooldown: 30 });
  panel.choose('cooldown', '');
  await advance(100);
  assert.equal(panel.$('cooldown').value, '30');
  assert.equal(panel.store.cooldown, 30);
});

test('forgets a planned change when the reader turns back first', async () => {
  const panel = await startReading(quiet, warm);
  panel.turnTo(2);
  await advance(2_000);
  panel.turnTo(1);
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'quiet morning');
  assert.equal(panel.youtube.starts.length, 1);
});

test('keeps the music through pages with the same mood', async () => {
  const panel = await startReading(quiet, quiet, quiet);
  for (const page of [2, 3]) {
    panel.turnTo(page);
    await advance(COOLDOWN);
  }
  assert.equal(panel.youtube.starts.length, 1, 'it did not start again');
  assert.equal(panel.youtube.heard, CALM);
});

test('ends on the page where the reader stops after quick turns', async () => {
  const panel = await startReading(quiet, fight, quiet, fight);
  for (const page of [2, 3, 4]) {
    panel.turnTo(page);
    await advance(200);
  }
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'open battle');
  assert.equal(panel.youtube.heard, FIGHT);
  assert.equal(panel.gemini.asked.length, 1);
});

test('never takes the picture of one page for another when the reader turns just then', async () => {
  const panel = await startReading(quiet, quiet, quiet, quiet, fight, warm);
  panel.allowed.clear(); // so that pages are read from the screen
  panel.turnTo(5);
  panel.showPage(6, { count: 6, reported: false });
  await advance(10_000);
  assert.ok(!panel.gemini.asked.flat().includes('page-5'));
  assert.equal(panel.gemini.asked.at(-1)[0], 'page-6');
  panel.turnTo(5);
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'open battle', 'page 5 did not get the mood of page 6');
});

test('throws away a picture when the page turns while it is taken', async () => {
  const panel = await startReading(quiet, quiet, quiet, quiet, quiet, quiet, quiet, quiet, fight, quiet);
  const take = panel.chrome.tabs.captureVisibleTab;
  let taken = 0;
  panel.chrome.tabs.captureVisibleTab = async () => {
    if (!taken++) panel.showPage(9, { count: 10, reported: false });
    return take();
  };
  panel.turnTo(6); // jumped over pages that are not known yet
  await advance(COOLDOWN + CHANGED);
  assert.ok(taken > 1);
  assert.equal(panel.gemini.asked[1][0], 'page-9');
  assert.equal(panel.shown, 'open battle');
});

test('does not photograph what is below the chapter, and reads the page when the reader is back', async () => {
  const panel = await startReading(quiet, quiet, quiet, quiet, fight);
  panel.allowed.clear();
  panel.turnTo(5);
  panel.showPage(6, { count: 5, reported: false }); // the comments
  await advance(10_000);
  assert.equal(panel.gemini.asked.length, 1);
  panel.turnTo(5);
  await advance(CHANGED + 6_000);
  assert.deepEqual(panel.gemini.asked[1], ['page-5']);
  assert.equal(panel.shown, 'open battle');
});

test('does not ask again about a page that is reported again', async () => {
  const panel = await startReading(quiet, fight);
  for (let i = 0; i < 3; i++) { panel.turnTo(1); await advance(6_000); }
  assert.equal(panel.gemini.asked.length, 1);
  assert.equal(panel.youtube.starts.length, 1);
});

test('ignores pages in other tabs', async () => {
  const panel = await startReading(quiet, fight);
  panel.showPage(2, { tabId: TAB + 1 });
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'quiet morning');
});

test('watches the next chapter when the tab has loaded it, and only that tab', async () => {
  const panel = await startReading(quiet);
  const before = panel.injected.length;
  panel.chrome.tabs.onUpdated.emit(TAB + 1, { status: 'loading' }, {});
  panel.chrome.tabs.onUpdated.emit(TAB + 1, { status: 'complete' }, {});
  panel.chrome.tabs.onUpdated.emit(TAB, { title: 'Chapter 2' }, {});
  await advance(500);
  assert.equal(panel.injected.length, before);
  panel.chrome.tabs.onUpdated.emit(TAB, { status: 'loading' }, {}); // its ads may take long to load
  await advance(500);
  assert.deepEqual(panel.injected.slice(before), [TAB]);
  panel.chrome.tabs.onUpdated.emit(TAB, { status: 'complete' }, {});
  await advance(500);
  assert.deepEqual(panel.injected.slice(before), [TAB, TAB]);
  assert.equal(panel.youtube.heard, CALM, 'the music goes on between chapters');
});

test('the music goes on when the limit of Gemini is reached', async () => {
  const panel = await startReading(quiet);
  panel.gemini.limited = true;
  panel.gemini.pages['page-2'] = fight;
  panel.showPage(2);
  await advance(COOLDOWN);
  assert.equal(panel.youtube.heard, CALM);
  assert.match(panel.$('usage').textContent, /limit/);
});

test('sends no pages while the music is kept, and follows again after', async () => {
  const panel = await startReading(quiet);
  panel.gemini.pages['page-2'] = fight;
  panel.choose('mode', 'keep');
  panel.showPage(2);
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.gemini.asked.length, 1);
  assert.equal(panel.shown, 'quiet morning');
  panel.choose('mode', 'follow');
  await advance(COOLDOWN + CHANGED);
  assert.deepEqual(panel.gemini.asked.at(-1), ['page-2']);
  assert.equal(panel.shown, 'open battle');
});

for (const [how, stop] of [
  ['the button is pressed', (panel) => panel.$('read').click()],
  ['the manga tab is closed', (panel) => panel.chrome.tabs.onRemoved.emit(TAB, {})],
]) {
  test(`stops the music and the reading when ${how}`, async () => {
    const panel = await startReading(quiet, fight);
    stop(panel);
    await advance(CHANGED);
    assert.equal(panel.youtube.heard, null);
    assert.equal(panel.shown, null);
    panel.turnTo(2); // a late report
    await advance(COOLDOWN + CHANGED);
    assert.equal(panel.youtube.heard, null);
    assert.equal(panel.gemini.asked.length, 1);
  });
}

// --- Other AI providers ---

const AI = 'https://ai.example/v1';
const readers = (provider, config) => ({ provider, configs: { [provider]: { baseUrl: AI, model: 'sees', apiKey: 'other-key', ...config } } });
const withProvider = { ...library, readers: readers('custom'), agreed: ['ai.example'] }; // and no Gemini key

async function fillReader(panel, provider, values) {
  panel.choose('provider', provider);
  for (const [id, value] of Object.entries(values)) panel.$(id).value = value;
  panel.$('readerForm').requestSubmit();
  await advance(1_000);
}

test('imported songs and another provider need no Gemini key', async () => {
  const panel = await startReading({ from: withProvider }, quiet, fight);
  assert.deepEqual(panel.provider.asked, [{ url: `${AI}/chat/completions`, key: 'Bearer other-key', model: 'sees', names: ['page-1', 'page-2'] }]);
  assert.deepEqual(panel.gemini.asked, []);
  assert.equal(panel.shown, 'quiet morning');
  assert.match(panel.$('usage').textContent, /^1 request to ai\.example/);
  panel.turnTo(2);
  await advance(COOLDOWN + CHANGED);
  assert.equal(panel.shown, 'open battle');
});

test('a provider is used after its test, and asks for agreement of its own', async () => {
  const panel = await openPanel(saved);
  await fillReader(panel, 'custom', { address: `${AI}/chat/completions/`, model: 'sees', readerKey: 'other-key' });
  assert.equal(panel.provider.tested, 1);
  assert.deepEqual(panel.store.readers, readers('custom'));
  assert.ok(panel.allowed.has('https://ai.example/*'));
  assert.match(panel.$('readerNow').textContent, /ai\.example, with sees/);
  assert.equal(panel.$('readerKey').value, '');
  assert.doesNotMatch(panel.$('sites').textContent, /ai\.example/, 'it is not a manga site');
  panel.$('read').click();
  await advance(1_000);
  assert.deepEqual(panel.injected, []);
  assert.equal(panel.$('agree').hidden, false);
  assert.match(panel.$('privacy').textContent, /go to ai\.example/);
  panel.$('agreed').click();
  await advance(1_000);
  assert.deepEqual(panel.injected, [TAB]);
  assert.equal(panel.$('readerFields').disabled, true, 'the provider stays the same while reading');
});

test('refuses a provider that cannot be used, and changes nothing', async () => {
  const good = { address: AI, model: 'blind', readerKey: 'other-key' };
  for (const [values, problem, setUp = () => {}] of [
    [good, /cannot see pictures/, (panel) => { panel.provider.seesImages = false; }],
    [good, /Without access to ai\.example/, (panel) => { panel.access.granted = false; }],
    [{ ...good, address: 'http://ai.example/v1' }, /https/],
    [{ ...good, model: ' ' }, /name of a model/],
  ]) {
    const panel = await openPanel(saved);
    setUp(panel);
    await fillReader(panel, 'custom', values);
    assert.match(panel.$('readerProblem').textContent, problem);
    assert.equal(panel.store.readers, undefined);
    assert.match(panel.$('readerNow').textContent, /Gemini/);
    assert.equal(panel.$('read').disabled, false);
  }
});

test('a known provider needs a key, and has an address and a model filled in', async () => {
  const panel = await openPanel(saved);
  await fillReader(panel, 'openai', {});
  assert.match(panel.$('readerProblem').textContent, /API key/);
  assert.equal(panel.$('addressField').hidden, true);
  await fillReader(panel, 'openai', { readerKey: 'k' });
  assert.equal(panel.store.readers.configs.openai.baseUrl, 'https://api.openai.com/v1');
  assert.ok(panel.store.readers.configs.openai.model);
});

test('never sends a saved key to a new address', async () => {
  const panel = await openPanel(withProvider);
  await fillReader(panel, 'custom', { model: 'sees too' });
  assert.equal(panel.store.readers.configs.custom.apiKey, 'other-key');
  await fillReader(panel, 'custom', { address: 'https://elsewhere.example/v1' });
  assert.equal(panel.store.readers.configs.custom.apiKey, '');
});

test('goes back to Gemini, and forgets a provider with its key and access', async () => {
  const panel = await openPanel({ ...withProvider, apiKey: 'key' });
  panel.allow('https://ai.example/*');
  panel.choose('provider', 'gemini');
  await advance(100);
  assert.equal(panel.store.readers.provider, 'gemini');
  assert.match(panel.$('readerNow').textContent, /Gemini/);
  panel.choose('provider', 'custom');
  panel.$('forgetReader').click();
  await advance(100);
  assert.deepEqual(panel.store.readers.configs, {});
  assert.ok(!panel.allowed.has('https://ai.example/*'));
});

test('sends a provider no more pictures than it takes, starting with the page in view', async () => {
  const from = { ...library, readers: readers('groq'), agreed: ['ai.example'] };
  const panel = await startReading({ from }, quiet, quiet, quiet, quiet);
  panel.turnTo(3);
  await advance(COOLDOWN);
  assert.deepEqual(panel.provider.asked.map(({ names }) => names), [['page-1', 'page-2', 'page-3'], ['page-4']]);
});

test('at the limit of another provider the music goes on, and nothing goes to Gemini', async () => {
  const panel = await startReading({ from: { ...withProvider, apiKey: 'key', readers: readers('custom', { model: 'limited' }) } }, quiet);
  panel.provider.limited = true;
  panel.gemini.pages['page-2'] = fight;
  panel.showPage(2);
  await advance(COOLDOWN);
  assert.equal(panel.youtube.heard, CALM);
  assert.match(panel.$('usage').textContent, /ai\.example’s limit is reached/);
  assert.deepEqual(panel.gemini.asked, []);
});
