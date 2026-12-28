// Folders of songs, one for each playlist: { name, list, ids }. `list` is the playlist's ID, if it came from one.
// A song can be in several folders. No browser code here, so it is easy to test. Nothing is changed in place.
export const LOOSE = 'My songs'; // songs that came without a playlist
export const MAX_NAME = 80;

const cleanName = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME).trim();
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
export const findFolder = (folders, name) => folders.find((folder) => same(folder.name, cleanName(name)));

/** The name, or "name 2" and so on when another folder has it. */
export function freeName(folders, wanted) {
  const name = cleanName(wanted) || 'New folder';
  for (let n = 1; ; n++) {
    const found = n === 1 ? name : `${name.slice(0, MAX_NAME - 5).trim()} ${n}`;
    if (!folders.some((folder) => same(folder.name, found))) return found;
  }
}

/** Adds songs to the folder with this name, which is made if there is none. */
export function addSongs(folders, name, ids) {
  const target = findFolder(folders, name);
  if (!target) return [...folders, { name: freeName(folders, name), ids: [...new Set(ids)] }];
  return folders.map((folder) => (folder === target ? { ...folder, ids: [...new Set([...folder.ids, ...ids])] } : folder));
}

/**
 * Puts a playlist in its own folder, or adds its new songs to the folder it already has, even if that was renamed.
 * Songs that were loose until now move into it. Returns the folders and the name of this one.
 */
export function addPlaylist(folders, { list, title, ids }) {
  const known = folders.find((folder) => folder.list === list)
    ?? folders.find((folder) => !folder.list && title && folder.name !== LOOSE && same(folder.name, cleanName(title))); // for example imported
  const name = known?.name ?? freeName(folders, title || 'Playlist');
  const added = addSongs(folders, name, ids).map((folder) => (folder.name === name ? { ...folder, list } : folder));
  return { name, folders: name === LOOSE ? added : removeSongs(added, LOOSE, ids) };
}

/** Takes songs out of a folder. A folder without songs goes away. */
export function removeSongs(folders, name, ids) {
  return folders.map((folder) => (folder.name === name ? { ...folder, ids: folder.ids.filter((id) => !ids.includes(id)) } : folder))
    .filter((folder) => folder.ids.length);
}

export function moveSong(folders, id, from, to) {
  return from === to ? folders : removeSongs(addSongs(folders, to, [id]), from, [id]);
}

/** Why a folder cannot get this name, or '' if it can. */
export function nameProblem(folders, name, wanted) {
  if (!cleanName(wanted)) return 'Write a name.';
  const other = findFolder(folders, wanted);
  return other && other.name !== name ? `There is already a folder called “${other.name}”.` : '';
}

export const renameFolder = (folders, name, wanted) => folders.map((folder) => (folder.name === name ? { ...folder, name: cleanName(wanted) } : folder));

/** All songs in the folders. The ones in `before` keep their order. */
export function songList(folders, before = []) {
  const ids = new Set(folders.flatMap((folder) => folder.ids));
  return [...new Set([...before.filter((id) => ids.has(id)), ...ids])];
}

/** The saved folders, made to fit the saved list of songs. Older versions only have the list. */
export function openFolders(folders, queue) {
  const kept = folders.map((folder) => ({ ...folder, ids: folder.ids.filter((id) => queue.includes(id)) })).filter((folder) => folder.ids.length);
  const placed = new Set(kept.flatMap((folder) => folder.ids));
  const loose = queue.filter((id) => !placed.has(id));
  return loose.length ? addSongs(kept, LOOSE, loose) : kept;
}

export const foldersOf = (folders, id) => folders.filter((folder) => folder.ids.includes(id)).map((folder) => folder.name);

/**
 * Puts imported songs in the folders written in their file. Files from before there were folders say nothing:
 * then a song stays where it is, and a new one goes into a folder named after the file.
 */
export function placeImported(folders, songs, fileName) {
  const base = fileName.replace(/\.json$/i, '').replace(/ ?\(\d+\)$/, ''); // "songs (1).json" is a second download
  const fallback = /^(ostsync|manga-music)-songs$/i.test(base) ? LOOSE : base || LOOSE;
  let placed = folders;
  for (const { videoId, folders: names } of songs) {
    if (names.length) for (const name of names) placed = addSongs(placed, name, [videoId]);
    else if (!foldersOf(folders, videoId).length) placed = addSongs(placed, fallback, [videoId]);
  }
  return placed;
}

/** The playlist's title, as YouTube tells anyone who embeds it. Null if it does not say. */
export async function playlistTitle(list, fetchImpl = fetch) {
  const address = encodeURIComponent(`https://www.youtube.com/playlist?list=${list}`);
  try {
    const response = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${address}`, { credentials: 'omit', signal: AbortSignal.timeout(5_000) });
    return response.ok ? cleanName((await response.json()).title) || null : null;
  } catch { return null; }
}
