import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeParts } from '../extension/lib/fake.js';
import { analyzeWithGemini } from '../extension/lib/gemini.js';
import { parseTime, parseVideoId, validateParts } from '../extension/lib/parts.js';
import { createServer } from '../src/server.js';

const ID = 'abcdefghijk';
const part = (start, end, extra = {}) => ({ start, end, feeling: 'calm', energy: 3, canLoop: true, ...extra });

test('reads video IDs only from YouTube links', () => {
  for (const link of [ID, `https://www.youtube.com/watch?v=${ID}&list=PL1`, `https://youtu.be/${ID}?t=3`, `https://music.youtube.com/watch?v=${ID}`]) {
    assert.equal(parseVideoId(link), ID);
  }
  for (const link of ['', 'nope', `https://evil.com/watch?v=${ID}`, '../../../etc']) assert.equal(parseVideoId(link), null);
});

test('reads times', () => {
  assert.equal(parseTime('1:05'), 65);
  assert.equal(parseTime('1:02:03'), 3723);
  assert.ok(Number.isNaN(parseTime('65')));
  assert.ok(Number.isNaN(parseTime('1:75')));
});

test('checks parts against the real length', () => {
  const { parts, warnings } = validateParts(
    [part('0:00', '0:30'), part('0:20', '0:40'), part('0:30', '1:01'), part('1:30', '2:00'), part('0:50', '0:45'), part('0:00', '0:10', { energy: 11 })], 60);
  assert.deepEqual(parts.map((p) => [p.start, p.end]), [[0, 30], [30, 60]]);
  assert.equal(warnings.length, 4);
  assert.throws(() => validateParts([part('5:00', '6:00')], 60), /No usable parts/);
});

test('fake parts are valid at any length', () => {
  for (const length of [61.3, 215.8, 3700]) assert.equal(validateParts(fakeParts(length), length).parts.length, 4);
});

test('talks to Gemini and explains rate limits', async () => {
  let sent;
  const ok = async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return Response.json({ status: 'completed', steps: [
      { type: 'thought' },
      { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ parts: [part('0:00', '1:00')] }) }] },
    ] });
  };
  const args = { videoId: ID, duration: 60, apiKey: 'k', model: 'm' };
  assert.equal((await analyzeWithGemini({ ...args, fetchImpl: ok })).rawParts.length, 1);
  assert.match(sent.url, /\/v1beta\/interactions$/);
  assert.equal(sent.body.input[0].uri, `https://www.youtube.com/watch?v=${ID}`);
  const limited = async () => Response.json({ error: { message: 'quota' } }, { status: 429 });
  await assert.rejects(analyzeWithGemini({ ...args, fetchImpl: limited }), /limit reached/);
});

test('switches model when one is busy, then gives up clearly', async () => {
  const args = { videoId: ID, duration: 60, apiKey: 'k', model: 'gemini-3.8-flash', retryDelay: 0 };
  const busy = () => Response.json({ error: { message: 'high demand' } }, { status: 503 });
  const done = () => Response.json({ status: 'completed', steps: [
    { type: 'model_output', content: [{ type: 'text', text: '{"parts":[]}' }] },
  ] });
  const result = await analyzeWithGemini({ ...args, fetchImpl: async (url, options) =>
    (JSON.parse(options.body).model === 'gemini-3.8-flash' ? busy() : done()) });
  assert.equal(result.model, 'gemini-3.6-flash');
  let calls = 0;
  await assert.rejects(analyzeWithGemini({ ...args, fetchImpl: async () => { calls++; return busy(); } }), /No Gemini model could do it/);
  assert.equal(calls, 6);
});

test('moves on when a model never answers', async () => {
  const hang = (signal) => new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000);
    signal.addEventListener('abort', () => { clearTimeout(alive); reject(signal.reason); });
  });
  const result = await analyzeWithGemini({
    videoId: ID, duration: 60, apiKey: 'k', model: 'gemini-3.8-flash', timeout: 20,
    fetchImpl: async (url, { body, signal }) => (JSON.parse(body).model === 'gemini-3.8-flash' ? hang(signal)
      : Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"parts":[]}' }] }] })),
  });
  assert.equal(result.model, 'gemini-3.6-flash');
});

test('analyzes a song only once, even across restarts', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'songs-'));
  let calls = 0;
  const analyze = async () => { calls++; return { rawParts: [part('0:00', '1:00')], usage: null, model: 'm' }; };
  const ask = async () => {
    const server = createServer({ apiKey: 'k', model: 'm', dataDir, analyze });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const post = () => fetch(`http://127.0.0.1:${server.address().port}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId: ID, duration: 60 }),
    }).then((r) => r.json());
    const results = await Promise.all([post(), post()]);
    server.closeAllConnections();
    server.close();
    return results;
  };
  assert.equal((await ask())[0].parts.length, 1);
  assert.equal((await ask())[0].source, 'saved');
  assert.equal(calls, 1);
});
