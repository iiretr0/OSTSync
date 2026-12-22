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

// Used in this order when the chosen model is busy. All have a free tier.
const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];

// Pages need a quick answer, so the lightest model goes first.
const PAGE_MODELS = [...FALLBACK_MODELS].reverse();

// Songs normally take under a minute. Longer videos get more time, up to 4 minutes.
const timeLimit = (duration) => Math.min(240, Math.max(90, duration / 4)) * 1000;

// Sends one request, moving to the next model when one is busy or silent.
async function ask({ models, buildBody, apiKey, fetchImpl, retryDelay, timeout, onProgress }) {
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
    return { ok: response.ok, status: response.status, statusText: response.statusText, body };
  };
  const problems = [];
  for (const name of new Set(models)) {
    let result;
    try {
      onProgress(`Asking ${name}`);
      result = await send(name);
      if (result.status === 503) {
        onProgress(`${name} is busy, trying it once more`);
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
        result = await send(name);
      }
    } catch (error) {
      if (error.name !== 'TimeoutError') throw new Error(`Could not reach Gemini: ${error.cause?.message ?? error.message}`);
      problems.push(`${name} did not answer in ${Math.round(timeout / 1000)}s`);
      continue;
    }
    if (result.status === 503) {
      problems.push(`${name} is busy`);
      continue;
    }
    if (!result.ok) {
      const detail = result.body.error?.message ?? result.statusText;
      const limited = result.status === 429;
      const error = new Error(limited
        ? `Gemini free-tier limit reached for ${name}. Try again later. (${detail})`
        : `Gemini error ${result.status} from ${name}: ${detail}`);
      error.limited = limited;
      throw error;
    }
    return { data: readResponse(result.body), usage: result.body.usage ?? null, model: name };
  }
  throw new Error(`No Gemini model could do it: ${problems.join('; ')}. Try again in a few minutes.`);
}

export async function analyzeWithGemini({
  videoId, duration, apiKey, model = FALLBACK_MODELS[0], fetchImpl = (...args) => fetch(...args),
  retryDelay = 5_000, timeout = timeLimit(duration), onProgress = () => {},
}) {
  const { data, usage, model: used } = await ask({
    models: [model, ...FALLBACK_MODELS],
    buildBody: (name) => buildRequest(videoId, duration, name),
    apiKey, fetchImpl, retryDelay, timeout, onProgress,
  });
  return { rawParts: data.parts, usage, model: used };
}

const PAGE_SCHEMA = {
  type: 'object',
  properties: {
    mood: { type: 'string', description: 'Mood of the scene in 2-6 words' },
    energy: { type: 'integer', minimum: 1, maximum: 10 },
    choice: { type: 'integer', description: 'Number of the best music part' },
  },
  required: ['mood', 'energy', 'choice'],
};

/** Reads one manga page (base64 JPEG) and picks a music part. `options` come from listOptions(). */
export async function readPage({
  image, options, currentIndex = -1, previousMood = '', apiKey, fetchImpl = (...args) => fetch(...args),
  retryDelay = 1_000, timeout = 20_000, onProgress = () => {},
}) {
  const list = options.map((o, i) => `${i}. "${o.title}": ${o.part.feeling}, energy ${o.part.energy}/10`).join('\n');
  const text = `You choose background music for someone reading this manga page.
Judge the mood of the scene from the drawing and any dialogue, then choose the best music part by number.
${previousMood ? `The previous page felt: ${previousMood}.` : ''}
${currentIndex >= 0 ? `Part ${currentIndex} is playing. Keep it unless the mood has clearly changed.` : ''}
Music parts:
${list}`;
  const { data, usage, model } = await ask({
    models: PAGE_MODELS,
    buildBody: (name) => ({
      model: name,
      store: false,
      input: [{ type: 'image', data: image, mime_type: 'image/jpeg' }, { type: 'text', text }],
      response_format: { type: 'text', mime_type: 'application/json', schema: PAGE_SCHEMA },
    }),
    apiKey, fetchImpl, retryDelay, timeout, onProgress,
  });
  if (!options[data.choice] || !(data.energy >= 1 && data.energy <= 10)) throw new Error('Gemini chose a part that does not exist.');
  return { mood: String(data.mood), energy: data.energy, choice: data.choice, usage, model };
}
