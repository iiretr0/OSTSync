import http from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeWithGemini } from '../extension/lib/gemini.js';
import { fakeParts } from '../extension/lib/fake.js';
import { parseVideoId, validateParts } from '../extension/lib/parts.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
};

export function createServer({ fake, apiKey, model, dataDir, analyze = analyzeWithGemini }) {
  const running = new Map(); // video ID -> promise, so a double click costs one request

  const progress = new Map(); // video ID -> what is happening now

  async function analyzeSong(videoId, duration) {
    const file = path.join(dataDir, `${videoId}.json`);
    if (!fake) {
      try {
        return { ...JSON.parse(await readFile(file, 'utf8')), source: 'saved' };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (!apiKey) throw new Error('No GEMINI_API_KEY. Copy .env.example to .env and add your key.');
    }
    const { rawParts, usage, model: usedModel } = fake
      ? { rawParts: fakeParts(duration), usage: null, model: 'fake' }
      : await analyze({
        videoId, duration, apiKey, model,
        onProgress: (text) => { progress.set(videoId, text); console.log(`${videoId}: ${text}`); },
      });
    const song = { videoId, duration, model: usedModel, usage, ...validateParts(rawParts, duration) };
    if (!fake) {
      await mkdir(dataDir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(song, null, 2));
      await rename(`${file}.tmp`, file);
    }
    return { ...song, source: fake ? 'fake' : 'gemini' };
  }

  return http.createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        'Content-Type': type,
        // YouTube needs the Referer header; without it the player shows error 153.
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      res.end(body);
    };
    const json = (status, value) => send(status, 'application/json', JSON.stringify(value));
    try {
      // Stop other websites from using this server (and the key's quota).
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return json(403, { error: 'Local use only.' });
      const page = PAGES[req.url.split('?')[0]];
      if (req.method === 'GET' && page) {
        return send(200, `${page[1]}; charset=utf-8`, await readFile(path.join(ROOT, 'public', page[0])));
      }
      if (req.method === 'GET' && req.url.startsWith('/api/progress/')) {
        return json(200, { text: progress.get(req.url.slice('/api/progress/'.length)) ?? null });
      }
      if (req.method === 'POST' && req.url === '/api/analyze') {
        if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Send JSON.' });
        let text = '';
        for await (const chunk of req) {
          text += chunk;
          if (text.length > 10_000) return json(413, { error: 'Request too large.' });
        }
        const body = JSON.parse(text);
        const videoId = parseVideoId(body.videoId);
        if (!videoId || !(body.duration > 0)) return json(400, { error: 'A video ID and its length are required.' });
        if (!running.has(videoId)) {
          running.set(videoId, analyzeSong(videoId, body.duration).finally(() => { running.delete(videoId); progress.delete(videoId); }));
        }
        return json(200, await running.get(videoId));
      }
      json(404, { error: 'Not found.' });
    } catch (error) {
      console.error(error.message);
      json(500, { error: error.message });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const fake = process.env.FAKE === '1';
  createServer({
    fake,
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    dataDir: path.join(ROOT, 'data', 'songs'),
  }).listen(port, '127.0.0.1', () => console.log(`Open http://localhost:${port}${fake ? ' (fake song data)' : ''}`));
}
