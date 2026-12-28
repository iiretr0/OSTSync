// Rules for choosing and changing music. No browser code here, so it is easy to test.
export const DEFAULT_COOLDOWN = 15; // seconds
export const MAX_COOLDOWN = 3600;
const BIG_ENERGY_CHANGE = 4;

export function listOptions(songs) {
  return songs.flatMap((song) => song.parts.map((part) => ({ videoId: song.videoId, title: song.title ?? song.videoId, part })));
}

export const sameOption = (a, b) => !!a && !!b && a.videoId === b.videoId && a.part.start === b.part.start;

/** Avoids jumpy music: seconds until a fresh part gives way to `next`. A big change of energy never waits. */
export function cooldownLeft(current, next, playedSeconds, cooldown = DEFAULT_COOLDOWN) {
  if (!current || Math.abs(current.part.energy - next.part.energy) >= BIG_ENERGY_CHANGE) return 0;
  return Math.max(0, cooldown - playedSeconds);
}

/** The cooldown that the reader typed or saved, in whole seconds. Null if it is not a number. */
export function readCooldown(value) {
  const seconds = String(value ?? '').trim() === '' ? NaN : Number(value);
  return Number.isFinite(seconds) ? Math.min(MAX_COOLDOWN, Math.max(0, Math.round(seconds))) : null;
}

export const shouldSwitch = (current, next, playedSeconds, cooldown) => !sameOption(current, next) && cooldownLeft(current, next, playedSeconds, cooldown) === 0;

/** Moods the reader can choose by hand, as energy. */
export const MOODS = { calm: 2, tense: 5, intense: 9 };
const QUIET = 3; // when nothing is known about the page

/**
 * The part closest to an energy, for when Gemini does not choose. Parts that can loop come first, because this
 * part may play for long. Equally close: the one playing now, then the first in the list. Null without parts.
 */
export function closestPart(options, energy = QUIET, current = null) {
  const loops = options.filter((o) => o.part.canLoop);
  const distance = (o) => Math.abs(o.part.energy - energy) - (sameOption(o, current) ? 0.5 : 0);
  return (loops.length ? loops : options).toSorted((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** What to play for a page's answer. Its song may have turned out to be unplayable since. */
export const playableChoice = ({ option, energy }, options) => options.find((o) => sameOption(o, option)) ?? closestPart(options, energy);

/** When a part that cannot loop ends: the closest loopable part, same song first. */
export function afterEnd(current, options) {
  const distance = (o) => Math.abs(o.part.energy - current.part.energy) + (o.videoId === current.videoId ? 0 : 0.5);
  return options.filter((o) => o.part.canLoop).sort((a, b) => distance(a) - distance(b))[0] ?? current;
}

/**
 * Which pages to send next: the one in view if it has no answer, plus upcoming ones without one.
 * Upcoming pages that could not be loaded are left out until they are in view, where they can be captured.
 * Waits until two are missing (or the very next one is), so pages travel together and save requests. Not when
 * requests are `free`.
 */
export function pagesToRead(page, answered, failed, free = false) {
  const missing = page.ahead.filter(({ key }) => !answered.has(key) && !failed.has(key));
  if (!answered.has(page.key)) return [page, ...missing];
  return free || missing.length >= 2 || (missing.length && missing[0] === page.ahead[0]) ? missing : [];
}
