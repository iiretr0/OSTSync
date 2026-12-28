// Gemini native Interactions API.
// https://ai.google.dev/gemini-api/docs/video-understanding#youtube
import { PAGES_SCHEMA, checkPages, pagesPrompt } from './pages.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

const SCHEMA = {
  type: 'object',
  properties: {
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'string', description: 'Start time as MM:SS' },
          end: { type: 'string', description: 'End time as MM:SS' },
          feeling: { type: 'string', description: 'Feeling in 2-6 words' },
          energy: { type: 'integer', minimum: 1, maximum: 10 },
          canLoop: { type: 'boolean', description: 'True if the end leads naturally back into the start' },
        },
        required: ['start', 'end', 'feeling', 'energy', 'canLoop'],
      },
    },
  },
  required: ['parts'],
};

const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function buildRequest(videoId, duration, model) {
  return {
    model,
    store: false,
    input: [
      {
        type: 'video',
        uri: `https://www.youtube.com/watch?v=${videoId}`,
        resolution: 'low',
        processing: 'static', // listen to the whole song instead of skimming a transcript
      },
      {
        type: 'text',
        text: `This video is ${clock(duration)} long. Its music will be used as a reading soundtrack.
Listen to the audio and split the whole video into consecutive parts wherever the music clearly changes
(intro, build-up, drop, quiet section, ending). Judge the music, not the pictures.
The song may be in any language. Describe each feeling in English.
Aim for parts of 15 seconds or more, with no overlaps and no gaps.
Use MM:SS times and never go past ${clock(duration)}.`,
      },
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA },
  };
}

export function readResponse(body) {
  if (body.status !== 'completed') throw new Error(`Gemini did not finish (status: ${body.status}${body.error?.message ? `, ${body.error.message}` : ''}).`);
  const text = (body.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .filter((item) => item.type === 'text')
    .map((item) => item.text)
    .join('');
  try { return JSON.parse(text); } catch { throw new Error('Gemini returned unreadable JSON.'); }
}

// Tried in this order. All have a free tier, and each has its own limits. The lightest goes first
// because its free limits last longest: gemini-3.8-flash allows only 20 free requests per day.
export const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];

const limitedUntil = new Map(); // "key model" -> time when a used-up model can be tried again

/** Seconds from "Please retry in 19h7m52s". One minute when Gemini does not say. */
export function retrySeconds(message) {
  const [, h = 0, m = 0, s = 0] = String(message).match(/retry in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i) ?? [];
  return Number(h) * 3600 + Number(m) * 60 + Math.ceil(Number(s)) || 60;
}

// Gemini's answers when it will not process something because of what is in it. Asking again does not help.
// https://ai.google.dev/gemini-api/docs/api-errors
const REFUSALS = ['safety', 'recitation', 'language', 'prohibited_content', 'spii', 'blocklist', 'content_blocked'];

// Songs normally take under a minute. Longer videos get more time, up to 4 minutes.
const timeLimit = (duration) => Math.min(240, Math.max(90, duration / 4)) * 1000;

/**
 * Sends one request, moving to the next model when one is busy, silent or fails. When none could do it, the error
 * has `limited` and `retryAfter` if all are used up, or `temporary` if the same request may work a little later.
 */
async function ask({ models, buildBody, apiKey, fetchImpl, retryDelay, timeout, onProgress, onRequest = () => {} }) {
  const send = async (name) => {
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildBody(name)),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text(); // inside the time limit too
    let body = {};
    try { body = JSON.parse(text); } catch { /* reported below through the status */ }
    if (Array.isArray(body)) body = body[0] ?? {}; // some errors arrive inside a list
    return { ok: response.ok, status: response.status, statusText: response.statusText, body };
  };
  const problems = [];
  const waits = []; // seconds until each used-up model is available again
  let temporary = false;
  let refusals = 0;
  for (const name of new Set(models)) {
    const limitKey = `${apiKey} ${name}`;
    const blockedFor = Math.ceil(((limitedUntil.get(limitKey) ?? 0) - Date.now()) / 1000);
    if (blockedFor > 0) {
      waits.push(blockedFor);
      problems.push(`${name} has reached its free limit`);
      continue;
    }
    let result;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        onProgress(attempt === 1 ? `Asking ${name}` : `Trying ${name} once more`);
        onRequest(name);
        result = await send(name);
        if (result.status !== 503) break;
      } catch (error) {
        if (error.name === 'TimeoutError') { result = null; break; }
        if (attempt === 2) {
          const message = `Could not reach Gemini (${error.cause?.message ?? error.message}). Check your internet, VPN or ad blocker.`;
          throw Object.assign(new Error(message), { temporary: true });
        }
      }
      if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
    const { code, message = result?.statusText } = result?.body.error ?? {};
    if (!result) {
      temporary = true;
      problems.push(`${name} did not answer in ${Math.round(timeout / 1000)}s`);
    } else if (result.status === 503) {
      temporary = true;
      problems.push(`${name} is busy`);
    } else if (REFUSALS.includes(code)) {
      refusals++;
      problems.push(`${name} refused it (${code})`);
    } else if (result.status === 429) {
      const seconds = retrySeconds(message);
      limitedUntil.set(limitKey, Date.now() + seconds * 1000);
      waits.push(seconds);
      problems.push(`${name} has reached its free limit`);
    } else if (result.status === 403) {
      // Seen for some public videos, every time, while the same key works for others.
      throw new Error('Gemini is not allowed to open this. If other songs work, try another upload of this song; if none do, check your key');
    } else if ([401, 402].includes(result.status) || /api key/i.test(message)) { // no model will accept this key
      throw new Error(`Gemini error ${result.status} from ${name}: ${message}`);
    } else if (!result.ok) {
      // Also for 400: Gemini sometimes calls a YouTube link invalid, and accepts the same request a moment later.
      temporary = true;
      problems.push(`${name} gave error ${result.status} (${message})`);
    } else {
      try {
        return { data: readResponse(result.body), usage: result.body.usage ?? null, model: name };
      } catch (error) {
        temporary = true;
        problems.push(`${name}: ${error.message.replace(/\.$/, '')}`);
      }
    }
  }
  if (refusals && refusals === problems.length) throw new Error('Gemini refuses to process this because of its content. For a song, try another upload of it.');
  const error = Object.assign(new Error(`No Gemini model could do it: ${problems.join('; ')}.`), { temporary });
  if (waits.length === problems.length) { // every model is used up, so waiting is the only option
    error.limited = true;
    error.retryAfter = Math.min(...waits);
  }
  throw error;
}

/** `patience` multiplies the time each model gets, for a song that took too long before. */
export async function analyzeWithGemini({
  videoId, duration, apiKey, model = MODELS[0], fetchImpl = (...args) => fetch(...args),
  retryDelay = 5_000, patience = 1, timeout = timeLimit(duration) * patience, onProgress = () => {},
}) {
  const { data, usage, model: used } = await ask({
    models: [model, ...MODELS],
    buildBody: (name) => buildRequest(videoId, duration, name),
    apiKey, fetchImpl, retryDelay, timeout, onProgress,
  });
  return { rawParts: data.parts, usage, model: used };
}

/** Reads manga pages in order, as readPages() in providers/index.js describes. */
export async function readPages({
  images, options, currentIndex, previousMood, direction, apiKey, fetchImpl = (...args) => fetch(...args),
  retryDelay = 1_000, timeout = 30_000, onProgress = () => {}, onRequest,
}) {
  const text = pagesPrompt({ count: images.length, options, currentIndex, previousMood, direction });
  const { data, usage, model } = await ask({
    models: MODELS,
    buildBody: (name) => ({
      model: name,
      store: false,
      input: [...images.map((data) => ({ type: 'image', data, mime_type: 'image/jpeg' })), { type: 'text', text }],
      response_format: { type: 'text', mime_type: 'application/json', schema: PAGES_SCHEMA },
    }),
    apiKey, fetchImpl, retryDelay, timeout, onProgress, onRequest,
  });
  return { pages: checkPages(data, images.length, options, 'Gemini'), usage, model };
}
