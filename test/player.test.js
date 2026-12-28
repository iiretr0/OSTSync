import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { Player } from '../extension/player.js';
import { openExtensionPage } from '../testing/extension-page.js';
import { advance, until } from '../testing/time.js';

const option = (videoId, start, end = start + 30) => ({ videoId, title: videoId, part: { start, end, feeling: 'calm', energy: 3, canLoop: true } });
const FADE = 2_600; // a little more than one fade

afterEach(() => mock.timers.reset());

async function openPlayer() {
  const page = openExtensionPage();
  const player = new Player();
  const states = [];
  const ended = [];
  player.onState = (state) => states.push(state);
  player.onEnd = (part) => ended.push(part);
  const opening = player.open(page.window.document.body);
  await advance(500);
  await opening;
  return { ...page, player, states, ended };
}

/** Plays a part and waits until it has faded in. */
async function playing(player, part) {
  let result;
  player.play(part).then((value) => { result = value; });
  await until(() => result !== undefined, 'the part to fade in');
  assert.equal(result, true);
}

test('opens the YouTube player, with the Referer that YouTube asks for', async () => {
  const { player, window, rules } = await openPlayer();
  assert.equal(player.ready, true);
  assert.match(window.document.querySelector('iframe').src, /^https:\/\/www\.youtube\.com\/embed\//);
  const headers = [...rules.values()].flatMap((rule) => rule.action.requestHeaders);
  assert.ok(headers.some(({ header, value }) => header === 'referer' && value.includes('testextension')));
});

test('says so when YouTube does not load', async () => {
  const { window, youtube } = openExtensionPage();
  youtube.online = false;
  const failed = assert.rejects(new Player().open(window.document.body), /did not load/);
  await advance(30_000);
  await failed;
});

test('ignores messages that do not come from the YouTube frame', async () => {
  const { player, youtube, window } = await openPlayer();
  await playing(player, option('song-a', 0));
  const lie = { event: 'infoDelivery', info: { playerState: 2 } };
  youtube.send(lie, { origin: 'https://evil.example' });
  youtube.send(lie, { source: window });
  assert.equal(player.playing, true);
});

test('starts a part at its beginning, silent, and fades to the chosen volume', async () => {
  const { player, youtube, states } = await openPlayer();
  player.setVolume(40);
  const result = player.play(option('song-a', 60));
  await until(() => youtube.playing, 'the song to start');
  assert.deepEqual(youtube.starts, [{ videoId: 'song-a', time: 60, volume: 0 }]);
  const volumes = [];
  for (let i = 0; i < 30; i++) { await advance(100); volumes.push(youtube.volume); }
  assert.equal(await result, true);
  assert.deepEqual(volumes, volumes.toSorted((a, b) => a - b), 'the volume only goes up');
  assert.ok(volumes.some((volume) => volume > 0 && volume < 40), 'it goes up in steps');
  assert.equal(youtube.volume, 40);
  assert.equal(states.at(-1), 'playing');
});

test('fades out before it changes to another song', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  const result = player.play(option('song-b', 30));
  let last;
  await until(() => { if (youtube.videoId === 'song-a') last = youtube.volume; return youtube.videoId === 'song-b'; }, 'the next song');
  assert.equal(last, 0);
  await advance(3 * FADE);
  assert.equal(await result, true);
  assert.equal(youtube.heard, 'song-b');
  assert.equal(youtube.starts.at(-1).time, 30);
});

test('fades slowly and evenly to the ear when the song changes', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  const result = player.play(option('song-b', 0));
  const out = [];
  while (youtube.videoId === 'song-a') { out.push(youtube.volume); await advance(50); }
  assert.ok(out.length * 50 >= 1_900, `fades out in ${out.length * 50} ms`);
  const half = out[Math.floor(out.length / 2)];
  assert.ok(half > 70 * 0.15 && half < 70 * 0.35, `a quarter of the volume sounds like half: ${half}`);
  const drops = out.slice(1).map((volume, i) => out[i] - volume);
  assert.ok(Math.max(...drops) <= 5, `no step is heard: ${out}`);
  await until(() => youtube.playing, 'the next song');
  const began = Date.now();
  await until(() => youtube.volume === 70, 'the full volume');
  assert.ok(Date.now() - began >= 2_000);
  await advance(500);
  assert.equal(await result, true);
});

test('a short part is not all fades, and still ends in time', async () => {
  const { player, youtube, ended } = await openPlayer();
  await playing(player, option('song-a', 10, 13));
  assert.ok(youtube.time < 11.8, `full volume at ${youtube.time}s`);
  await until(() => ended.length, 'the end of the part');
  assert.ok(youtube.time < 12.2, `told at ${youtube.time}s`);
});

test('a song taken over near the end of its part still ends in time', async () => {
  const { player, youtube, ended } = await openPlayer();
  const result = player.play(option('song-a', 0, 30), 28);
  await until(() => ended.length, 'the end of the part');
  assert.equal(await result, true);
  assert.ok(youtube.time < 30, `told at ${youtube.time}s`);
});

test('choosing again during a fade goes on with it, and does not start it over', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  const first = player.play(option('song-b', 0));
  await advance(1_000);
  const before = youtube.volume;
  const second = player.play(option('song-c', 0));
  const began = Date.now();
  await until(() => { assert.ok(youtube.volume <= before); return youtube.videoId === 'song-c'; }, 'the second choice');
  assert.ok(Date.now() - began < 1_300, `after ${Date.now() - began} ms`);
  await advance(2 * FADE);
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
});

test('moves to another part of the same song', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  await playing(player, option('song-a', 120));
  assert.equal(youtube.heard, 'song-a');
  assert.ok(youtube.time >= 120 && youtube.time < 125);
});

test('only the last of several quick choices is heard', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  const first = player.play(option('song-b', 0));
  await advance(200); // still fading out
  const second = player.play(option('song-c', 0));
  await until(() => youtube.videoId === 'song-c', 'the second choice to load');
  const third = player.play(option('song-d', 0)); // the second one is still loading
  await advance(3 * FADE);
  assert.deepEqual(await Promise.all([first, second, third]), [false, false, true]);
  assert.equal(youtube.heard, 'song-d');
  assert.deepEqual(youtube.audible, ['song-a', 'song-d']);
});

test('tells once that a part is ending, before the next part of the song begins', async () => {
  const { player, youtube, ended } = await openPlayer();
  const part = option('song-a', 10, 30);
  await playing(player, part);
  await advance(10_000);
  assert.deepEqual(ended, []);
  await until(() => ended.length, 'the end of the part');
  assert.ok(youtube.time > 25 && youtube.time < 30, `told at ${youtube.time}s`);
  await advance(5_000);
  assert.deepEqual(ended, [part]);
});

test('notices the end when the song itself ends', async () => {
  const { player, youtube, ended } = await openPlayer();
  youtube.duration = 20;
  await playing(player, option('song-a', 0, 25)); // the saved end is later than the real one
  await advance(25_000);
  assert.equal(ended.length, 1);
  await playing(player, option('song-a', 0, 25)); // and it can play again
  assert.equal(youtube.heard, 'song-a');
});

test('stays silent through a long ad, tells that it waits, and then plays', async () => {
  const { player, youtube, states } = await openPlayer();
  youtube.loadingMs = 45_000;
  const result = player.play(option('song-a', 0));
  await advance(5_000);
  assert.equal(player.state, 'waiting');
  assert.equal(youtube.volume, 0);
  await advance(30_000);
  assert.equal(player.state, 'stalled');
  await advance(15_000);
  assert.equal(await result, true);
  assert.equal(youtube.heard, 'song-a');
  assert.equal(states.at(-1), 'playing');
});

test('gives up on a song that never starts, but does not call it unplayable', async () => {
  const { player, youtube } = await openPlayer();
  youtube.loadingMs = 1e9;
  const failed = assert.rejects(player.play(option('song-a', 0)), /did not start/);
  await advance(125_000);
  await failed;
  assert.equal(player.unplayable, false);
  assert.equal(player.state, 'stalled');
});

test('tells apart songs that can never play and passing problems, and recovers from both', async () => {
  const { player, youtube } = await openPlayer();
  youtube.errors = { removed: 100, private: 101, blocked: 150, hiccup: 5 };
  for (const [videoId, unplayable] of [['removed', true], ['private', true], ['blocked', true], ['hiccup', false]]) {
    const failed = assert.rejects(player.play(option(videoId, 0)));
    await advance(2_000);
    await failed;
    assert.equal(player.unplayable, unplayable, videoId);
  }
  await playing(player, option('song-a', 0));
  assert.equal(youtube.heard, 'song-a');
  assert.equal(player.unplayable, false);
});

test('notices a pause in the video, and that it goes on', async () => {
  const { player, youtube, ended } = await openPlayer();
  await playing(player, option('song-a', 0));
  youtube.pressPause();
  await advance(60_000);
  assert.equal(player.state, 'paused');
  assert.deepEqual(ended, []);
  youtube.pressPlay();
  await advance(500);
  assert.equal(player.state, 'playing');
});

test('notices a song that stands still', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  youtube.frozen = true;
  await advance(5_000);
  assert.equal(player.state, 'waiting');
  await advance(30_000);
  assert.equal(player.state, 'stalled');
  youtube.frozen = false;
  await advance(1_000);
  assert.equal(player.state, 'playing');
});

test('stops with a fade, and the part does not end later', async () => {
  const { player, youtube, ended } = await openPlayer();
  await playing(player, option('song-a', 0));
  const stopped = player.stop();
  await advance(300);
  assert.ok(youtube.playing && youtube.volume > 0 && youtube.volume < 70);
  await advance(FADE);
  await stopped;
  assert.equal(youtube.heard, null);
  assert.equal(player.state, 'idle');
  await advance(60_000);
  assert.deepEqual(ended, []);
});

test('a song that is still loading does not start after a stop', async () => {
  const { player, youtube } = await openPlayer();
  youtube.loadingMs = 5_000;
  const result = player.play(option('song-a', 0));
  await advance(1_000);
  await player.stop();
  await advance(10_000);
  assert.equal(await result, false);
  assert.equal(youtube.heard, null);
});

test('changes the volume while a part plays, and keeps it for the next', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  player.setVolume(25);
  assert.equal(youtube.volume, 25);
  await playing(player, option('song-b', 0));
  assert.equal(youtube.volume, 25);
});

test('changes the volume during a fade', async () => {
  const { player, youtube } = await openPlayer();
  const result = player.play(option('song-a', 0));
  await until(() => youtube.volume > 0 && youtube.playing, 'the fade to start');
  player.setVolume(10);
  await advance(3 * FADE);
  await result;
  assert.equal(youtube.volume, 10);
});

test('keeps a volume that is chosen at any moment of a fade', async () => {
  for (let moment = 0; moment <= FADE; moment += 50) {
    const { player, youtube } = await openPlayer();
    const result = player.play(option('song-a', 0));
    await until(() => youtube.playing, 'the song to start');
    await advance(moment);
    player.setVolume(10);
    await advance(3 * FADE);
    await result;
    assert.equal(youtube.volume, 10, `after ${moment} ms`);
    mock.timers.reset();
  }
});

test('stays silent while fading out, also when the volume is changed', async () => {
  const { player, youtube } = await openPlayer();
  await playing(player, option('song-a', 0));
  const stopped = player.stop();
  await advance(200);
  const before = youtube.volume;
  player.setVolume(100);
  await advance(100);
  assert.ok(youtube.volume < before);
  await advance(FADE);
  await stopped;
  assert.equal(youtube.heard, null);
});

test('reads a playlist, and says when there is none', async () => {
  const { player, youtube } = await openPlayer();
  youtube.playlists.PL1 = ['song-a', 'song-b'];
  const list = player.readPlaylist('PL1');
  await advance(1_000);
  assert.deepEqual(await list, ['song-a', 'song-b']);
  const failed = assert.rejects(player.readPlaylist('PL2'), /empty, private or not found/);
  await advance(25_000);
  await failed;
});

test('learns the length and title of a song without playing it', async () => {
  const { player, youtube } = await openPlayer();
  youtube.duration = 123;
  const details = player.inspect('song-a');
  await advance(1_000);
  assert.deepEqual(await details, { duration: 123, title: 'Title of song-a' });
  assert.deepEqual(youtube.starts, []);
});
