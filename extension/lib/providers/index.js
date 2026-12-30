// Who can read manga pages. Songs are always analyzed by Gemini, because only Gemini opens YouTube links.
import * as gemini from '../gemini.js';
import * as compatible from './openai-compatible.js';
import * as ollama from './ollama.js';

/**
 * `baseUrl` and `model` are suggestions for the form. Models come and go, so the reader can type another one.
 * `formats` and `quickly` are for providers that differ from what openai-compatible.js tries first.
 * `maxImages` is the most pictures the provider takes in one request.
 * `local` runs on the reader's computer: no key, no costs, and no limits, so it reads one page after the other.
 */
export const PROVIDERS = {
  gemini: { label: 'Google Gemini', name: 'Gemini', site: 'generativelanguage.googleapis.com' },
  openai: { label: 'OpenAI (ChatGPT)', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna' },
  deepseek: { label: 'DeepSeek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', formats: ['json_object', 'text'] },
  openrouter: {
    label: 'OpenRouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemma-4-26b-a4b-it:free',
    quickly: { reasoning: { effort: 'none' } },
  },
  groq: { label: 'Groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b', maxImages: 3 },
  ollama: { label: 'Local AI (Ollama)', name: 'Ollama', baseUrl: 'http://localhost:11434', model: 'qwen3.5:4b', maxImages: 1, local: true },
  custom: { label: 'Other (OpenAI-compatible)' },
};

/**
 * The chosen provider with what the reader saved for it, or Gemini when that is missing. `saved` has the choice
 * and, for each provider other than Gemini, { baseUrl, model, apiKey }. `geminiKey` is also used for songs.
 *
 * readPages({ images, options, currentIndex, previousMood, direction, onRequest }) takes base64 JPEGs in reading
 * order, and picks a music part for each: { pages: [{ mood, energy, choice }], usage, model }. When a limit is
 * reached, the error has `limited` and `retryAfter` in seconds.
 */
export function chooseReader({ provider = 'gemini', configs = {} } = {}, geminiKey = '') {
  const config = configs[provider];
  if (!config || !(provider in PROVIDERS)) {
    return {
      ...PROVIDERS.gemini, id: 'gemini', maxImages: Infinity, ready: !!geminiKey,
      readPages: (request) => gemini.readPages({ ...request, apiKey: geminiKey }),
    };
  }
  const { formats, quickly, maxImages = Infinity, local = false, name = new URL(config.baseUrl).host } = PROVIDERS[provider];
  const all = { name, config: { ...config, formats, quickly } };
  const api = local ? ollama : compatible;
  return {
    id: provider, name, maxImages, local, baseUrl: config.baseUrl, site: new URL(config.baseUrl).host, ready: true,
    readPages: (request) => api.readPages({ ...request, ...all }),
    checkVision: (request) => api.checkVision({ ...request, ...all }),
  };
}
