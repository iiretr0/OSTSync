import assert from 'node:assert/strict';
import test from 'node:test';
import { listOptions } from '../extension/lib/director.js';
import { PROVIDERS, chooseReader } from '../extension/lib/providers/index.js';
import { checkVision, cleanAddress, readJson, readPages, waitSeconds } from '../extension/lib/providers/openai-compatible.js';

const options = listOptions([{ videoId: 'aaaaaaaaaaa', title: 'A', parts: [
  { start: 0, end: 30, feeling: 'calm', energy: 2, canLoop: true }, { start: 30, end: 60, feeling: 'battle', energy: 9, canLoop: true },
] }]);
const page = (choice, energy = 5) => ({ mood: 'tense', energy, choice });
const says = (content, more) => Response.json({ choices: [{ message: { content }, finish_reason: 'stop', ...more }] });
const answers = (...pages) => says(JSON.stringify({ pages }));
const refuses = (status, message, { code, headers } = {}) => Response.json({ error: { message, code } }, { status, headers });

let count = 0;
/** Asks a provider that gives these replies, one per request. What it learns about one is not known in the next test. */
function setUp(...replies) {
  const sent = [];
  const args = {
    name: 'Example', images: ['a', 'b'], options, retryDelay: 0, config: { baseUrl: `https://${++count}.example/v1`, model: 'm', apiKey: 'secret' },
    fetchImpl: async (url, { headers, body }) => {
      sent.push({ url, headers, body: JSON.parse(body) });
      const reply = replies.length > 1 ? replies.shift() : replies[0];
      if (reply instanceof Error) throw reply;
      return reply.clone();
    },
  };
  return { args, sent, formats: () => sent.map(({ body }) => body.response_format?.type ?? 'text') };
}

test('sends the pages in order with the question, and the key only in its header', async () => {
  const { args, sent } = setUp(answers(page(1), page(0)));
  const { pages, model } = await readPages({ ...args, direction: 'rtl' });
  assert.deepEqual(pages.map(({ choice }) => choice), [1, 0]);
  assert.equal(model, 'm');
  const [{ url, headers, body }] = sent;
  assert.equal(url, `${args.config.baseUrl}/chat/completions`);
  assert.equal(headers.Authorization, 'Bearer secret');
  assert.ok(!JSON.stringify(body).includes('secret') && !url.includes('secret'));
  const { content } = body.messages[0];
  assert.deepEqual(content.slice(0, 2).map((item) => item.image_url.url), ['data:image/jpeg;base64,a', 'data:image/jpeg;base64,b']);
  assert.match(content[2].text, /right to left[\s\S]*0\. calm, energy 2[\s\S]*JSON/);
  const { schema, strict } = body.response_format.json_schema;
  assert.equal(strict, true);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.pages.items.additionalProperties, false);
});

test('leaves out the key when there is none', async () => {
  const { args, sent } = setUp(answers(page(1), page(0)));
  await readPages({ ...args, config: { ...args.config, apiKey: '' } });
  assert.ok(!('Authorization' in sent[0].headers));
});

test('uses simpler requests when a provider refuses, and remembers what worked', async () => {
  const good = answers(page(1), page(0));
  const { args, sent, formats } = setUp(refuses(400, 'response_format is not supported'), refuses(422, 'no'), good);
  await readPages(args);
  assert.deepEqual(formats(), ['json_schema', 'json_object', 'text']);
  await readPages(args);
  assert.deepEqual(formats().slice(3), ['text']);
  assert.ok('reasoning_effort' in sent[3].body);

  const thinker = setUp(refuses(400, 'Reasoning is mandatory'), good);
  await readPages(thinker.args);
  assert.deepEqual(thinker.formats(), ['json_schema', 'json_schema']);
  assert.ok(!('reasoning_effort' in thinker.sent[1].body));

  const never = setUp(refuses(400, 'no'));
  await assert.rejects(readPages(never.args), /Example error 400: no/);
  assert.equal(never.sent.length, 4);
});

test('reads JSON between other text', () => {
  for (const text of ['{"a":1}', '```json\n{"a":1}\n```', 'Here it is: {"a":1}. Enjoy!', '<think>maybe {"a":2}</think>{"a":1}']) assert.deepEqual(readJson(text), { a: 1 });
  for (const text of ['', null, 'no', '{"a":', '}{']) assert.equal(readJson(text), null);
});

test('refuses answers that cannot be used', async () => {
  for (const [reply, problem] of [
    [says('I cannot help with that.'), /unreadable JSON/],
    [says('{"pages":[', { finish_reason: 'length' }), /stopped before the end/],
    [says(null), /unreadable JSON/],
    [Response.json({}), /unreadable JSON/],
    [says('{"answer":1}'), /every page/],
    [says('{"pages":[null,null]}'), /does not exist/],
    [answers(page(1)), /every page/],
    [answers(page(1), page(2)), /does not exist/],
    [answers(page(1), page(null)), /does not exist/],
    [answers(page(1), page(0, 11)), /does not exist/],
  ]) await assert.rejects(readPages(setUp(reply).args), problem);
  const { pages } = await readPages(setUp(answers(page('1', '7'), page(0))).args);
  assert.deepEqual(pages[0], { mood: 'tense', energy: 7, choice: 1 });
});

test('explains errors without showing the key', async () => {
  for (const [reply, problem] of [
    [refuses(401, 'Incorrect key: secret'), /did not accept your key/],
    [refuses(402, 'Insufficient credits'), /no credit left/],
    [refuses(429, 'You exceeded your quota', { code: 'insufficient_quota' }), /no credit left/],
    [refuses(404, 'no such model'), /does not know the model “m”/],
    [refuses(403, 'secret may not do this'), /error 403: … may not/],
    [refuses(503, 'busy'), /is busy/],
    [refuses(200, 'provider failed', { code: 502 }), /is busy/],
    [new Response('<html>', { status: 500 }), /error 500/],
    [new TypeError('Failed to fetch'), /Could not reach Example/],
    [new DOMException('late', 'TimeoutError'), /did not answer in 30s/],
  ]) {
    await assert.rejects(readPages(setUp(reply).args), (error) => {
      assert.match(error.message, problem);
      assert.doesNotMatch(error.message, /secret/);
      assert.ok(!error.limited);
      return true;
    });
  }
});

test('tries once more after a short problem', async () => {
  for (const problem of [new TypeError('Failed to fetch'), refuses(503, 'busy')]) {
    const { args, sent } = setUp(problem, answers(page(1), page(0)));
    await readPages(args);
    assert.equal(sent.length, 2);
  }
});

test('waits when a limit is reached, separately for each provider and key', async () => {
  const { args, sent } = setUp(refuses(429, 'Slow down', { headers: { 'Retry-After': '120' } }));
  await assert.rejects(readPages(args), (error) => error.limited && error.retryAfter === 120);
  await assert.rejects(readPages(args), (error) => error.limited && error.retryAfter > 100);
  assert.equal(sent.length, 1);
  await assert.rejects(readPages({ ...args, config: { ...args.config, apiKey: 'another' } }));
  assert.equal(sent.length, 2);
  await readPages(setUp(answers(page(1), page(0))).args);
});

test('reads how long to wait', () => {
  assert.equal(waitSeconds('2.2'), 3);
  assert.equal(waitSeconds('Thu, 01 Jan 1970 00:01:00 GMT', '', 0), 60);
  assert.equal(waitSeconds(null, 'Please try again in 1m2.5s.'), 63);
  assert.equal(waitSeconds(null, 'Please try again in 340ms.'), 1);
  assert.equal(waitSeconds(null, 'Rate limited'), 60);
});

test('finds out whether a model sees pictures', async () => {
  const look = (reply) => checkVision({ ...setUp(reply).args, images: undefined, image: 'x', number: 472 });
  await look(says('{"number":472}'));
  await look(says('{"number":"472"}'));
  for (const reply of [says('{"number":-1}'), says('{"number":123}'), refuses(400, 'This model does not support image input')]) {
    await assert.rejects(look(reply), /“m” cannot see pictures/);
  }
  await assert.rejects(look(refuses(401, 'no')), /did not accept your key/);
});

test('accepts only safe addresses', () => {
  assert.equal(cleanAddress(' https://api.example.com/v1/ '), 'https://api.example.com/v1');
  assert.equal(cleanAddress('https://api.example.com/v1/chat/completions?x=1#y'), 'https://api.example.com/v1');
  assert.equal(cleanAddress('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  for (const bad of ['', 'api.example.com', 'http://api.example.com/v1', 'http://localhost.evil.com', 'file:///etc', 'https://me:key@api.example.com']) {
    assert.throws(() => cleanAddress(bad), undefined, bad);
  }
});

test('every known provider has a safe address and a model, and Gemini is the default', () => {
  for (const [id, { baseUrl, model }] of Object.entries(PROVIDERS)) {
    if (['gemini', 'custom'].includes(id)) continue;
    assert.equal(cleanAddress(baseUrl), baseUrl);
    assert.ok(model);
  }
  assert.equal(chooseReader().id, 'gemini');
  assert.equal(chooseReader().ready, false);
  assert.equal(chooseReader({}, 'key').ready, true);
  assert.equal(chooseReader({ provider: 'openai', configs: {} }, 'key').id, 'gemini');
  const config = { baseUrl: 'https://ai.example:8443/v1', model: 'm', apiKey: '' };
  assert.equal(chooseReader({ provider: 'custom', configs: { custom: config } }).name, 'ai.example:8443');
});

// --- An AI on the reader's own computer ---

/** Ollama's replies, one per request to its chat. `about` is what it says about the model. */
function setUpLocal(...replies) {
  const sent = [];
  const about = { capabilities: ['completion', 'vision'] };
  const args = {
    images: ['a'], options,
    fetchImpl: async (url, { headers, body }) => {
      sent.push({ url, headers, body: JSON.parse(body) });
      if (url.endsWith('/api/show')) return Response.json(about);
      const reply = replies.length > 1 ? replies.shift() : replies[0];
      if (reply instanceof Error) throw reply;
      return reply.clone();
    },
  };
  const reader = chooseReader({ provider: 'ollama', configs: { ollama: { baseUrl: PROVIDERS.ollama.baseUrl, model: 'm', apiKey: '' } } });
  return { reader, args, sent, about };
}
const local = (value) => Response.json({ message: { content: JSON.stringify(value) }, done: true });

test('reads one page with a local AI, and lists the songs first so that they are read only once', async () => {
  const { reader, args, sent } = setUpLocal(local({ pages: [page(1, 8)] }));
  assert.deepEqual([reader.local, reader.maxImages, reader.ready], [true, 1, true]);
  assert.deepEqual((await reader.readPages(args)).pages, [page(1, 8)]);
  await reader.readPages({ ...args, currentIndex: 1, direction: 'rtl' });
  const [first, second] = sent.map(({ body }) => body);
  assert.equal(sent[0].url, 'http://localhost:11434/api/chat');
  assert.ok(!('Authorization' in sent[0].headers));
  assert.deepEqual([first.stream, first.think], [false, false]);
  assert.deepEqual(first.messages[1].images, ['a']);
  assert.match(first.messages[0].content, /0\. calm, energy 2/);
  assert.deepEqual(second.messages[0], first.messages[0]);
  assert.match(second.messages[1].content, /right to left[\s\S]*Part 1 \(battle\) is playing/);
  const { pages } = first.format.properties;
  assert.deepEqual([pages.minItems, pages.maxItems, pages.items.properties.choice.maximum], [1, 1, options.length - 1]);
});

test('makes room for a long list of songs', async () => {
  const { reader, args, sent } = setUpLocal(local({ pages: [page(0, 2)] }));
  await reader.readPages(args);
  await reader.readPages({ ...args, options: Array.from({ length: 1000 }, () => options[0]) });
  const [short, long] = sent.map(({ body }) => body.options.num_ctx);
  assert.ok(long > short);
});

test('a part that is nothing like the page gives way to the closest one', async () => {
  const read = async (answer) => { const { reader, args } = setUpLocal(local({ pages: [answer] })); return (await reader.readPages(args)).pages[0].choice; };
  assert.equal(await read(page(0, 10)), 1);
  assert.equal(await read(page(1, 1)), 0);
  assert.equal(await read(page(0, 5)), 0, 'close enough');
});

test('explains what is wrong with a local AI', async () => {
  for (const [reply, problem] of [
    [new TypeError('Failed to fetch'), /does not answer on this computer/],
    [new DOMException('late', 'TimeoutError'), /did not answer in 120s/],
    [Response.json({ error: "model 'm' not found" }, { status: 404 }), /ollama pull m/],
    [new Response('', { status: 403 }), /refuses this extension/],
    [Response.json({ error: 'request (9277 tokens) exceeds the available context size (4096 tokens)' }, { status: 400 }), /Choose one folder/],
    [Response.json({ error: 'model requires more system memory' }, { status: 500 }), /error 500: model requires more system memory/],
    [Response.json({ message: { content: 'Sorry' } }), /unreadable JSON/],
  ]) {
    const { reader, args } = setUpLocal(reply);
    await assert.rejects(reader.readPages(args), problem);
  }
});

test('refuses a local model that sees nothing, or runs on another computer', async () => {
  const look = (reply, about) => { const { reader, args, ...rest } = setUpLocal(reply); Object.assign(rest.about, about); return reader.checkVision({ ...args, image: 'x', number: 472 }); };
  await look(local({ number: 472 }));
  await look(local({ number: 42 })); // small models misread digits
  await assert.rejects(look(local({ number: 1 }), { capabilities: undefined }), /cannot see pictures/);
  await assert.rejects(look(local({ number: 472 }), { capabilities: ['completion'] }), /cannot see pictures/);
  await assert.rejects(look(local({ number: 472 }), { remote_host: 'https://ollama.com:443' }), /not on this computer/);
});
