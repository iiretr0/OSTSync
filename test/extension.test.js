import assert from 'node:assert/strict';
import test from 'node:test';
import { imageSites, siteName, sitePattern } from '../extension/lib/access.js';
import { afterEnd, closestPart, cooldownLeft, listOptions, pagesToRead, playableChoice, readCooldown, shouldSwitch } from '../extension/lib/director.js';
import { readPages } from '../extension/lib/gemini.js';
import { packState, resumeTime } from '../extension/lib/handover.js';
import { checkEdits, countSaved, findRoom, importSongs, isOld, isPlayable, middleOf, parsePlaylistId, sizeText, splitDraft, splitProblem, timeText } from '../extension/lib/parts.js';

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

test('reads several pages in one request and refuses bad answers', async () => {
  let sent;
  const answer = (...choices) => async (url, { body }) => {
    sent = JSON.parse(body);
    const pages = choices.map((choice) => ({ mood: 'tense', energy: 7, choice }));
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ pages }) }] }] });
  };
  const args = { images: ['a', 'b'], options, apiKey: 'k' };
  assert.deepEqual((await readPages({ ...args, fetchImpl: answer(2, 0) })).pages.map((p) => p.choice), [2, 0]);
  assert.deepEqual(sent.input.map((item) => item.type), ['image', 'image', 'text']);
  assert.match(sent.input[2].text, /"A"\n0\. calm, energy 2\n1\. calm, energy 5\n2\. calm, energy 9\n"B"\n3\. calm, energy 5$/);
  await assert.rejects(readPages({ ...args, fetchImpl: answer(2, 9) }), /does not exist/);
  await assert.rejects(readPages({ ...args, fetchImpl: answer(2) }), /every page/);
});

test('asks about pages in groups', () => {
  const page = { key: '1', ahead: ['2', '3', '4'].map((key) => ({ key })) };
  const ask = (...answered) => pagesToRead(page, new Set(answered), new Set()).map((p) => p.key);
  assert.deepEqual(ask(), ['1', '2', '3', '4']);
  assert.deepEqual(ask('1', '2', '3'), []); // one missing, far away: wait
  assert.deepEqual(ask('1', '2'), ['3', '4']);
  assert.deepEqual(ask('1', '3', '4'), ['2']);
  assert.deepEqual(ask('2', '3', '4'), ['1']);
  assert.deepEqual(ask('1', '2', '3', '4'), []);
});

test('reads a page in view even if it could not be loaded in advance', () => {
  const page = { key: '1', ahead: [{ key: '2' }, { key: '3' }] };
  const ask = (answered, failed) => pagesToRead(page, new Set(answered), new Set(failed)).map((p) => p.key);
  assert.deepEqual(ask([], ['1', '2']), ['1', '3']);
  assert.deepEqual(ask(['1'], ['2', '3']), []);
});

test('explains a wrong key, also when Gemini puts the error in a list', async () => {
  const fetchImpl = async () => Response.json([{ error: { message: 'API key not valid.' } }], { status: 400 });
  await assert.rejects(readPages({ images: ['a'], options, apiKey: 'k', fetchImpl }), /API key not valid/);
});

test('asks only for the sites it needs', () => {
  assert.equal(sitePattern('https://manga.example:8080/one/2?page=3'), 'https://manga.example/*');
  for (const other of ['chrome://extensions', 'blob:https://manga.example/1', 'file:///page.jpg', '', undefined]) assert.equal(sitePattern(other), null);
  const pages = ['https://img.example/1.jpg', 'https://img.example/2.jpg', 'blob:https://manga.example/3', 'http://old.example/4.jpg'].map((url) => ({ urls: [url] }));
  assert.deepEqual(imageSites(pages), ['https://img.example/*', 'http://old.example/*']);
  assert.deepEqual(imageSites([]), []);
  assert.equal(siteName('https://img.example/*'), 'img.example');
});

test('a skipped song keeps its parts, but is not chosen', () => {
  const skipped = { ...songs[0], edited: true, skipped: 'it is private or was removed' };
  assert.deepEqual([songs[0], skipped, { ...skipped, skipped: undefined }, { error: 'x' }, undefined].map(isPlayable), [true, false, true, false, false]);
  assert.deepEqual(listOptions([skipped, songs[1]].filter(isPlayable)).map((o) => o.videoId), ['bbbbbbbbbbb']);
  assert.deepEqual(countSaved({ a: skipped }, ['a']), { analyzed: 1, unlisted: 0 });
  const [imported] = importSongs(JSON.stringify([skipped]));
  assert.deepEqual(imported.parts, songs[0].parts);
  assert.equal(imported.edited, true);
  assert.equal(imported.skipped, undefined); // the other browser finds out by itself
});

test('counts what is saved', () => {
  const saved = { a: { parts: [] }, b: { parts: [] }, c: { error: 'x' } };
  assert.deepEqual(countSaved(saved, ['a', 'c', 'd']), { analyzed: 2, unlisted: 1 });
  assert.deepEqual(countSaved({}, []), { analyzed: 0, unlisted: 0 });
  assert.deepEqual([0, 512, 48_100, 2_500_000].map(sizeText), ['0 KB', '1 KB', '49 KB', '2.5 MB']);
});

test('marks analyses older than 30 days, and keeps their date when shared', () => {
  const day = 86_400_000;
  const song = { ...songs[0], analyzedAt: 5 * day };
  assert.equal(isOld(song, 35 * day), false);
  assert.equal(isOld(song, 35 * day + 1), true);
  assert.equal(isOld(songs[0], 99 * day), false); // no date
  assert.equal(isOld({ analyzedAt: 0 }, 99 * day), false); // no parts
  assert.equal(importSongs(JSON.stringify(song))[0].analyzedAt, 5 * day);
  assert.equal(importSongs(JSON.stringify({ ...song, analyzedAt: 'x' }))[0].analyzedAt, undefined);
});

test('tells Gemini the reading direction, and expects any language', async () => {
  let text;
  const fetchImpl = async (url, { body }) => {
    text = JSON.parse(body).input.at(-1).text;
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"pages":[{"mood":"calm","energy":2,"choice":0}]}' }] }] });
  };
  const ask = async (direction) => { await readPages({ images: ['a'], options, apiKey: 'k', fetchImpl, direction }); return text; };
  assert.match(await ask('rtl'), /from right to left/);
  assert.match(await ask('ltr'), /from left to right/);
  assert.match(await ask('vertical'), /vertical strip/);
  assert.doesNotMatch(await ask(''), /right to left|left to right|vertical strip|undefined/);
  assert.match(text, /any language/);
  assert.match(text, /mood in English/);
});

test('writes times that can be read back', () => {
  assert.deepEqual([0, 65, 187.361, 187.5, 59.999, 4210].map(timeText), ['0:00', '1:05', '3:07.36', '3:07.5', '0:59.99', '70:10']);
  for (const time of ['3:07.36', '0:00.29', '12:34.07']) {
    const [part] = checkEdits([{ start: time, end: '99:00', feeling: 'x', energy: 1, canLoop: true }], 9999).parts;
    assert.equal(timeText(part.start), time);
  }
});

test('explains problems while parts are edited', () => {
  const draft = (values) => ({ start: '0:00', end: '0:30', feeling: 'calm', energy: '5', canLoop: false, ...values });
  const problems = (...parts) => checkEdits(parts, 100).problems;
  assert.equal(checkEdits([draft(), draft({ start: '0:30', end: '1:40' })], 100).valid, true);
  assert.match(problems(draft({ start: 'abc' }))[0].start, /like 1:05/);
  assert.match(problems(draft({ end: '30' }))[0].end, /like 1:05/);
  assert.match(problems(draft({ end: '1:41' }))[0].end, /ends at 1:40/);
  assert.match(problems(draft({ start: '0:40' }))[0].end, /after the start/);
  assert.match(problems(draft({ start: '0:28' }))[0].end, /at least 3 seconds/);
  assert.match(problems(draft({ feeling: '  ' }))[0].feeling, /feeling/);
  for (const energy of ['0', '11', '2.5', '', 'x']) assert.match(problems(draft({ energy }))[0].energy, /1 to 10/);
  // Overlaps are found in any order, and shown on the later part.
  assert.deepEqual(problems(draft({ start: '0:20', end: '0:50' }), draft()), [{ start: 'Overlaps the part that ends at 0:30.' }, {}]);
});

test('edited songs can still be exported and imported', () => {
  const { parts, valid } = checkEdits([
    { start: '0:00', end: '0:30.5', feeling: ' sad ', energy: '3', canLoop: true },
    { start: '0:30.5', end: timeText(99.999), feeling: 'loud', energy: '9', canLoop: false },
  ], 99.999);
  assert.equal(valid, true);
  const [song] = importSongs(JSON.stringify([{ ...songs[0], duration: 99.999, parts, edited: true }]));
  assert.deepEqual(song.parts[0], { start: 0, end: 30.5, feeling: 'sad', energy: 3, canLoop: true });
  assert.equal(song.edited, true);
  assert.equal(importSongs(JSON.stringify(songs[0]))[0].edited, undefined); // files from before still work
});

test('splits a part at a chosen time', () => {
  const draft = [
    { start: '0:00', end: '1:00', feeling: 'calm', energy: 2, canLoop: true },
    { start: '1:00', end: '1:40', feeling: 'loud', energy: 9, canLoop: false },
  ];
  const split = splitDraft(draft, 0, ' 0:20.5 ');
  assert.deepEqual(split.map(({ start, end, energy }) => [start, end, energy]), [['0:00', '0:20.5', 2], ['0:20.5', '1:00', 2], ['1:00', '1:40', 9]]);
  assert.equal(draft.length, 2);
  const { parts, valid } = checkEdits(split, 100);
  assert.equal(valid, true);
  assert.deepEqual(importSongs(JSON.stringify({ ...songs[0], parts }))[0].parts, parts);
});

test('explains where a part cannot be split', () => {
  const long = { start: 10, end: 40 };
  for (const time of ['0:13', '0:25', '0:37']) assert.equal(splitProblem(long, time), '');
  for (const time of ['0:05', '0:12', '0:38', '2:00']) assert.equal(splitProblem(long, time), 'Split between 0:13 and 0:37.');
  assert.match(splitProblem(long, '20'), /like 1:05/);
  assert.match(splitProblem({ start: 0, end: 5 }, '0:02'), /6 seconds or more/);
  assert.match(splitProblem({ start: NaN, end: 5 }, '0:02'), /6 seconds or more/);
  assert.equal(middleOf({ start: 0, end: 61 }), '0:31');
  assert.equal(middleOf({ start: NaN, end: 61 }), '');
  assert.equal(splitProblem({ start: 0.5, end: 6.5 }, middleOf({ start: 0.5, end: 6.5 })), '');
});

test('finds room for a new part', () => {
  const at = (start, end) => ({ start, end });
  assert.deepEqual(findRoom([at(0, 30), at(40, 60), at(80, 100)], 100), { start: '1:00', end: '1:20', index: 2 });
  assert.deepEqual(findRoom([at(20, 100)], 100), { start: '0:00', end: '0:20', index: 0 });
  assert.deepEqual(findRoom([at(0, 90)], 99.999), { start: '1:30', end: '1:39.99', index: 1 });
  assert.equal(findRoom([at(0, 50), at(52, 100)], 100), null); // 2 seconds are too short
  assert.equal(findRoom([at(0, 100), at(10, 20)], 100), null); // overlapping parts
  assert.deepEqual(findRoom([at(NaN, 50), at(0, 60)], 100), { start: '1:00', end: '1:40', index: 2 });
});

test('a song needs at least one part', () => assert.equal(checkEdits([], 100).valid, false));

test('the reader can choose another cooldown', () => {
  const at = (energy, start = 0) => ({ videoId: 'a', part: { start, energy } });
  assert.equal(cooldownLeft(at(5), at(6, 30), 20, 60), 40);
  assert.equal(cooldownLeft(at(5), at(6, 30), 0, 0), 0);
  assert.equal(cooldownLeft(at(5), at(9, 30), 0, 60), 0, 'a big jump never waits');
  assert.equal(shouldSwitch(at(5), at(6, 30), 20, 60), false);
  assert.equal(shouldSwitch(at(5), at(6, 30), 60, 60), true);
});

test('a typed cooldown is whole seconds from 0 to an hour', () => {
  assert.deepEqual(['45', ' 0 ', 7.6, -3, 99999].map(readCooldown), [45, 0, 8, 0, 3600]);
  for (const nothing of ['', '  ', 'soon', null, undefined, NaN]) assert.equal(readCooldown(nothing), null);
});

test('the cooldown counts down, and a jump of 4 in energy skips it', () => {
  const at = (energy, start = 0) => ({ videoId: 'x', part: part(start, energy) });
  assert.equal(cooldownLeft(at(5), at(8, 30), 6), 9);
  assert.equal(cooldownLeft(at(5), at(8, 30), 15), 0);
  assert.equal(cooldownLeft(at(5), at(8, 30), 99), 0);
  assert.equal(cooldownLeft(at(5), at(9, 30), 0), 0);
  assert.equal(cooldownLeft(at(5), at(1, 30), 0), 0);
  assert.equal(cooldownLeft(null, at(5), 0), 0);
  assert.equal(shouldSwitch(at(5), at(8, 30), 14.9), false);
  assert.equal(shouldSwitch(at(5), at(9, 30), 0), true);
});

test('finds music without Gemini', () => {
  assert.equal(closestPart(options, 9), options[2]);
  assert.equal(closestPart(options, 5), options[3]); // options[1] is as close, but cannot loop
  assert.equal(closestPart(options), options[0]); // nothing known: quiet
  assert.equal(closestPart([options[1]], 1), options[1]); // better than silence
  assert.equal(closestPart([], 5), null);
});

test('settles ties by what is playing, then by the order of the list', () => {
  const twins = listOptions(['c', 'd', 'e'].map((videoId) => ({ videoId, parts: [part(0, 5)] })));
  assert.equal(closestPart(twins, 5), twins[0]);
  assert.equal(closestPart(twins, 5, twins[1]), twins[1]);
  assert.equal(closestPart([...twins, ...listOptions([{ videoId: 'f', parts: [part(0, 6)] }])], 6, twins[1]).videoId, 'f'); // closer wins
  const ending = { videoId: 'z', part: part(0, 5, false) };
  assert.equal(afterEnd(ending, twins), twins[0]);
  assert.equal(afterEnd({ ...ending, videoId: 'd' }, twins), twins[1]); // same song first
  assert.equal(afterEnd(ending, [ending]), ending);
});

test('replaces a chosen part whose song cannot be played any more', () => {
  assert.equal(playableChoice({ option: options[2], energy: 9 }, options), options[2]);
  const left = options.filter((o) => o.videoId !== 'aaaaaaaaaaa');
  assert.equal(playableChoice({ option: options[2], energy: 9 }, left), left[0]);
  assert.equal(playableChoice({ option: options[2], energy: 9 }, []), null);
});

test('counts every request, also those to backup models', async () => {
  const asked = [];
  const reply = { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"pages":[{"mood":"calm","energy":2,"choice":0}]}' }] }] };
  const fetchImpl = async (url, { body }) => (JSON.parse(body).model.includes('lite') ? Response.json({ error: { message: 'retry in 60s' } }, { status: 429 }) : Response.json(reply));
  const args = { images: ['a'], options, apiKey: 'counting', fetchImpl, onRequest: (name) => asked.push(name) };
  const { model } = await readPages(args);
  assert.equal(model, 'gemini-3.6-flash');
  await readPages(args); // the used-up model is not asked again
  assert.deepEqual(asked, ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.6-flash']);
});

test('hands the music over with its place in the song', () => {
  const [option] = options;
  const info = { videoData: { video_id: 'aaaaaaaaaaa' }, currentTime: 12.5 };
  assert.equal(resumeTime(info, option), 12.5);
  assert.equal(resumeTime({ ...info, currentTime: 45 }, option), 0); // still in another part: a change was under way
  assert.equal(resumeTime(info, options[3]), 0); // another song
  assert.equal(resumeTime({}, option), 0);

  const reading = { tabId: 7, cache: new Map([['page 1', { mood: 'tense', energy: 5, option }]]), timer: 3, wake() {} };
  const state = packState({ reading, current: option, since: 1, mode: 'follow', info, paused: false });
  const copy = JSON.parse(JSON.stringify(state)); // how Chrome passes it on
  assert.equal(copy.time, 12.5);
  assert.deepEqual(new Map(copy.reading.cache), reading.cache);
  assert.equal(packState({ reading: null, current: null, info: {} }), null);
  assert.equal(packState({ reading: null, current: { ...option, preview: true }, info }), null);
});
