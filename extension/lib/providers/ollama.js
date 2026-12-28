// Page reading by an AI on the reader's own computer, through Ollama's own API. Its OpenAI-compatible one cannot
// make room for a long list of songs. https://docs.ollama.com/api/chat
import { closestPart } from '../director.js';
import { NUMBER_SCHEMA, PAGES_SCHEMA, VISION_QUESTION, cannotSee, checkPages, listParts } from '../pages.js';
import { readJson } from './openai-compatible.js';

/** Models that see images, from light to heavy. Sizes: ollama.com/library, December 2026. What they need is an estimate. */
export const LOCAL_MODELS = [
  { model: 'qwen3.5:2b', download: '2.7 GB', card: '4 GB', mac: '8 GB', note: 'For weak computers. Often picks the wrong part' },
  { model: 'qwen3.5:4b', download: '3.3 GB', card: '6 GB', mac: '8 GB', note: 'Best start for most people' },
  { model: 'qwen3.5:9b', download: '6.6 GB', card: '10 GB', mac: '16 GB', note: 'For gaming PCs' },
  { model: 'gemma4:12b', download: '8 GB', card: '12 GB', mac: '16 GB', note: 'Larger, so slower' },
  { model: 'gemma4:26b', download: '18 GB', card: '24 GB', mac: '32 GB', note: 'For high-end PCs' },
];

const TIMEOUT_MS = 120_000; // the first answer waits until the model is loaded, and some computers are slow
const CONTEXTS = [8192, 16_384, 32_768]; // room for the question, in tokens. Another size loads the model again
const WRONG_ENERGY = 4; // small models judge a page well, but may then name the number of a part that is nothing like it

const DEFAULTS = { fetchImpl: (...args) => fetch(...args), timeout: TIMEOUT_MS, onRequest: () => {} };

/** The smallest room that surely holds this text, a picture and the answer. Too large would only cost memory. */
function roomFor(text) {
  const tokens = new TextEncoder().encode(text).length / 2 + 1500;
  return CONTEXTS.find((size) => size >= tokens) ?? CONTEXTS.at(-1);
}

async function call({ config: { baseUrl, model }, fetchImpl, timeout }, path, body) {
  let response;
  let data = {};
  try {
    response = await fetchImpl(`${baseUrl}/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ model, ...body }),
      signal: AbortSignal.timeout(timeout),
    });
    const raw = await response.text(); // inside the time limit too
    try { data = JSON.parse(raw) ?? {}; } catch { /* reported below through the status */ }
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error(`Ollama did not answer in ${Math.round(timeout / 1000)}s. A smaller model is faster.`);
    throw new Error('Ollama does not answer on this computer. Install it, or open it, and try again.');
  }
  if (response.ok && !data.error) return data;
  if (response.status === 404) throw new Error(`Ollama does not have the model “${model}” yet. Download it with “ollama pull ${model}”.`);
  if (response.status === 403) throw new Error('Ollama refuses this extension. Update Ollama and your browser, or allow extensions with OLLAMA_ORIGINS.');
  const message = String(data.error ?? response.statusText);
  if (/context/i.test(message)) throw new Error('Your list of songs is too long for the local AI. Choose one folder.');
  throw new Error(`Ollama error ${response.status}: ${message.slice(0, 200)}`);
}

/** Sends a picture and a question, and returns the JSON that comes back. */
async function ask(request, { messages, schema, room }) {
  const { config, onRequest } = request;
  onRequest(config.model);
  const data = await call(request, 'chat', {
    messages,
    format: schema,
    stream: false,
    think: false, // a page is needed soon
    keep_alive: '10m', // someone may look at one page for a while
    options: { temperature: 0, num_ctx: room, num_predict: 300 },
  });
  const answer = readJson(data.message?.content);
  if (!answer) throw new Error('Ollama returned unreadable JSON.');
  return { answer, usage: { prompt_tokens: data.prompt_eval_count, completion_tokens: data.eval_count } };
}

/** Exactly one page, and only parts that exist. Without these limits, small models describe a page twice. */
function onePage(options) {
  const schema = structuredClone(PAGES_SCHEMA);
  const { pages } = schema.properties;
  Object.assign(pages, { minItems: 1, maxItems: 1 });
  Object.assign(pages.items.properties.mood, { maxLength: 60 });
  Object.assign(pages.items.properties.choice, { minimum: 0, maximum: options.length - 1 });
  return schema;
}

/** Reads one manga page, as readPages() in providers/index.js describes. */
export async function readPages({ config, images, options, currentIndex = -1, direction = '', ...rest }) {
  // The songs come first and stay the same from page to page, so Ollama reads the list only once.
  const songs = `You choose background music for someone reading a comic (manga, manhwa, manhua, webtoon or other).
Music parts, listed under their song's title, with energy from 1 to 10:
${listParts(options)}`;
  const current = options[currentIndex];
  const question = `Above is one page image. It may show two facing pages.${direction === 'rtl' ? ' It is read from right to left.' : ''}
Judge the mood of the scene from the drawing and any dialogue, in English, in 2-6 words, and its energy from 1 (still) to 10 (furious).
The text may be in any language. If you cannot read it, judge from the drawing alone.
Then choose the number of the music part whose feeling and energy fit this page best.${current ? `
Part ${currentIndex} (${current.part.feeling}) is playing now. Choose it again only if it fits this page as well as any other part.` : ''}`;
  const { answer, usage } = await ask({ ...DEFAULTS, ...rest, config }, {
    messages: [{ role: 'system', content: songs }, { role: 'user', content: question, images }],
    schema: onePage(options),
    room: roomFor(songs + question),
  });
  const pages = checkPages(answer, images.length, options, 'Ollama').map((page) => {
    if (Math.abs(options[page.choice].part.energy - page.energy) < WRONG_ENERGY) return page;
    return { ...page, choice: options.indexOf(closestPart(options, page.energy, current)) };
  });
  return { pages, usage, model: config.model };
}

/** Finds out whether the model is there, runs on this computer and sees pictures: `image` shows `number`. */
export async function checkVision({ config, image, number, ...rest }) {
  const request = { ...DEFAULTS, ...rest, config };
  const about = await call(request, 'show', {});
  if (about.remote_host || /[:-]cloud$/.test(config.model)) throw new Error(`“${config.model}” runs on Ollama’s servers, not on this computer. Choose a local model.`);
  const { capabilities } = about; // old versions do not tell
  if (capabilities && !capabilities.includes('vision')) throw new Error(cannotSee(config.model));
  const { answer } = await ask(request, { messages: [{ role: 'user', content: VISION_QUESTION, images: [image] }], schema: NUMBER_SCHEMA, room: CONTEXTS[0] });
  // Small models do see the picture, but may read 281 as 21. So the number only counts when Ollama does not tell.
  if (!capabilities && Number(answer.number) !== number) throw new Error(cannotSee(config.model));
}
