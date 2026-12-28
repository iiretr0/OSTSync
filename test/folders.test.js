import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOSE, MAX_NAME, addPlaylist, addSongs, findFolder, freeName, moveSong, nameProblem, openFolders, placeImported, playlistTitle, removeSongs, renameFolder, songList } from '../extension/lib/folders.js';
import { importSongs } from '../extension/lib/parts.js';

const HUNTER = { list: 'PLhunter', title: 'Hunter x Hunter OST', ids: ['a', 'b'] };
const names = (folders) => folders.map(({ name }) => name);
const inside = (folders) => Object.fromEntries(folders.map(({ name, ids }) => [name, ids.join('')]));

test('gives each playlist its own folder, named after it', () => {
  const first = addPlaylist([], HUNTER);
  const second = addPlaylist(first.folders, { list: 'PLother', title: 'Lo-fi', ids: ['b', 'c'] });
  assert.equal(first.name, 'Hunter x Hunter OST');
  assert.deepEqual(inside(second.folders), { 'Hunter x Hunter OST': 'ab', 'Lo-fi': 'bc' });
  assert.deepEqual(songList(second.folders), ['a', 'b', 'c']);
});

test('adding a playlist again fills the folder it has, even when renamed', () => {
  const folders = renameFolder(addPlaylist([], HUNTER).folders, HUNTER.title, ' HxH ');
  const again = addPlaylist(folders, { ...HUNTER, ids: ['a', 'b', 'c'] });
  assert.equal(again.name, 'HxH');
  assert.deepEqual(inside(again.folders), { HxH: 'abc' });
});

test('two playlists with one title, or without any, stay apart', () => {
  let { folders } = addPlaylist([], HUNTER);
  ({ folders } = addPlaylist(folders, { ...HUNTER, list: 'PLsecond', ids: ['c'] }));
  ({ folders } = addPlaylist(folders, { list: 'PLthird', title: null, ids: ['d'] }));
  ({ folders } = addPlaylist(folders, { list: 'PLfourth', title: null, ids: ['e'] }));
  assert.deepEqual(names(folders), ['Hunter x Hunter OST', 'Hunter x Hunter OST 2', 'Playlist', 'Playlist 2']);
});

test('songs from before there were folders are kept, and move when their playlist is added', () => {
  const folders = openFolders([], ['a', 'b', 'z']);
  assert.deepEqual(inside(folders), { [LOOSE]: 'abz' });
  assert.deepEqual(inside(addPlaylist(folders, HUNTER).folders), { [LOOSE]: 'z', [HUNTER.title]: 'ab' });
  assert.deepEqual(names(addPlaylist(openFolders([], ['a']), HUNTER).folders), [HUNTER.title], 'no empty folder is left');
});

test('follows a list that was changed by a version without folders', () => {
  const { folders } = addPlaylist([], HUNTER);
  assert.deepEqual(inside(openFolders(folders, ['b', 'n'])), { [HUNTER.title]: 'b', [LOOSE]: 'n' });
  assert.deepEqual(openFolders(folders, []), []);
});

test('moves and removes songs', () => {
  const folders = addSongs(addPlaylist([], HUNTER).folders, 'Sad', ['c']);
  assert.deepEqual(inside(moveSong(folders, 'a', HUNTER.title, 'Sad')), { [HUNTER.title]: 'b', Sad: 'ca' });
  assert.deepEqual(inside(moveSong(folders, 'c', 'Sad', 'New')), { [HUNTER.title]: 'ab', New: 'c' });
  assert.equal(moveSong(folders, 'c', 'Sad', 'Sad'), folders);
  assert.deepEqual(inside(removeSongs(folders, 'Sad', ['c'])), { [HUNTER.title]: 'ab' });
});

test('keeps the order of the list', () => {
  assert.deepEqual(songList([{ name: 'A', ids: ['c', 'n'] }, { name: 'B', ids: ['a'] }], ['a', 'b', 'c']), ['a', 'c', 'n']);
});

test('names are never empty or used twice', () => {
  const folders = [{ name: 'Sad', ids: ['a'] }, { name: 'Loud', ids: ['b'] }];
  assert.match(nameProblem(folders, 'Sad', '  '), /name/);
  assert.match(nameProblem(folders, 'Sad', 'loud '), /already/);
  assert.equal(nameProblem(folders, 'Sad', 'SAD'), '');
  const long = 'x'.repeat(200);
  const first = addSongs([], long, ['a']);
  const second = freeName(first, long);
  assert.ok(second.length <= MAX_NAME && !findFolder(first, second));
});

test('imported songs go into the folders of their file, or one named after it', () => {
  const song = (videoId, folders) => ({ videoId, duration: 100, folders, parts: [{ start: 0, end: 30, feeling: 'calm', energy: 2, canLoop: true }] });
  const read = (...songs) => importSongs(JSON.stringify(songs));
  const [a, b, c] = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];
  const placed = placeImported([], read(song(a, ['HxH', 'Sad']), song(b, ['HxH'])), 'ostsync-songs.json');
  assert.deepEqual(placed, [{ name: 'HxH', ids: [a, b] }, { name: 'Sad', ids: [a] }]);
  assert.deepEqual(placeImported(placed, read(song(a), song(c)), 'One Piece (1).json').at(-1), { name: 'One Piece', ids: [c] }, 'a known song stays');
  for (const old of ['manga-music-songs.json', 'ostsync-songs (2).json']) assert.deepEqual(names(placeImported([], read(song(a)), old)), [LOOSE]);
  assert.deepEqual(names(placeImported([], read(song(a, 'HxH'), song(b, [5, ' '])), 'x.json')), ['x'], 'broken folders are ignored');
});

test('asks YouTube for the title of a playlist, and does without it', async () => {
  let asked;
  const answer = (response) => async (url) => { asked = url; return response; };
  assert.equal(await playlistTitle('PLhunter', answer(Response.json({ title: ' Hunter  x Hunter ' }))), 'Hunter x Hunter');
  assert.equal(new URL(asked).searchParams.get('url'), 'https://www.youtube.com/playlist?list=PLhunter');
  assert.equal(await playlistTitle('PLhunter', answer(new Response('Bad Request', { status: 400 }))), null);
  assert.equal(await playlistTitle('PLhunter', async () => { throw new Error('offline'); }), null);
});
