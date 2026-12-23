// Rules for choosing and changing music. No browser code here, so it is easy to test.
const MIN_PLAY_SECONDS = 15;
const BIG_ENERGY_CHANGE = 4;

export function listOptions(songs) {
  return songs.flatMap((song) => song.parts.map((part) => ({ videoId: song.videoId, title: song.title ?? song.videoId, part })));
}

export const sameOption = (a, b) => !!a && !!b && a.videoId === b.videoId && a.part.start === b.part.start;

/** Avoids jumpy music: a fresh part only gives way to a big change of energy. */
export function shouldSwitch(current, next, playedSeconds) {
  if (!current) return true;
  if (sameOption(current, next)) return false;
  return playedSeconds >= MIN_PLAY_SECONDS || Math.abs(current.part.energy - next.part.energy) >= BIG_ENERGY_CHANGE;
}

/** When a part that cannot loop ends: the closest loopable part, same song first. */
export function afterEnd(current, options) {
  const distance = (o) => Math.abs(o.part.energy - current.part.energy) + (o.videoId === current.videoId ? 0 : 0.5);
  return options.filter((o) => o.part.canLoop).sort((a, b) => distance(a) - distance(b))[0] ?? current;
}

/**
 * Which pages to send next: the one in view if it is unknown, plus unknown upcoming ones.
 * Waits until two are missing (or the very next one is), so pages travel together and save requests.
 */
export function pagesToRead(page, known) {
  const missing = page.ahead.filter((next) => !known(next.key));
  if (!known(page.key)) return [page, ...missing];
  return missing.length >= 2 || (missing.length && missing[0] === page.ahead[0]) ? missing : [];
}
