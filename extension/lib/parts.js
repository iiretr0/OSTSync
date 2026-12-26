// Song parts: parsing links and checking what the model returned.
const END_TOLERANCE = 2; // seconds a final timestamp may overshoot through rounding

export function parseVideoId(input) {
  const text = String(input ?? '').trim();
  if (/^[\w-]{11}$/.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com') {
    id = url.searchParams.get('v') ?? url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
  }
  return /^[\w-]{11}$/.test(id ?? '') ? id : null;
}

/** "1:05" or "1:02:03" -> seconds. Anything else -> NaN. */
export function parseTime(value) {
  if (!/^\d+(:[0-5]?\d){1,2}(\.\d+)?$/.test(String(value))) return NaN;
  return String(value).split(':').reduce((total, n) => total * 60 + Number(n), 0);
}

/** Drops unusable parts and explains every change, so bad data is never hidden. */
export function validateParts(rawParts, duration) {
  if (!(duration > 0)) throw new Error('The real video length is required.');
  if (!Array.isArray(rawParts)) throw new Error('Expected a list of parts.');
  const warnings = [];
  const candidates = [];

  rawParts.forEach((raw, i) => {
    const name = `Part ${i + 1} (${raw?.start}-${raw?.end})`;
    const start = parseTime(raw?.start);
    let end = parseTime(raw?.end);
    const feeling = String(raw?.feeling ?? '').trim();
    if (end > duration && end <= duration + END_TOLERANCE) end = duration;
    let problem = null;
    if (Number.isNaN(start) || Number.isNaN(end)) problem = 'unreadable time';
    else if (start >= end) problem = 'it ends before it starts';
    else if (end > duration) problem = `it goes past the real length (${duration.toFixed(1)}s)`;
    else if (!Number.isInteger(raw.energy) || raw.energy < 1 || raw.energy > 10) problem = 'energy is not 1-10';
    else if (!feeling) problem = 'no feeling given';
    else if (typeof raw.canLoop !== 'boolean') problem = 'no loop answer given';
    if (problem) warnings.push(`${name} dropped: ${problem}.`);
    else candidates.push({ start, end, feeling, energy: raw.energy, canLoop: raw.canLoop });
  });

  candidates.sort((a, b) => a.start - b.start);
  const parts = [];
  for (const part of candidates) {
    const previousEnd = parts.at(-1)?.end ?? 0;
    if (part.start < previousEnd) {
      warnings.push(`Part at ${part.start}s dropped: it overlaps the one before it.`);
      continue;
    }
    if (part.start - previousEnd > 5) warnings.push(`Nothing covers ${previousEnd}s-${part.start}s.`);
    parts.push(part);
  }
  if (!parts.length) throw new Error(`No usable parts. ${warnings.join(' ')}`);
  if (duration - parts.at(-1).end > 5) warnings.push(`Nothing covers ${parts.at(-1).end}s to the end.`);
  return { parts, warnings };
}

export function parsePlaylistId(input) {
  let url;
  try { url = new URL(String(input ?? '').trim()); } catch { return null; }
  if (!/^((www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(url.hostname)) return null;
  const id = url.searchParams.get('list') ?? '';
  // "RD..." mixes are made for one viewer and cannot be read.
  return /^[\w-]{12,}$/.test(id) && !id.startsWith('RD') ? id : null;
}

/** Reads exported songs, or one saved analysis from data/songs. */
export function importSongs(text) {
  const data = JSON.parse(text);
  return (Array.isArray(data) ? data : [data]).map((song) => {
    const videoId = parseVideoId(song?.videoId);
    if (!videoId) throw new Error('a song has no valid video ID');
    const { duration } = song;
    if (!(duration > 0) || !Array.isArray(song.parts) || !song.parts.length) throw new Error(`${videoId} has no usable parts`);
    const parts = song.parts.map(({ start, end, feeling, energy, canLoop }) => ({ start, end, feeling, energy, canLoop }))
      .sort((a, b) => a.start - b.start);
    parts.forEach((p, i) => {
      const valid = p.start >= (parts[i - 1]?.end ?? 0) && p.end > p.start && p.end <= duration && typeof p.feeling === 'string'
        && Number.isInteger(p.energy) && p.energy >= 1 && p.energy <= 10 && typeof p.canLoop === 'boolean';
      if (!valid) throw new Error(`${videoId}, part ${i + 1} is not valid`);
    });
    const analyzedAt = Number.isFinite(song.analyzedAt) ? song.analyzedAt : undefined; // older files have none
    const edited = song.edited === true || undefined;
    return { videoId, title: String(song.title ?? videoId), duration, parts, warnings: [], model: song.model, analyzedAt, edited };
  });
}

/** 187.361 -> "3:07.36". Rounded down, so that the last part never goes past the end of the song. */
export function timeText(seconds) {
  const hundredths = Math.floor(seconds * 100 + 1e-6);
  const rest = hundredths % 6000;
  const fraction = rest % 100 ? `.${String(rest % 100).padStart(2, '0').replace(/0$/, '')}` : '';
  return `${Math.floor(hundredths / 6000)}:${String(Math.floor(rest / 100)).padStart(2, '0')}${fraction}`;
}

const MIN_EDIT_SECONDS = 3; // the music fades in and out, so shorter parts are hardly heard

/**
 * Checks parts while they are edited. In `draft`, times are text ("1:05").
 * Returns the parts with times in seconds, and for each one its problems: { field: explanation }.
 */
export function checkEdits(draft, duration) {
  const parts = draft.map(({ start, end, feeling, energy, canLoop }) => ({
    start: parseTime(String(start).trim()), end: parseTime(String(end).trim()), feeling: String(feeling).trim(), energy: Number(energy), canLoop: !!canLoop,
  }));
  const problems = parts.map(({ start, end, feeling, energy }) => {
    const found = {};
    if (Number.isNaN(start)) found.start = 'Write the start like 1:05.';
    if (Number.isNaN(end)) found.end = 'Write the end like 1:05.';
    else if (end > duration) found.end = `The song ends at ${timeText(duration)}.`;
    else if (end <= start) found.end = 'The end must come after the start.';
    else if (end - start < MIN_EDIT_SECONDS) found.end = `Make it at least ${MIN_EDIT_SECONDS} seconds long.`;
    if (!feeling) found.feeling = 'Describe the feeling.';
    if (!Number.isInteger(energy) || energy < 1 || energy > 10) found.energy = 'Energy goes from 1 to 10.';
    return found;
  });
  const order = parts.map((part, i) => i).filter((i) => parts[i].end > parts[i].start).sort((a, b) => parts[a].start - parts[b].start);
  order.forEach((i, n) => {
    const before = parts[order[n - 1]];
    if (before && parts[i].start < before.end) problems[i].start ??= `Overlaps the part that ends at ${timeText(before.end)}.`;
  });
  return { parts, problems, valid: problems.every((found) => !Object.keys(found).length) };
}

export const OLD_AFTER_DAYS = 30;
/** Old analyses are only marked, never redone alone, because that uses up Gemini's limits. No date: not old. */
export const isOld = (song, now) => !!song.parts && now - song.analyzedAt > OLD_AFTER_DAYS * 86_400_000;

/** A song that YouTube refused keeps its parts, but is not chosen until it has played again. */
export const isPlayable = (song) => !!song?.parts && !song.skipped;

/** What is saved: analyzed songs, and how many of them are not in the list. */
export function countSaved(songs, queue) {
  const analyzed = Object.keys(songs).filter((id) => songs[id].parts);
  return { analyzed: analyzed.length, unlisted: analyzed.filter((id) => !queue.includes(id)).length };
}

/** 512 -> "1 KB", 2500000 -> "2.5 MB" */
export const sizeText = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
