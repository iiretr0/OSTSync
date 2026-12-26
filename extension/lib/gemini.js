// Gemini native Interactions API.
// https://ai.google.dev/gemini-api/docs/video-understanding#youtube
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
  if (body.status !== 'completed') throw new Error(`Gemini did not finish (status: ${body.status}).`);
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

// Songs normally take under a minute. Longer videos get more time, up to 4 minutes.
const timeLimit = (duration) => Math.min(240, Math.max(90, duration / 4)) * 1000;

// Sends one request, moving to the next model when one is busy or silent.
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
          throw new Error(`Could not reach Gemini (${error.cause?.message ?? error.message}). Check your internet, VPN or ad blocker.`);
        }
      }
      if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
    if (!result) problems.push(`${name} did not answer in ${Math.round(timeout / 1000)}s`);
    else if (result.status === 503) problems.push(`${name} is busy`);
    else if (result.status === 429) {
      const seconds = retrySeconds(result.body.error?.message);
      limitedUntil.set(limitKey, Date.now() + seconds * 1000);
      waits.push(seconds);
      problems.push(`${name} has reached its free limit`);
    } else if (result.status === 403) {
      // Seen for some public videos, every time, while the same key works for others.
      throw new Error('Gemini is not allowed to open this. If other songs work, try another upload of this song; if none do, check your key');
    } else if (!result.ok) {
      throw new Error(`Gemini error ${result.status} from ${name}: ${result.body.error?.message ?? result.statusText}`);
    } else {
      return { data: readResponse(result.body), usage: result.body.usage ?? null, model: name };
    }
  }
  const error = new Error(`No Gemini model could do it: ${problems.join('; ')}.`);
  if (waits.length === problems.length) { // every model is used up, so waiting is the only option
    error.limited = true;
    error.retryAfter = Math.min(...waits);
  }
  throw error;
}

export async function analyzeWithGemini({
  videoId, duration, apiKey, model = MODELS[0], fetchImpl = (...args) => fetch(...args),
  retryDelay = 5_000, timeout = timeLimit(duration), onProgress = () => {},
}) {
  const { data, usage, model: used } = await ask({
    models: [model, ...MODELS],
    buildBody: (name) => buildRequest(videoId, duration, name),
    apiKey, fetchImpl, retryDelay, timeout, onProgress,
  });
  return { rawParts: data.parts, usage, model: used };
}

const PAGES_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      description: 'One entry per page image, in the same order',
      items: {
        type: 'object',
        properties: {
          mood: { type: 'string', description: 'Mood of the scene in 2-6 words' },
          energy: { type: 'integer', minimum: 1, maximum: 10 },
          choice: { type: 'integer', description: 'Number of the best music part' },
        },
        required: ['mood', 'energy', 'choice'],
      },
    },
  },
  required: ['pages'],
};

const DIRECTIONS = {
  rtl: 'Panels and facing pages are read from right to left.',
  ltr: 'Panels and facing pages are read from left to right.',
  vertical: 'The images are cut from a vertical strip, read from top to bottom. A scene may start in one image and end in the next.',
};

/**
 * Reads manga pages in order (base64 JPEGs) and picks a music part for each. `options` come from listOptions(),
 * `direction` from findPages().
 */
export async function readPages({
  images, options, currentIndex = -1, previousMood = '', direction = '', apiKey, fetchImpl = (...args) => fetch(...args),
  retryDelay = 1_000, timeout = 30_000, onProgress = () => {}, onRequest,
}) {
  // Each title is written once, above its parts: with a long playlist this list is most of the request.
  const list = options.map((o, i) => {
    const heading = o.videoId === options[i - 1]?.videoId ? '' : `"${o.title}"\n`;
    return `${heading}${i}. ${o.part.feeling}, energy ${o.part.energy}`;
  }).join('\n');
  const text = `You choose background music for someone reading a comic (manga, manhwa, manhua, webtoon or other).
Above are ${images.length} page image(s) in reading order. One image may show two facing pages.
${DIRECTIONS[direction] ?? ''}
For each image, judge the mood of the scene from the drawing and any dialogue, then choose the best music part by number.
The text may be in any language and script. If you cannot read it, judge from the drawing alone. Describe the mood in English.
Keep the same part from page to page unless the mood clearly changes.
${previousMood ? `The page before these felt: ${previousMood}.` : ''}
${currentIndex >= 0 ? `Part ${currentIndex} is playing now.` : ''}
Music parts, listed under their song's title, with energy from 1 to 10:
${list}`;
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
  const pages = data.pages ?? [];
  if (pages.length !== images.length) throw new Error('Gemini did not answer for every page.');
  if (pages.some((page) => !options[page.choice] || !(page.energy >= 1 && page.energy <= 10))) throw new Error('Gemini chose a part that does not exist.');
  return { pages: pages.map(({ mood, energy, choice }) => ({ mood: String(mood), energy, choice })), usage, model };
}
