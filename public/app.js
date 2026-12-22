const $ = (id) => document.getElementById(id);
const VOLUME = 70;
const FADE_MS = 600;
const ERRORS = {
  2: 'That video link is not valid.',
  5: 'YouTube could not play this video here.',
  100: 'This video is private or was removed.',
  101: 'The owner does not allow this video to be embedded.',
  150: 'The owner does not allow this video to be embedded.',
  153: 'YouTube did not receive the Referer header (error 153).',
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const say = (text) => { $('status').textContent = text; };

let player;
let playerError = null;
let active = null; // the part being played
let run = 0;       // goes up on each new action, which cancels older ones

const isPlaying = () => player.getPlayerState() === YT.PlayerState.PLAYING;

async function fade(to, id) {
  const from = player.getVolume();
  for (let step = 1; step <= 12 && id === run; step++) {
    player.setVolume(Math.round(from + ((to - from) * step) / 12));
    await wait(FADE_MS / 12);
  }
}

// Ads and buffering are not PLAYING, so this also waits those out.
async function untilPlaying(id, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (id === run) {
    if (playerError) throw new Error(playerError);
    if (isPlaying() && player.getDuration() > 0) return true;
    if (Date.now() > deadline) throw new Error('The video did not start. Press play in the player, then try again.');
    await wait(100);
  }
  return false;
}

async function playPart(part, row) {
  const id = ++run;
  active = null;
  try {
    if (isPlaying()) await fade(0, id);
    if (id !== run) return;
    player.setVolume(0);
    player.seekTo(part.start, true);
    player.playVideo();
    say('Waiting for YouTube…');
    if (!(await untilPlaying(id))) return;
    document.querySelectorAll('tr.active').forEach((el) => el.classList.remove('active'));
    row.classList.add('active');
    say(`Playing ${clock(part.start)}–${clock(part.end)}: ${part.feeling}`);
    await fade(VOLUME, id);
    if (id === run) active = part;
  } catch (error) {
    if (id === run) { player.setVolume(VOLUME); say(error.message); }
  }
}

// At the end of a part: loop it with a short fade, or fade out and pause.
setInterval(async () => {
  if (!active || !isPlaying()) return;
  const part = active;
  if (player.getCurrentTime() < part.end - FADE_MS / 1000 - 0.2) return;
  const id = run;
  active = null;
  await fade(0, id);
  if (id !== run) return;
  if (!part.canLoop) {
    player.pauseVideo();
    player.setVolume(VOLUME);
    return say('Part finished.');
  }
  player.seekTo(part.start, true);
  try {
    if (!(await untilPlaying(id))) return;
    await fade(VOLUME, id);
    if (id === run) active = part;
  } catch (error) { if (id === run) { player.setVolume(VOLUME); say(error.message); } }
}, 100);

function show(song) {
  const label = { fake: 'Fake data', saved: 'Loaded from the saved analysis', gemini: `Analyzed by ${song.model}` }[song.source];
  const tokens = song.source === 'gemini' && song.usage ? `, ${song.usage.total_tokens} tokens` : '';
  say(`${label}: ${song.parts.length} parts, video length ${clock(song.duration)}${tokens}.`);
  $('warnings').replaceChildren(...song.warnings.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  $('parts').replaceChildren(...song.parts.map((part) => {
    const row = document.createElement('tr');
    for (const text of [`${clock(part.start)}–${clock(part.end)}`, part.feeling, `${part.energy}/10`, part.canLoop ? 'yes' : 'no']) {
      row.insertCell().textContent = text;
    }
    const button = Object.assign(document.createElement('button'), { textContent: 'Play' });
    button.onclick = () => playPart(part, row);
    row.insertCell().append(button);
    return row;
  }));
  document.querySelector('table').hidden = false;
}

// Shows what the server is doing and for how long. Returns a function that stops it.
function showProgress(videoId) {
  const started = Date.now();
  let done = false;
  (async () => {
    while (!done) {
      const { text } = await fetch(`/api/progress/${videoId}`).then((r) => r.json()).catch(() => ({}));
      if (!done) say(`${text ?? 'Analyzing the song'}… (${Math.round((Date.now() - started) / 1000)}s)`);
      await wait(1000);
    }
  })();
  return () => { done = true; };
}

$('form').onsubmit = async (event) => {
  event.preventDefault();
  const link = $('link').value.trim();
  const videoId = link.match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/|^)([\w-]{11})(?:[?&#/]|$)/)?.[1];
  if (!videoId) return say('That is not a YouTube video link.');
  const id = ++run;
  active = null;
  playerError = null;
  document.querySelector('table').hidden = true;
  $('warnings').replaceChildren();
  $('analyze').disabled = true;
  let stopProgress = () => {};
  try {
    // The player only knows the real length once the video itself has started.
    say('Starting the video to read its real length…');
    player.setVolume(VOLUME);
    player.loadVideoById(videoId);
    if (!(await untilPlaying(id))) return;
    const duration = player.getDuration();
    player.pauseVideo();
    stopProgress = showProgress(videoId);
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId, duration }),
    });
    const song = await response.json();
    stopProgress();
    if (!response.ok) throw new Error(song.error);
    show(song);
  } catch (error) {
    stopProgress();
    say(error.message);
  } finally {
    $('analyze').disabled = false;
  }
};

window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('player', {
    playerVars: { origin: location.origin, playsinline: 1 },
    events: {
      onReady: () => { $('analyze').disabled = false; say('Ready.'); },
      onError: ({ data }) => { playerError = ERRORS[data] ?? `YouTube error ${data}.`; say(playerError); },
      onAutoplayBlocked: () => say('Your browser blocked autoplay. Press play in the player.'),
    },
  });
};
const script = document.createElement('script');
script.src = 'https://www.youtube.com/iframe_api';
script.onerror = () => say('Could not load the YouTube player. Check your connection or ad blocker.');
document.head.append(script);
