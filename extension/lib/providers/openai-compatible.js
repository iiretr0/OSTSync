// Page reading through the "chat completions" API that OpenAI introduced and many other providers copy.
// Providers differ in what they accept besides text and images, so a refused request is tried again in a simpler form.
import { PAGES_SCHEMA, checkPages, pagesPrompt } from '../pages.js';

const FORMATS = ['json_schema', 'json_object', 'text']; // from the strictest to the one everybody accepts
const EXAMPLE = 'Answer only with JSON like {"pages":[{"mood":"quiet sadness","energy":3,"choice":0}]}, with one entry per image, in the same order.';

const accepted = new Map(); // "address model" -> the form of request that worked last
const limitedUntil = new Map(); // "address key model" -> time when it can be asked again

const isLocal = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

/** The address to add "/chat/completions" to. Throws an explanation when it cannot be used. */
export function cleanAddress(input) {
  let url;
  try { url = new URL(String(input ?? '').trim()); } catch { throw new Error('Write the full address, like https://api.example.com/v1.'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal(url.hostname))) {
    throw new Error('The address must start with https://, so that nobody can read your key on the way.');
  }
  if (url.username || url.password) throw new Error('Put the key in its own field, not in the address.');
  return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

/** OpenAI's strict mode wants every object to say that it has no other properties. */
function strict(schema) {
  if (schema.type === 'array') return { ...schema, items: strict(schema.items) };
  if (schema.type !== 'object') return schema;
  const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => [name, strict(value)]));
  return { ...schema, properties, additionalProperties: false };
}

const responseFormat = (format, schema) => ({
  json_schema: { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: strict(schema) } } },
  json_object: { response_format: { type: 'json_object' } },
  text: {},
}[format]);

/** Reads JSON that may come after the model's thoughts, inside a code block or between other words. */
export function readJson(text) {
  const answer = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
  try { return JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
}

/** Seconds to wait, from the Retry-After header or a text like "try again in 1m2.5s". One minute when neither says. */
export function waitSeconds(header, message, now = Date.now()) {
  if (header) {
    const seconds = /^\s*[\d.]+\s*$/.test(header) ? Number(header) : (Date.parse(header) - now) / 1000;
    if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
  }
  const units = { d: 86_400, h: 3600, m: 60, s: 1, ms: 0.001 };
  const [text = ''] = String(message).match(/(?<=(?:try again|retry) in )(?:[\d.]+(?:ms|[dhms])\s*)+/i) ?? [];
  const seconds = [...text.matchAll(/([\d.]+)(ms|[dhms])/gi)].reduce((total, [, n, unit]) => total + n * units[unit.toLowerCase()], 0);
  return Math.ceil(seconds) || 60;
}

/** The next simpler form of a refused request, or null when there is none. */
function simpler({ format, quick }, message) {
  if (quick && /reason|think|effort/i.test(message)) return { format, quick: false };
  const next = FORMATS[FORMATS.indexOf(format) + 1];
  if (next) return { format: next, quick };
  return quick ? { format, quick: false } : null;
}

/** Sends images and a question, and returns the JSON that comes back. */
async function ask({ name, config, images, text, schema, fetchImpl, retryDelay, timeout, onRequest }) {
  const { baseUrl, model, apiKey = '', formats = FORMATS, quickly = { reasoning_effort: 'none' } } = config;
  const shapeKey = `${baseUrl} ${model}`;
  const limitKey = `${baseUrl} ${apiKey} ${model}`;
  const limited = (seconds) => Object.assign(new Error(`${name} has reached its limit.`), { limited: true, retryAfter: seconds });
  const blockedFor = Math.ceil(((limitedUntil.get(limitKey) ?? 0) - Date.now()) / 1000);
  if (blockedFor > 0) throw limited(blockedFor);

  const send = async ({ format, quick }) => {
    onRequest(model);
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { ...(apiKey && { Authorization: `Bearer ${apiKey}` }), 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: [
          ...images.map((data) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } })),
          { type: 'text', text },
        ] }],
        ...responseFormat(format, schema),
        ...(quick && quickly), // a page is needed soon, so the model should not think for long
      }),
      signal: AbortSignal.timeout(timeout),
    });
    const raw = await response.text(); // inside the time limit too
    let body = {};
    try { body = JSON.parse(raw) ?? {}; } catch { /* reported below through the status */ }
    const problem = body.error ?? body.choices?.[0]?.error; // some errors arrive with status 200
    const status = response.ok && problem ? Number(problem.code) || 502 : response.status;
    // The text may quote the key, and the panel shows it.
    let message = String(problem?.message ?? (typeof problem === 'string' ? problem : response.statusText));
    if (apiKey) message = message.replaceAll(apiKey, '…');
    return { status, body, code: problem?.code, message: message.slice(0, 200), retryAfter: response.headers.get('retry-after') };
  };

  let shape = accepted.get(shapeKey) ?? { format: formats[0], quick: true };
  let result;
  for (let attempt = 1; ;) {
    try {
      result = await send(shape);
    } catch (error) {
      if (error.name === 'TimeoutError') throw new Error(`${name} did not answer in ${Math.round(timeout / 1000)}s.`);
      if (attempt++ === 2) throw new Error(`Could not reach ${name}. Check the address, your internet, VPN or ad blocker.`);
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
      continue;
    }
    if ([502, 503].includes(result.status) && attempt++ === 1) {
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
      continue;
    }
    const next = [400, 422].includes(result.status) ? simpler(shape, result.message) : null;
    if (!next || /image|vision|multimodal/i.test(result.message)) break;
    shape = next;
  }

  const { status, body, code, message, retryAfter } = result;
  if (status === 402 || code === 'insufficient_quota') throw new Error(`${name} says that your account has no credit left.`);
  if (status === 429) {
    const seconds = waitSeconds(retryAfter, message);
    limitedUntil.set(limitKey, Date.now() + seconds * 1000);
    throw limited(seconds);
  }
  if (status === 401) throw new Error(`${name} did not accept your key.`);
  if (status === 404) throw new Error(`${name} does not know the model “${model}”, or the address is wrong.`);
  if ([502, 503].includes(status)) throw new Error(`${name} is busy.`);
  if (status < 200 || status > 299) throw new Error(`${name} error ${status}: ${message}`);
  accepted.set(shapeKey, shape);
  const [choice] = body.choices ?? [];
  const content = choice?.message?.content;
  const answer = Array.isArray(content) ? content.map((item) => item.text ?? '').join('') : content;
  const data = readJson(answer);
  if (!data) throw new Error(choice?.finish_reason === 'length' ? `${name} stopped before the end of its answer.` : `${name} returned unreadable JSON.`);
  return { data, usage: body.usage ?? null, model };
}

const DEFAULTS = { fetchImpl: (...args) => fetch(...args), retryDelay: 1_000, timeout: 30_000, onRequest: () => {} };

/** Reads manga pages in order, as readPages() in providers/index.js describes. */
export async function readPages({ name, config, images, options, currentIndex, previousMood, direction, ...rest }) {
  const text = `${pagesPrompt({ count: images.length, options, currentIndex, previousMood, direction })}\n\n${EXAMPLE}`;
  const { data, usage, model } = await ask({ ...DEFAULTS, ...rest, name, config, images, text, schema: PAGES_SCHEMA });
  // Without a schema, some models write numbers as text.
  const number = (value) => (typeof value === 'string' && value.trim() ? Number(value) : value);
  const pages = Array.isArray(data.pages) ? data.pages.map((page) => ({ ...page, energy: number(page?.energy), choice: number(page?.choice) })) : [];
  return { pages: checkPages({ pages }, images.length, options, name), usage, model };
}

const NUMBER_SCHEMA = { type: 'object', properties: { number: { type: 'integer' } }, required: ['number'] };

/**
 * Finds out whether a model sees pictures: `image` shows `number`, and a model that only reads text cannot know it.
 * Some providers refuse the picture, others leave it out without a word.
 */
export async function checkVision({ name, config, image, number, ...rest }) {
  const blind = `The model “${config.model}” cannot see pictures. Choose one with image input (“vision”).`;
  const text = 'Which number does this picture show? Answer only with JSON like {"number":0}. If you see no picture, answer {"number":-1}.';
  let data;
  try {
    ({ data } = await ask({ ...DEFAULTS, ...rest, name, config, images: [image], text, schema: NUMBER_SCHEMA }));
  } catch (error) {
    throw /error 4\d\d: .*(image|vision|multimodal)/i.test(error.message) ? new Error(blind) : error;
  }
  if (Number(data.number) !== number) throw new Error(blind);
}
