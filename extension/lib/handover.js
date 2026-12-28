// Moving the music between the side panel and the player window. No browser code here, so it is easy to test.
export const PLAYER_WINDOW = 'panel.html?window'; // the same page as the panel, with only the player and its controls
export const OWN_WINDOW = 'panel.html?own'; // the whole panel in a window, for browsers without a side panel

/** Where in the song to go on: the player's time if it is in this part, otherwise the part's start. */
export function resumeTime({ videoData, currentTime }, { videoId, part }) {
  return videoData?.video_id === videoId && currentTime >= part.start && currentTime < part.end ? currentTime : part.start;
}

/** What the other page needs to go on, as plain data. Null when there is nothing to go on with. */
export function packState({ reading, current, since, mode, info, paused }) {
  if (current?.preview) current = null; // a preview belongs to the editor
  if (!reading && !current) return null;
  const { tabId, windowId, origin, mood, energy, requests, reused, model, problem, nextRequest } = reading ?? {};
  return {
    reading: reading && { tabId, windowId, origin, mood, energy, requests, reused, model, problem, nextRequest, cache: [...reading.cache] },
    current, since, mode, paused,
    time: current && resumeTime(info, current),
  };
}
