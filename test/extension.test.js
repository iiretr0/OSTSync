import assert from 'node:assert/strict';
import test from 'node:test';
import { afterEnd, listOptions, shouldSwitch } from '../extension/lib/director.js';
import { readPage } from '../extension/lib/gemini.js';
import { importSongs, parsePlaylistId } from '../extension/lib/parts.js';

const part = (start, energy, canLoop = true) => ({ start, end: start + 30, feeling: 'calm', energy, canLoop });
const songs = [
  { videoId: 'aaaaaaaaaaa', title: 'A', duration: 100, parts: [part(0, 2), part(30, 5, false), part(60, 9)] },
  { videoId: 'bbbbbbbbbbb', title: 'B', duration: 100, parts: [part(0, 5)] },
];
const options = listOptions(songs);

test('reads playlist links', () => {
  assert.equal(parsePlaylistId('https://www.youtube.com/playlist?list=PLabcdefghijkl'), 'PLabcdefghijkl');
  for (const bad of ['PLabcdefghijkl', 'https://evil.com/?list=PLabcdefghijkl', 'https://youtube.com/watch?v=aaaaaaaaaaa', 'https://youtube.com/watch?v=aaaaaaaaaaa&list=RDaaaaaaaaaaa']) {
    assert.equal(parsePlaylistId(bad), null);
  }
});

test('does not change music too often', () => {
  assert.equal(shouldSwitch(null, options[0], 0), true);
  assert.equal(shouldSwitch(options[0], options[0], 99), false);
  assert.equal(shouldSwitch(options[0], options[1], 5), false);
  assert.equal(shouldSwitch(options[0], options[1], 20), true);
  assert.equal(shouldSwitch(options[0], options[2], 1), true);
});

test('follows a part that cannot loop with the closest one that can', () => {
  assert.equal(afterEnd(options[1], options), options[3]);
  assert.equal(afterEnd(options[1], [options[1]]), options[1]);
});

test('imports exported songs and refuses broken ones', () => {
  assert.equal(importSongs(JSON.stringify(songs)).length, 2);
  assert.equal(importSongs(JSON.stringify(songs[0]))[0].title, 'A');
  assert.throws(() => importSongs(JSON.stringify({ ...songs[0], duration: 50 })), /part 2 is not valid/);
});

test('refuses a music choice that does not exist', async () => {
  const answer = (choice) => async () => Response.json({ status: 'completed', steps: [
    { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ mood: 'tense', energy: 7, choice }) }] }] });
  assert.equal((await readPage({ image: 'x', options, apiKey: 'k', fetchImpl: answer(2) })).choice, 2);
  await assert.rejects(readPage({ image: 'x', options, apiKey: 'k', fetchImpl: answer(9) }), /does not exist/);
});
