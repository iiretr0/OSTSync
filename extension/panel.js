import { ALL_SITES, imageSites, siteName, sitePattern } from './lib/access.js';
import { DEFAULT_COOLDOWN, MOODS, afterEnd, closestPart, cooldownLeft, listOptions, pagesToRead, playableChoice, readCooldown, sameOption } from './lib/director.js';
import { MAX_NAME, addPlaylist, addSongs, findFolder, foldersOf, freeName, moveSong, nameProblem, openFolders, placeImported, playlistTitle, renameFolder, songList, LOOSE } from './lib/folders.js';
import { chooseSource, joinFrames } from './lib/frames.js';
import { MODELS, analyzeWithGemini } from './lib/gemini.js';
import { packState } from './lib/handover.js';
import { LAYOUTS, findPages } from './lib/layout.js';
import { OLD_AFTER_DAYS, checkEdits, countSaved, findRoom, importSongs, isOld, isPlayable, middleOf, parsePlaylistId, parseVideoId, sizeText, splitDraft, splitProblem, timeText, validateParts } from './lib/parts.js';
import { PROVIDERS, chooseReader } from './lib/providers/index.js';
import { LOCAL_MODELS } from './lib/providers/ollama.js';
import { cleanAddress } from './lib/providers/openai-compatible.js';
import { Player } from './player.js';

const $ = (id) => document.getElementById(id);
const PAGE_GAP_MS = 5_000; // at most one page request per 5 seconds
const LOCAL_GAP_MS = 250; // an AI on this computer has no limits
const AHEAD_WAIT_MS = 2_000; // how long the page in view waits for upcoming pages to load
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const waitText = (s) => (s >= 3600 ? `about ${Math.ceil(s / 3600)} hours` : `about ${Math.ceil(s / 60)} minutes`);
const say = (text) => { $('status').textContent = text; };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const inWindow = location.search === '?window'; // the small player window that opens when the panel closes
const ownWindow = location.search === '?own'; // the whole panel in a window, in a browser without a side panel
const player = new Player();
let apiKey = ''; // for Gemini
let readers = {}; // { provider, configs }: who reads the pages, and what was saved for each provider but Gemini
let testing = false; // whether a provider is being tested
let queue = [];  // video IDs of all songs, in the order they were added
let folders = []; // { name, list, ids }, one for each playlist. Together they hold the songs in `queue`
let folder = ''; // the name of the folder to play from, or '' for all of them
let renaming = ''; // the name of the folder that is being renamed
let songs = {};  // video ID -> { title, duration, parts, skipped, error }. `skipped` says why YouTube refused it
let analyzing = false;
let reading = null; // { tabId, windowId, origin, page, applied, cache, failed, busy, mood }
let current = null; // the option chosen last
let since = 0;
let mode = 'follow'; // 'follow' the story, 'keep' this music, or one of MOODS. Only 'follow' sends pages.
let failedOption = null; // what YouTube did not start
let editing = null; // { id, place, draft }: the song whose parts are being edited, and the folder where that was started
let layout = 'auto'; // one of LAYOUTS
let cooldown = DEFAULT_COOLDOWN; // seconds that music plays before a small change of mood may replace it
let moved = null; // what the other page handed over, until it plays here
let agreed = []; // the sites of the AI providers that the reader has agreed to send something to
let afterNotice = null; // what to do once they have
const opened = new Map(); // video ID -> whether the reader opened or closed its parts
const openedFolders = new Map(); // folder name -> whether the reader opened or closed it
const rows = new Map(); // folder name and video ID -> the song's drawn row, and what the row was drawn from
const folderRows = new Map(); // folder name -> the same, for the folder around its songs
const rowKey = (place, id) => `${place}\n${id}`;
const editedRow = () => rows.get(rowKey(editing.place, editing.id)).li;

const pageReader = () => chooseReader(readers, apiKey);
const save = () => chrome.storage.local.set({ queue, songs, folders, folder });
const playable = (ids) => ids.map((id) => songs[id]).filter(isPlayable);
const ready = () => playable(findFolder(folders, folder)?.ids ?? queue);
const unfinished = (ids = queue) => ids.filter((id) => !songs[id]?.parts && !songs[id]?.skipped);

const el = (tag, values) => Object.assign(document.createElement(tag), values);
const setTone = (element, energy) => element.style.setProperty('--tone', `var(--energy-${energy})`);

/** Draws a song as a row of panels: width is a part's length, color its energy. */
function fillStrip(strip, videoId, parts) {
  const isCurrent = (part) => sameOption({ videoId, part }, current);
  strip.replaceChildren(...parts.map((part) => {
    const panel = el('i', { className: isCurrent(part) ? 'active' : '' });
    panel.style.flexGrow = part.end - part.start;
    setTone(panel, part.energy);
    return panel;
  }));
}

/** The colored area under the video: what is playing, in the color of its energy. */
function renderStage() {
  $('now').hidden = !current;
  if (!current) {
    $('stage').removeAttribute('style');
    return;
  }
  const { videoId, title, part } = current;
  $('feeling').textContent = part.feeling;
  $('song').textContent = $('song').title = title;
  setTone($('stage'), part.energy);
  $('stage').style.setProperty('--reach', `${20 + part.energy * 8}%`); // how far the dots spread
  fillStrip($('score'), videoId, songs[videoId]?.parts ?? [part]);
}

function drawSong(id, open, place) {
  const song = songs[id] ?? {};
  const li = document.createElement('li');
  const name = el('span', { className: 'name', textContent: song.title ?? id });
  if (!song.parts) {
    const text = song.skipped ? `Skipped: ${song.skipped}` : song.error ? `Failed: ${song.error}` : song.progress ?? 'Not analyzed yet';
    li.append(name, el('div', { className: 'note', textContent: text }));
    if (song.skipped || song.error) li.append(el('button', { className: 'quiet', textContent: 'Try again', disabled: analyzing || !!reading, onclick: () => analyze([id]) }));
    return li;
  }
  const details = el('details', { open });
  const summary = el('summary', { onclick: () => opened.set(id, !details.open) });
  const strip = el('div', { className: 'strip' });
  fillStrip(strip, id, song.parts);
  const note = song.progress ?? (song.skipped ? `Skipped: ${song.skipped}. Its parts are kept.` : song.error ? `Could not analyze again: ${song.error}` : isOld(song, Date.now()) ? `Analyzed over ${OLD_AFTER_DAYS} days ago` : '');
  summary.append(name, strip, el('div', { className: 'note', textContent: note }));
  const list = el('div', { className: 'parts' });
  for (const part of song.parts) {
    const option = { videoId: id, title: song.title ?? id, part };
    const times = `${clock(part.start)}–${clock(part.end)}`;
    const button = el('button', { className: sameOption(option, current) ? 'part active' : 'part', disabled: analyzing, onclick: () => playOption(option) });
    setTone(button, part.energy);
    button.setAttribute('aria-label', `Play ${times}: ${part.feeling}, energy ${part.energy} of 10`);
    const text = el('span', { textContent: part.feeling });
    text.append(el('small', { textContent: `${times}, energy ${part.energy}${part.canLoop ? ', loops' : ''}` }));
    button.append(text);
    list.append(button);
  }
  const again = el('button', { className: 'quiet', textContent: 'Analyze again', disabled: analyzing || !!reading });
  again.onclick = () => {
    if (!song.edited || again.classList.contains('asking')) return analyze([id]);
    again.classList.add('asking');
    again.textContent = 'Replace your changes? Click again';
  };
  again.onblur = () => { again.classList.remove('asking'); again.textContent = 'Analyze again'; };
  const edit = el('button', { className: 'quiet edit', textContent: 'Edit parts', disabled: analyzing || !!reading, onclick: () => startEditing(id, place) });
  const actions = el('div', { className: 'songActions' });
  actions.append(edit, again, drawMove(id, place));
  list.append(actions);
  details.append(summary, list);
  li.append(details);
  if (song.skipped) { // playing it is the only way to find out whether YouTube allows it again
    const option = { videoId: id, title: song.title ?? id, part: song.parts[0] };
    li.append(el('button', { className: 'quiet', textContent: 'Try again', disabled: analyzing, onclick: () => playOption(option) }));
  }
  return li;
}

/** A song's parts as a form. Checked on every change. `editing.draft` holds what is typed. */
function drawEditor({ id, draft }) {
  const song = songs[id];
  const li = document.createElement('li');
  const strip = el('div', { className: 'strip' });
  const form = el('form', { className: 'editor', noValidate: true });
  const saveButton = el('button', { className: 'save', textContent: 'Save' });
  const addButton = el('button', { type: 'button', textContent: 'Add part', onclick: () => addPart(checked.parts) });
  const full = el('p', { className: 'note', textContent: 'The parts cover the whole song. To add one, split a part or make room first.' });
  let checked;

  const cards = draft.map((part, i) => {
    const card = el('fieldset', {});
    const input = (field, label, values) => {
      const box = el('input', { value: part[field], ...values });
      box.setAttribute('aria-label', `Part ${i + 1}: ${label}`);
      box.oninput = () => { part[field] = box.type === 'checkbox' ? box.checked : box.value; check(); };
      return box;
    };
    const inputs = {
      start: input('start', 'start', { className: 'time' }),
      end: input('end', 'end', { className: 'time' }),
      feeling: input('feeling', 'feeling', { className: 'feelingInput', maxLength: 80 }),
      energy: input('energy', 'energy', { type: 'range', min: 1, max: 10, value: part.energy }),
      canLoop: input('canLoop', 'can loop', { type: 'checkbox', checked: part.canLoop }),
    };
    const preview = el('button', { type: 'button', className: 'preview', textContent: 'Preview' });
    preview.setAttribute('aria-label', `Preview part ${i + 1}`);
    preview.onclick = () => playOption({ videoId: id, title: song.title ?? id, part: checked.parts[i], preview: true });
    const energyText = el('span', { className: 'energyText' });
    const problem = el('p', { className: 'problem', id: `problem-${i}` });
    problem.setAttribute('aria-live', 'polite');
    const times = el('div', { className: 'line' });
    times.append(inputs.start, '–', inputs.end, preview);
    const energy = el('label', { className: 'line' });
    energy.append(energyText, inputs.energy);
    const loop = el('label', { className: 'line' });
    loop.append(inputs.canLoop, 'Can loop');
    const splitAt = el('input', { className: 'time' });
    let typed = false; // until then, the middle of the part is suggested
    splitAt.setAttribute('aria-label', `Part ${i + 1}: time to split at`);
    splitAt.oninput = () => { typed = true; check(); };
    splitAt.onkeydown = (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault(); // Enter would save the form
      splitButton.click();
    };
    const splitButton = el('button', { type: 'button', className: 'splitButton', textContent: 'Split' });
    splitButton.setAttribute('aria-label', `Split part ${i + 1}`);
    splitButton.onclick = () => changeParts(splitDraft(draft, i, splitAt.value), i + 1, `Part ${i + 1} is now two parts.`);
    const remove = el('button', { type: 'button', className: 'quiet remove', textContent: 'Remove', disabled: draft.length === 1 });
    remove.setAttribute('aria-label', `Remove part ${i + 1}`);
    remove.onclick = () => changeParts(draft.toSpliced(i, 1), Math.min(i, draft.length - 2), `Part ${i + 1} removed. Cancel undoes all changes.`);
    const split = el('div', { className: 'line split' });
    split.append('Split at', splitAt, splitButton, remove);
    const checkSplit = (part) => { // returns what to explain. A split that was not made never blocks saving.
      if (!typed) splitAt.value = middleOf(part);
      const found = splitProblem(part, splitAt.value);
      splitButton.disabled = !!found;
      splitAt.setAttribute('aria-invalid', typed && !!found);
      if (typed && found) splitAt.setAttribute('aria-describedby', problem.id); else splitAt.removeAttribute('aria-describedby');
      return typed ? found : '';
    };
    card.append(times, inputs.feeling, energy, loop, split, problem);
    form.append(card);
    return { card, inputs, preview, energyText, problem, checkSplit };
  });

  function check() {
    checked = checkEdits(draft, song.duration);
    cards.forEach(({ card, inputs, preview, energyText, problem, checkSplit }, i) => {
      const found = checked.problems[i];
      for (const [field, input] of Object.entries(inputs)) {
        input.setAttribute('aria-invalid', field in found);
        if (field in found) input.setAttribute('aria-describedby', problem.id); else input.removeAttribute('aria-describedby');
      }
      const splitText = checkSplit(checked.parts[i]);
      const text = Object.values(found).join(' ') || splitText;
      if (problem.textContent !== text) problem.textContent = text;
      energyText.textContent = `Energy ${draft[i].energy}`;
      setTone(card, draft[i].energy);
      preview.disabled = 'start' in found || 'end' in found;
    });
    saveButton.disabled = !checked.valid;
    addButton.disabled = !findRoom(checked.parts, song.duration);
    full.hidden = !addButton.disabled;
    if (checked.valid) fillStrip(strip, id, checked.parts.toSorted((a, b) => a.start - b.start));
  }

  const actions = el('div', { className: 'actions' });
  actions.append(saveButton, addButton, el('button', { type: 'button', textContent: 'Cancel', onclick: () => stopEditing('Changes discarded.') }));
  form.append(actions, full);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!checked.valid) return;
    songs[id] = { ...songs[id], parts: checked.parts.toSorted((a, b) => a.start - b.start), edited: true };
    await save();
    stopEditing('Changes saved.');
  };
  li.append(el('span', { className: 'name', textContent: song.title ?? id }), strip, form);
  check();
  return li;
}

/** A menu that moves a song to another folder, or to a new one. */
function drawMove(id, place) {
  const move = el('select', { className: 'move', disabled: analyzing || !!reading });
  move.setAttribute('aria-label', `Move “${songs[id].title ?? id}” to another folder`);
  move.append(el('option', { value: '', textContent: 'Move to…' }),
    ...folders.filter(({ name }) => name !== place).map(({ name }) => el('option', { value: name, textContent: name })),
    el('option', { value: '\n', textContent: 'New folder…' })); // no folder can have this name
  move.onchange = async () => {
    const to = move.value === '\n' ? freeName(folders, 'New folder') : move.value;
    const isNew = move.value === '\n';
    move.value = '';
    if (!to || mustFinishEditing()) return;
    openedFolders.set(to, true);
    await setFolders(moveSong(folders, id, place, to));
    say(`Moved to “${to}”.`);
    if (isNew) startRenaming(to);
  };
  return move;
}

function startEditing(id, place) {
  if (mustFinishEditing()) return;
  editing = { id, place, draft: songs[id].parts.map((part) => ({ ...part, start: timeText(part.start), end: timeText(part.end) })) };
  opened.set(id, true);
  render();
  editedRow().querySelector('input').focus();
}

/** Shows the edited song with other parts, and goes on in the feeling of the one at `focus`. */
function changeParts(draft, focus, message) {
  editing = { ...editing, draft };
  render();
  const card = editedRow().querySelectorAll('fieldset')[focus];
  card.querySelector('.feelingInput').focus({ preventScroll: true });
  card.scrollIntoView({ block: 'center' }); // not under the video, which stays at the top
  say(message);
}

/** Adds a part where the song has none yet. Its feeling is left for the reader to write. */
function addPart(parts) {
  const { start, end, index } = findRoom(parts, songs[editing.id].duration);
  const part = { start, end, feeling: '', energy: 5, canLoop: false };
  changeParts(editing.draft.toSpliced(index, 0, part), index, 'Part added. Describe its feeling.');
}

async function stopEditing(message) {
  const { id, place } = editing;
  editing = null;
  const playing = current?.videoId === id; // it plays with the times from before
  if (playing) current = null;
  render();
  rows.get(rowKey(place, id))?.li.querySelector('.edit')?.focus();
  say(message);
  if (playing) await player.stop();
}

/** Other work waits for the editor, so that nothing typed is lost. */
function mustFinishEditing() {
  if (!editing) return false;
  say(`Save or cancel your changes to “${songs[editing.id].title ?? editing.id}” first.`);
  openedFolders.set(editing.place, true);
  render();
  editedRow().scrollIntoView({ block: 'center' });
  return true;
}

/** The song's row, drawn again only when something it shows has changed. Songs are replaced, never edited. */
function songRow(id, place) {
  const playing = current?.videoId === id ? current.part.start : null;
  const open = opened.get(id) ?? (playing !== null || queue.length === 1);
  const edited = editing?.id === id && editing.place === place;
  const from = edited ? [editing] : [songs[id], playing, open, analyzing, !!reading, folders];
  const row = rows.get(rowKey(place, id));
  if (row?.from.every((value, i) => value === from[i])) return row.li;
  const li = edited ? drawEditor(editing) : drawSong(id, open, place);
  rows.set(rowKey(place, id), { from, li });
  return li;
}

/** Puts these rows in a list, and leaves the ones that are already in place alone. */
function fillList(list, drawn) {
  const shown = list.children;
  if (drawn.length !== shown.length) list.replaceChildren(...drawn);
  else drawn.forEach((li, i) => { if (shown[i] !== li) shown[i].replaceWith(li); });
}

/** A folder with its songs. Only its own line is drawn again when that changes. */
function folderRow({ name, ids }) {
  const open = openedFolders.get(name) ?? (folders.length === 1 || name === folder);
  const left = unfinished(ids).length;
  const from = [ids.length, left, open, name === folder, renaming === name, folders.length, analyzing, !!reading, player.ready];
  let row = folderRows.get(name);
  if (!row?.from.every((value, i) => value === from[i])) {
    const list = row?.list ?? el('ul', { className: 'songs' });
    row = { from, list, li: drawFolder({ name, ids, open, left }, list) };
    folderRows.set(name, row);
  }
  fillList(row.list, ids.map((id) => songRow(id, name)));
  return row.li;
}

function drawFolder({ name, ids, open, left }, list) {
  const li = el('li', { className: 'folder' });
  const busy = analyzing || !!reading;
  if (renaming === name) {
    li.append(drawRename(name), list);
    return li;
  }
  const details = el('details', { open });
  const summary = el('summary', { className: 'folderName', onclick: () => openedFolders.set(name, !details.open) });
  const chosen = name === folder && folders.length > 1;
  summary.append(el('span', { textContent: name }), el('small', { textContent: `${plural(ids.length, 'song')}${left ? `, ${left} not analyzed` : ''}${chosen ? ', chosen' : ''}` }));
  const actions = el('div', { className: 'songActions' });
  if (left && folders.length > 1) actions.append(el('button', { className: 'quiet', textContent: `Analyze ${left}`, disabled: busy || !player.ready, onclick: () => analyze(unfinished(ids)) }));
  actions.append(el('button', { className: 'quiet rename', textContent: 'Rename', disabled: busy, onclick: () => startRenaming(name) }));
  const remove = el('button', { className: 'quiet', disabled: busy });
  askFirst(remove, 'Remove', 'Remove this folder? Click again', () => removeFolder(name));
  actions.append(remove);
  details.append(summary, actions, list);
  li.append(details);
  return li;
}

function drawRename(name) {
  const form = el('form', { className: 'field renameField' });
  const input = el('input', { value: name, maxLength: MAX_NAME });
  input.setAttribute('aria-label', 'Folder name');
  input.onkeydown = (event) => { if (event.key === 'Escape') stopRenaming(name); };
  form.append(input, el('button', { textContent: 'Save' }), el('button', { type: 'button', textContent: 'Cancel', onclick: () => stopRenaming(name) }));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const problem = nameProblem(folders, name, input.value);
    if (problem) return say(problem);
    if (mustFinishEditing()) return;
    const at = folders.findIndex((other) => other.name === name);
    const renamed = renameFolder(folders, name, input.value);
    const now = renamed[at].name;
    openedFolders.set(now, true);
    if (folder === name) folder = now;
    renaming = '';
    await setFolders(renamed);
    say(`The folder is now called “${now}”.`);
    folderRows.get(now)?.li.querySelector('.rename')?.focus();
  };
  return form;
}

function startRenaming(name) {
  if (mustFinishEditing()) return;
  renaming = name;
  render();
  const input = folderRows.get(name).li.querySelector('.renameField input');
  input.focus();
  input.select();
}

function stopRenaming(name) {
  renaming = '';
  render();
  folderRows.get(name)?.li.querySelector('.rename')?.focus();
}

/** A button that only asks at the first click, and acts at the second. */
function askFirst(button, text, question, act) {
  const ask = (asking) => { button.textContent = asking ? question : text; button.classList.toggle('asking', asking); };
  button.onblur = () => ask(false);
  button.onclick = () => {
    if (!button.classList.contains('asking')) return ask(true);
    ask(false);
    act();
  };
  ask(false);
}

/** Changes the folders, and with them the list of songs. */
async function setFolders(next) {
  folders = next;
  queue = songList(folders, queue);
  if (!findFolder(folders, folder)) folder = '';
  await save();
  render();
}

async function removeFolder(name) {
  if (mustFinishEditing()) return;
  await setFolders(folders.filter((other) => other.name !== name));
  say(`“${name}” removed. Saved analyses are kept.`);
  if (!current || queue.includes(current.videoId)) return;
  current = null;
  render();
  await player.stop();
}

/** The menu with the folder to play from. While reading, folders with nothing to play cannot be chosen. */
function showFolders() {
  $('folderChoice').hidden = folders.length < 2;
  $('folder').disabled = analyzing;
  const options = [{ value: '', textContent: 'All folders', disabled: false }, ...folders.map(({ name, ids }) => {
    const empty = !playable(ids).length;
    return { value: name, textContent: empty ? `${name} (nothing to play yet)` : name, disabled: empty && !!reading && name !== folder };
  })];
  const drawn = JSON.stringify(options);
  if (drawn !== $('folder').dataset.drawn) { // the menu may be open, so it is left alone when nothing changed
    $('folder').replaceChildren(...options.map((values) => el('option', values)));
    $('folder').dataset.drawn = drawn;
  }
  $('folder').value = folder;
}

$('folder').onchange = () => {
  folder = $('folder').value;
  save();
  render();
  if (!ready().length) return say(`Nothing in “${folder}” can be played yet. Analyze its songs first.`);
  say(`${current ? 'From the next change, music' : 'Music'} comes from ${folder ? `“${folder}”` : 'all folders'}.`);
  if (mode in MOODS) return applyMode();
  if (!reading || mode !== 'follow') return;
  const options = listOptions(ready());
  if (options.some((option) => sameOption(option, current))) return;
  since = 0; // the reader asked for other music, so it does not wait
  reading.applied = false;
  if (reading.page) applyPage(reading);
  if (options.some((option) => sameOption(option, current))) return;
  const option = closestPart(options, reading.energy ?? current?.part.energy); // this page has no answer yet
  if (option) playOption(option);
};

function render() {
  renderStage();
  const left = unfinished().length;
  $('analyze').textContent = analyzing ? 'Stop analyzing' : `Analyze songs (${left})`;
  $('analyze').hidden = !analyzing && !left;
  $('analyze').disabled = !player.ready || !!reading || (!analyzing && !left);
  $('read').textContent = inWindow ? 'Stop the music' : reading ? 'Stop reading' : 'Start reading';
  $('read').disabled = !player.ready || analyzing || testing || (!reading && !inWindow && !ready().length);
  $('load').querySelector('button').disabled = !player.ready || analyzing || !!reading;
  $('mode').disabled = !player.ready || analyzing || !ready().length;
  $('clear').disabled = $('import').disabled = analyzing || !!reading;
  $('readerFields').disabled = testing || !!reading; // a session keeps the provider that the reader agreed to
  showAccess();
  showSaved();
  showUsage();
  showState();
  showFolders();
  fillList($('songs'), folders.map(folderRow));
}

let held = null; // what plays after the next click: [option, from]

/** Firefox plays sound only after a click on the page, and a panel or window that just opened had none. */
const needsClick = () => location.protocol === 'moz-extension:' && !navigator.userActivation?.hasBeenActive;
addEventListener('click', () => { // before the button that was clicked, so that it can still choose something else
  if (held) playOption(...held);
}, true);

async function playOption(option, from) {
  const looping = sameOption(option, current); // the cooldown counts from when this music was new
  const before = current;
  const retrying = !!songs[option.videoId]?.skipped;
  current = option;
  failedOption = null;
  if (!looping) since = Date.now();
  render();
  held = needsClick() ? [option, from] : null;
  if (held) {
    player.cue(option, from ?? option.part.start);
    return say('Click here to go on with the music. Firefox plays sound only after a click.');
  }
  say(`Next: ${option.part.feeling}.`);
  try {
    if (await player.play(option, from)) {
      if (!looping) since = Date.now();
      say(`Playing from ${clock(from ?? option.part.start)}.${reading?.mood ? ` This page: ${reading.mood}` : ''}`);
      if (songs[option.videoId]?.skipped) { // it plays again, so it may be chosen again
        songs[option.videoId] = { ...songs[option.videoId], skipped: undefined };
        render();
        await save();
      }
    }
  } catch (error) {
    say(`“${option.title}”: ${error.message}.`);
    if (current === option) current = null; // nothing is playing, so the next page may choose again
    if (!player.unplayable) failedOption = option;
    if (player.unplayable && songs[option.videoId]) { // do not choose it again, but keep its parts
      songs[option.videoId] = { ...songs[option.videoId], skipped: error.message };
      await save();
      const options = listOptions(ready());
      const other = option.preview || current ? null
        : retrying ? options.find((o) => sameOption(o, before)) // back to what was playing
          : closestPart(options, option.part.energy);
      if (other) return playOption(other); // ends, because every song that cannot be played is left out
    }
    render();
  }
}

/** Keeps the music going when nobody reads the pages. What is playing stays. */
function playWithoutPages(energy) {
  const option = current ? null : closestPart(listOptions(ready()), energy);
  if (option) playOption(option);
}

const STATES = { fading: 'Fading', waiting: 'Waiting for an ad or loading', stalled: 'Stalled', paused: 'Paused in the player' };

function showState() {
  const left = reading && mode === 'follow' && current ? Math.ceil(cooldown - (Date.now() - since) / 1000) : 0;
  const cooling = left > 0 ? `Cooling down ${left}s${reading.changing ? ', then the music changes' : ''}` : '';
  const text = STATES[player.state] ?? (player.state === 'playing' ? cooling : '');
  if ($('state').textContent !== text) $('state').textContent = text;
  $('stateLine').hidden = !text;
  $('retry').hidden = player.state !== 'stalled' || !(current ?? failedOption);
}
player.onState = showState;
setInterval(showState, 500); // counts the cooldown down
$('retry').onclick = () => playOption(current ?? failedOption);

/** What this reading session has cost, and why pages are not being read. */
function showUsage() {
  const { id, name, ready: canRead } = pageReader();
  if (!reading) {
    $('usage').textContent = current && !canRead ? 'No Gemini key: pages are not read, the music just plays.' : '';
    return;
  }
  const { requests, reused, model, problem } = reading;
  const used = `${plural(requests, 'request')} to ${name}, ${plural(reused, 'page')} already known${model ? `, ${model}${id !== 'gemini' || model === MODELS[0] ? '' : ' (backup model)'}` : ''}.`;
  $('usage').textContent = mode !== 'follow' ? `${used} Pages are not being read.` : problem ? `${used} ${problem}` : used;
}

$('mode').onchange = () => { mode = $('mode').value; applyMode(); };

function applyMode() {
  showUsage();
  if (mode in MOODS) {
    const option = closestPart(listOptions(ready()), MOODS[mode], current);
    if (option && !sameOption(option, current)) playOption(option);
  } else if (mode === 'keep') {
    if (reading) playWithoutPages(reading.energy);
  } else if (reading?.page) {
    reading.applied = false;
    applyPage(reading);
    readAhead(reading);
  }
}
player.onEnd = async (option) => {
  if (option.part.canLoop) return playOption(option);
  if (!option.preview) return playOption(afterEnd(option, listOptions(ready())));
  current = null; // a preview stops at its end
  render();
  say('Preview ended.');
  await player.stop();
};

/** Shows what leaves the browser before anything is sent to a provider for the first time, then goes on with `next`. */
function needsNotice({ site }, next) {
  if (agreed.includes(site)) return false;
  afterNotice = () => { agreed = [...agreed, site]; chrome.storage.local.set({ agreed }); next(); };
  $('agree').hidden = false;
  $('privacy').open = true;
  $('privacy').scrollIntoView({ block: 'end' });
  $('agreed').focus({ preventScroll: true });
  say('First, please read what leaves this browser, below.');
  return true;
}
$('agreed').onclick = () => {
  $('agree').hidden = true;
  $('privacy').open = false;
  scrollTo({ top: 0 });
  afterNotice(); // directly, so that this click still counts when Chrome asks for access
};

// --- Songs ---

$('load').onsubmit = async (event) => {
  event.preventDefault();
  const link = $('link').value;
  const list = parsePlaylistId(link);
  const video = parseVideoId(link);
  if (!list && !video) return say('That is not a YouTube playlist or video link.');
  if (list) current = null; // reading a playlist takes the player. A single video only joins the list.
  try {
    say('Reading the playlist…');
    let name = LOOSE;
    let ids = [video];
    let next;
    if (list) {
      const asked = playlistTitle(list);
      ids = await player.readPlaylist(list);
      const title = await asked;
      ({ name, folders: next } = addPlaylist(folders, { list, title, ids }));
    } else if (queue.includes(video)) {
      [name] = foldersOf(folders, video);
      next = folders;
    } else next = addSongs(folders, LOOSE, ids);
    $('link').value = '';
    openedFolders.set(name, true);
    await setFolders(next);
    say(`${plural(ids.length, 'song')} added to “${name}”.${unfinished(ids).length ? ' Next: Analyze songs.' : ''}`);
  } catch (error) { say(error.message); }
  render();
};

$('analyze').onclick = () => {
  if (!analyzing) return analyze(unfinished());
  analyzing = false;
  say('Stopping after this song…');
};

const RETRY_AFTER = [60, 180]; // seconds before songs that failed for a passing reason get another turn

/** Analyzes songs one by one. A song that already has parts keeps them until the new ones are there. */
async function analyze(ids) {
  if (!player.ready || analyzing || reading || mustFinishEditing()) return;
  if (!apiKey) { $('settings').open = true; return say('Add your Gemini key first: only Gemini can listen to songs. Or import songs that were analyzed before.'); }
  if (needsNotice(PROVIDERS.gemini, () => analyze(ids))) return;
  analyzing = true;
  current = null;
  let message = '';
  let left = ids;
  for (let round = 0; ; round++) {
    const again = [];
    for (const [i, id] of left.entries()) {
      if (!analyzing) break;
      say(`${round ? 'Trying again' : 'Analyzing'}. ${left.length - i} left.`);
      const error = await analyzeSong(id, round + 1);
      if (error?.limited) {
        message = `Gemini's free limits are used up. Finished songs are saved. Try again in ${waitText(error.retryAfter)}.`;
        break;
      }
      if (error?.temporary) again.push(id);
    }
    if (message || !analyzing || !again.length || round === RETRY_AFTER.length) break;
    left = again;
    await waitToRetry(plural(left.length, 'song'), RETRY_AFTER[round]);
  }
  if (!analyzing) message = 'Stopped. Finished songs are saved.';
  analyzing = false;
  const failed = ids.filter((id) => songs[id]?.error || songs[id]?.skipped).length;
  say(message || (failed ? `Finished, but ${failed} failed. The reason is in the list, with a button to try again.` : 'All songs are done. Open a manga page and press Start reading.'));
  render();
}

/** Counts down, until the reader stops the analysis. */
async function waitToRetry(what, seconds) {
  for (const end = Date.now() + seconds * 1000; analyzing && Date.now() < end; await wait(500)) {
    say(`${what} did not work yet. Trying again in ${Math.ceil((end - Date.now()) / 1000)}s…`);
  }
}

/** Returns the error if it failed. `temporary` on it means that the song may work a little later. */
async function analyzeSong(id, patience) {
  const update = (values) => { songs[id] = { ...songs[id], videoId: id, error: undefined, skipped: undefined, progress: undefined, ...values }; render(); };
  update({ progress: 'Reading its length…' });
  let problem;
  try {
    const details = await player.inspect(id).catch((error) => {
      throw Object.assign(error, { unplayable: player.unplayable, temporary: !player.unplayable });
    });
    update({ ...details, progress: 'Starting…' });
    const request = () => analyzeWithGemini({
      videoId: id, duration: details.duration, apiKey, patience, onProgress: (text) => update({ progress: `${text}…` }),
    });
    const { rawParts, usage, model } = await request().catch(async (error) => {
      if (!(error.retryAfter <= 90)) throw error;
      update({ progress: `Free limit reached. Continuing in ${error.retryAfter}s…` });
      await wait(error.retryAfter * 1000);
      return request();
    });
    let checked;
    try { checked = validateParts(rawParts, details.duration); } catch (error) { throw Object.assign(error, { temporary: true }); } // another answer may be better
    update({ ...checked, model, usage, analyzedAt: Date.now(), edited: undefined });
  } catch (error) {
    problem = error;
    update(error.unplayable ? { skipped: error.message } : { error: error.message });
  }
  await save();
  return problem;
}

$('export').onclick = () => {
  const analyzed = queue.map((id) => songs[id]).filter((song) => song?.parts).map((song) => ({ ...song, folders: foldersOf(folders, song.videoId) })); // skipped songs too
  const blob = new Blob([JSON.stringify(analyzed, null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'ostsync-songs.json' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('import').onclick = () => { if (!mustFinishEditing()) $('files').click(); };
$('files').onchange = async () => {
  try {
    const files = await Promise.all([...$('files').files].map(async (file) => ({ name: file.name, songs: importSongs(await file.text()) })));
    const imported = files.flatMap((file) => file.songs);
    for (const { folders: names, ...song } of imported) songs[song.videoId] = song;
    await setFolders(files.reduce((placed, file) => placeImported(placed, file.songs, file.name), folders));
    const places = [...new Set(imported.flatMap(({ videoId }) => foldersOf(folders, videoId)))];
    say(`Imported ${plural(imported.length, 'song')}${places.length === 1 ? ` into “${places[0]}”` : places.length ? ` into ${places.length} folders` : ''}.`);
  } catch (error) { say(`Import failed: ${error.message}`); }
  $('files').value = '';
  render();
};
askFirst($('clear'), 'Clear', 'Clear all folders? Click again', async () => {
  if (mustFinishEditing()) return;
  await setFolders([]);
  current = null;
  render();
  say('List cleared. Saved analyses are kept.');
  await player.stop();
});

// --- Saved data ---

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Firefox cannot always tell, and then the size of the text is close enough. */
const savedSize = () => chrome.storage.local.getBytesInUse?.('songs') ?? new Blob([JSON.stringify(songs)]).size;

async function showSaved() {
  const { analyzed, unlisted } = countSaved(songs, queue);
  const pages = reading?.cache.size ?? 0;
  $('answers').textContent = `Page answers: ${pages}. They are forgotten when you stop reading. Page pictures are never saved.`;
  $('deleteSongs').disabled = !analyzed || analyzing || !!reading;
  $('forgetPages').disabled = !pages;
  const size = sizeText(await savedSize());
  $('saved').textContent = analyzed ? `${plural(analyzed, 'analyzed song')}, ${size}${unlisted ? `. ${unlisted} not in your list` : ''}.` : 'No analyzed songs are saved.';
}

/** The first click only asks, because analyzing again uses up Gemini's limits. */
function askDelete(asking) {
  $('deleteSongs').textContent = asking ? `Delete for ${plural(countSaved(songs, queue).analyzed, 'song')}? Click again` : 'Delete saved analyses';
  $('deleteSongs').classList.toggle('asking', asking);
}
$('deleteSongs').onblur = () => askDelete(false);
$('deleteSongs').onclick = async () => {
  if (mustFinishEditing()) return;
  if (!$('deleteSongs').classList.contains('asking')) return askDelete(true);
  askDelete(false);
  songs = Object.fromEntries(queue.map((id) => [id, { videoId: id, title: songs[id]?.title }]));
  current = null;
  await save();
  render();
  say('Saved analyses deleted. Your list is kept.');
  await player.stop();
};
$('forgetPages').onclick = () => {
  for (const pages of [reading.cache, reading.failed, reading.loading]) pages.clear();
  reading.applied = false;
  say('Page answers forgotten. Reading this page again…');
  showAhead(reading);
  readAhead(reading);
};

// --- Reading ---

const CLICK_ICON = 'Click this extension’s icon in the browser’s toolbar while the manga tab is open';
const inject = (tabId, frameId = 0) => chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['watcher.js'] });

/** Starts watchers in the frames that have none. Chrome leaves out frames from sites without access. */
async function injectFrames({ tabId, reports }) {
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, injectImmediately: true, // do not wait for ads that never finish loading
    func: () => ({ watched: !!window.ostSyncStop, large: innerWidth >= 200 && innerHeight >= 200 }),
  }).catch(() => []);
  for (const { frameId, result } of frames) {
    // A watcher that has not reported to this panel was left by an earlier one.
    if (frameId && result?.large && !(result.watched && reports.has(frameId))) inject(tabId, frameId).catch(() => {}); // the frame may be gone
  }
}
const isAllowed = (site) => chrome.permissions.contains({ origins: [site] });
const allow = (sites) => chrome.permissions.request({ origins: sites }); // only works right after a click

/** A reading session. `values` say which tab, or bring back what an earlier session knew. */
const newSession = (values) => ({
  reports: new Map(), source: null, page: null, inView: false, applied: false, failed: new Set(), loading: new Map(), hosts: new Set(), busy: false, mood: '', requests: 0, reused: 0, model: '', problem: '',
  ...values, cache: new Map(values.cache),
});

let openTab = null; // the tab that Start reading follows

/**
 * Keeps `openTab` up to date. Looking it up after the click is too late: Firefox then no longer asks for access.
 * When the panel is a window itself, the manga is in the browser window that was used last.
 */
async function findTab() {
  const where = ownWindow ? { windowId: (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id } : { currentWindow: true };
  [openTab = null] = await chrome.tabs.query({ active: true, ...where });
}
const refreshTab = () => findTab().catch(() => { openTab = null; }); // no window is open
if (!inWindow) {
  chrome.tabs.onActivated.addListener(refreshTab);
  chrome.tabs.onUpdated.addListener((tabId, change) => { if (change.status || change.url) refreshTab(); });
  if (ownWindow) chrome.windows.onFocusChanged.addListener(refreshTab);
}

$('read').onclick = async () => {
  if (inWindow && !reading) return closeWindow();
  if (reading) return stopReading('Stopped.');
  if (mustFinishEditing()) return;
  const reader = pageReader();
  if (!reader.ready) {
    $('settings').open = true;
    say('To follow the story, add your Gemini key, or choose another provider under Page reading.');
    return playWithoutPages();
  }
  if (needsNotice(reader, $('read').onclick)) return;
  const tab = openTab;
  // Browsers tell the address only after a click on the icon in that tab, or when the site is already allowed.
  if (!tab?.url) return say(`${CLICK_ICON}, then press Start reading.`);
  const site = sitePattern(tab.url);
  if (!site) return say('Open a manga page first. The browser does not allow this one.');
  // Needed to follow the reader across chapters. Nothing slow may come before it, or the click no longer counts.
  // The provider's site was allowed when it was saved, but the reader may have taken that back.
  if (!(await allow([site, ...reader.baseUrl ? [sitePattern(reader.baseUrl)] : []]))) return say(`Without access to ${siteName(site)}, the extension cannot see the manga page.`);
  reading = newSession({ tabId: tab.id, windowId: tab.windowId });
  render();
  say('Looking for a manga page…');
  try { await inject(tab.id); } catch { stopReading('The browser does not allow this page. Open a manga page and try again.'); }
};

async function stopReading(message) {
  held = null;
  const { tabId } = reading;
  reading.wake?.();
  clearTimeout(reading.timer);
  reading = null;
  current = null;
  moved = null;
  $('mode').value = mode = 'follow';
  $('ahead').textContent = '';
  $('blocked').hidden = $('frame').hidden = true;
  render();
  say(message);
  chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func: () => window.ostSyncStop?.() }).catch(() => {});
  if (inWindow) return closeWindow();
  await player.stop();
}

async function closeWindow() {
  await player.stop();
  window.close();
}

/** Watches the page now in the tab. Chrome refuses when it is on a site without access. `early`: it is still loading. */
async function follow(session, early = false) {
  try {
    await inject(session.tabId);
    session.lost = false;
  } catch {
    if (early) return; // tried again when it is complete
    session.lost = true;
    if (session === reading) say(`Paused: no access to this page. To read here, click this extension’s icon in the browser’s toolbar.`);
  }
}

/** Goes on after the reader has given access. */
function resume(session) {
  session.failed.clear();
  if (session.lost || !session.page || !$('frame').hidden) return follow(session);
  showAhead(session);
  readAhead(session);
}

/** Offers to allow the sites of upcoming images that could not be loaded without access. */
async function showBlocked(session) {
  const sites = imageSites(session.page.ahead.filter(({ key }) => session.failed.has(key)));
  const allowed = await Promise.all(sites.map(isAllowed));
  if (session !== reading) return;
  session.blocked = sites.filter((site, i) => !allowed[i]);
  $('blocked').hidden = !session.blocked.length;
  $('blockedText').textContent = `To read ahead, allow the site${session.blocked.length === 1 ? '' : 's'} the images come from: ${session.blocked.map(siteName).join(', ')}.`;
}
$('allowImages').onclick = () => allow(reading.blocked); // permissions.onAdded does the rest

async function showAccess() {
  const all = await isAllowed(ALL_SITES);
  const { origins = [] } = await chrome.permissions.getAll();
  const providers = Object.values(readers.configs ?? {}).map(({ baseUrl }) => sitePattern(baseUrl)); // given back with "Forget this provider"
  const sites = origins.filter((site) => site !== ALL_SITES && siteName(site) !== 'www.youtube.com' && !providers.includes(site));
  $('sites').textContent = all ? 'All sites are allowed.' : sites.length ? `Allowed: ${sites.map(siteName).join(', ')}.` : 'No manga sites are allowed yet.';
  $('allowAll').disabled = all;
  $('removeAccess').disabled = !!reading || (!all && !sites.length);
  return all ? [ALL_SITES, ...sites] : sites;
}
$('allowAll').onclick = () => allow([ALL_SITES]);
$('removeAccess').onclick = async () => {
  const removed = await chrome.permissions.remove({ origins: await showAccess() });
  say(removed ? 'Site access removed.' : 'The browser did not remove the access.');
};
chrome.permissions.onAdded.addListener(() => { showAccess(); refreshTab(); if (reading) resume(reading); });
chrome.permissions.onRemoved.addListener(() => { showAccess(); refreshTab(); });

chrome.tabs.onUpdated.addListener((tabId, change) => { // next chapter
  // Its pages are often there long before the last ad, which is when a tab is complete.
  if (tabId === reading?.tabId && ['loading', 'complete'].includes(change.status)) follow(reading, change.status === 'loading');
});
chrome.tabs.onRemoved.addListener((tabId) => { if (tabId === reading?.tabId) stopReading('The manga tab was closed.'); });
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === 'icon' && !sender.tab) refreshTab(); // the click gave access to its address
  if (message.type === 'icon' && !sender.tab && message.tabId === reading?.tabId) resume(reading);
  if (message.type !== 'view' || !reading || sender.tab?.id !== reading.tabId) return;
  const { reports, source } = reading;
  reports.set(sender.frameId, { view: message.view, origin: sender.origin ?? new URL(sender.url).origin });
  if (message.view.frames?.some(({ id }) => id === null)) injectFrames(reading);
  updatePage(reading, message.again && [0, source].includes(sender.frameId));
});

/** Explains that the reader is in a frame, and offers to allow its site if that can help. */
async function showFrame(session, { host, site }) {
  const pattern = sitePattern(site);
  const canAllow = !!pattern && !(await isAllowed(pattern));
  if (session !== reading || !session.framed) return;
  session.frameSite = pattern;
  $('frame').hidden = false;
  $('allowFrame').hidden = !canAllow;
  const where = `The pages here seem to be inside a frame${host ? ` from another site, ${host}` : ''}.`;
  $('frameText').textContent = canAllow ? `${where} To read them, allow that site.`
    : `${where} The extension cannot read inside it. If the site lets you open the reader in its own tab, start reading there.`;
}
$('allowFrame').onclick = () => allow([reading.frameSite]); // permissions.onAdded does the rest

/** Finds the pages in the latest reports. Asks for moods only when they changed, or when `again` says to retry. */
function updatePage(session, again) {
  if (again) { session.source = null; session.again = true; } // possibly a new address
  const { views, closed, waiting } = joinFrames(session.reports, session.source);
  if (!views.length) return; // a frame was faster than the page around it
  const pages = views.map(({ frameId, origin, view }) => {
    const page = findPages(view, layout);
    return { frameId, origin, page, area: page ? page.width * page.height : 0 };
  });
  const [{ view: { viewWidth, viewHeight } }] = views;
  const { frameId, origin, page, area } = chooseSource(pages, session.source, viewWidth * viewHeight);
  // While the document where pages were found is there, another large frame is only an ad.
  const isNew = !views.some((view) => view.frameId === session.source);
  if (isNew && waiting > area) return; // the reader may be in there: it reports soon
  session.framed = isNew && !!closed && closed.area > area;
  if (session.framed) {
    session.inView = false;
    showFrame(session, closed);
    return say('No manga page can be read here.'); // an image beside the frame is a logo or an ad: do not send it
  }
  $('frame').hidden = true;
  if (!page) { // for example the comments below a chapter: the music goes on
    session.inView = false;
    if (!session.page) say('No manga page found yet. Open a chapter, or scroll to a page.');
    return;
  }
  session.source = frameId;
  session.origin = origin;
  const retry = session.again || !session.inView;
  session.inView = true;
  session.again = false;
  const keys = [page, ...page.ahead].map(({ key }) => key).join('\n');
  const changed = keys !== session.pages;
  if (page.key !== session.page?.key) {
    session.applied = session.changing = false;
    clearTimeout(session.timer);
    if (session.page && session.cache.has(page.key)) session.reused++;
  }
  session.page = page;
  session.pages = keys;
  if (!changed && !retry) return;
  applyPage(session);
  readAhead(session);
}

$('cooldown').onchange = () => {
  cooldown = readCooldown($('cooldown').value) ?? cooldown;
  $('cooldown').value = cooldown;
  chrome.storage.local.set({ cooldown });
  showState();
  if (reading?.page) applyPage(reading); // a change that is waiting follows the new cooldown
};
$('layout').onchange = () => {
  layout = $('layout').value;
  chrome.storage.local.set({ layout });
  if (reading) updatePage(reading);
};

/** Draws a picture of the given size, shrunk. `draw` works in the original size. Returns a base64 JPEG. */
async function toJpeg(width, height, draw) {
  const shrink = Math.min(1, 768 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * shrink)), Math.max(1, Math.round(height * shrink)));
  const context = canvas.getContext('2d');
  context.scale(canvas.width / width, canvas.height / height);
  draw(context);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

const cut = (bitmap, x, y, width, height) => toJpeg(width, height, (context) => context.drawImage(bitmap, x, y, width, height, 0, 0, width, height));

async function capture({ windowId, tabId }, page) {
  if (!(await chrome.tabs.get(tabId)).active) return null; // never photograph another tab
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 }).catch((error) => {
    if (!/activeTab/.test(error.message)) throw error;
    throw Object.assign(new Error(`${CLICK_ICON}, so the browser lets it see the page.`), { noAccess: true });
  });
  if (!(await chrome.tabs.get(tabId)).active) return null;
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const scale = bitmap.width / page.viewWidth;
  const image = await cut(bitmap, page.x * scale, page.y * scale, page.width * scale, page.height * scale);
  bitmap.close();
  return image;
}

/** Asks the tab what it shows now, because the reader may have turned the page since the last report. */
async function lookAgain(session) {
  await Promise.all([...new Set([0, session.source ?? 0])].map(async (frameId) => {
    const answer = chrome.tabs.sendMessage(session.tabId, { type: 'look' }, { frameId }).catch(() => null); // the frame may be gone
    const view = await Promise.race([answer, wait(1000)]);
    const report = session.reports.get(frameId);
    if (view && report) session.reports.set(frameId, { ...report, view });
  }));
  if (session === reading) updatePage(session);
}

/** A picture of the page in view, or null in a hidden tab. `turned` says that it may show another page. */
async function photograph(session, page) {
  const image = await capture(session, page);
  if (image) await lookAgain(session);
  return { image, turned: !!image && !(session.inView && session.page.key === page.key) };
}

/** Image servers often expect the address of the page showing the image, as the tab itself sends. */
async function sendReferer(session, urls) {
  const hosts = urls.filter((url) => /^https?:/.test(url)).map((url) => new URL(url).hostname);
  if (session.refererFor === session.origin && hosts.every((host) => session.hosts.has(host))) return;
  for (const host of hosts) session.hosts.add(host);
  if (!session.hosts.size) return;
  const { origin } = session;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [2],
      addRules: [{
        id: 2,
        condition: { initiatorDomains: [location.hostname], requestDomains: [...session.hosts], resourceTypes: ['xmlhttprequest'] },
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: `${origin}/` }] },
      }],
    });
    session.refererFor = origin;
  } catch { /* many servers do not need it */ }
}

async function download(session, url) {
  const site = sitePattern(url);
  if (site && await isAllowed(site)) {
    try {
      const response = await fetch(url, { credentials: 'include', cache: 'force-cache', signal: AbortSignal.timeout(15_000) });
      if (response.ok) return await response.blob();
    } catch { /* try copying it from the page */ }
  }
  const copy = await chrome.tabs.sendMessage(session.tabId, { type: 'copy-image', url }, { frameId: session.source ?? 0 });
  if (!copy) throw new Error('This page cannot be read in advance.');
  return (await fetch(copy)).blob();
}

/** Makes the picture of an upcoming page from its images: side by side, stacked, or cut from one. */
function drawPage(bitmaps, page) {
  if (bitmaps.length > 1) {
    const side = page.across ? 'height' : 'width'; // all images get the same height, or the same width
    const size = Math.max(...bitmaps.map((bitmap) => bitmap[side]));
    const boxes = bitmaps.map((bitmap) => ({ width: bitmap.width * (size / bitmap[side]), height: bitmap.height * (size / bitmap[side]) }));
    const length = (key) => boxes.reduce((total, box) => total + box[key], 0);
    return toJpeg(page.across ? length('width') : size, page.across ? size : length('height'), (context) => {
      let at = 0;
      bitmaps.forEach((bitmap, i) => {
        const { width, height } = boxes[i];
        context.drawImage(bitmap, page.across ? at : 0, page.across ? 0 : at, width, height);
        at += page.across ? width : height;
      });
    });
  }
  const [bitmap] = bitmaps;
  const screen = page.viewHeight * (bitmap.width / page.cssWidth);
  if (bitmap.height <= screen * 1.5) return cut(bitmap, 0, 0, bitmap.width, bitmap.height);
  const top = Math.min(page.slice * screen, bitmap.height - 1); // long strip: one screen of it
  return cut(bitmap, 0, top, bitmap.width, Math.min(screen, bitmap.height - top));
}

/** Starts loading upcoming pages, all at once. Pages from the same image share a single download. */
async function loadAhead(session, pages) {
  const { loading } = session;
  for (const key of loading.keys()) if (!pages.some((page) => page.key === key)) loading.delete(key); // skipped by the reader
  const missing = pages.filter((page) => !loading.has(page.key));
  await sendReferer(session, missing.flatMap(({ urls }) => urls));
  const bitmaps = new Map(); // address -> its decoded image
  const load = (url) => {
    if (!bitmaps.has(url)) bitmaps.set(url, download(session, url).then((blob) => createImageBitmap(blob)));
    return bitmaps.get(url);
  };
  const drawn = missing.map((page) => Promise.all(page.urls.map(load)).then((loaded) => drawPage(loaded, page)).catch(() => null));
  missing.forEach((page, i) => loading.set(page.key, drawn[i]));
  Promise.all(drawn).then(() => bitmaps.forEach((bitmap) => bitmap.then((loaded) => loaded.close(), () => {}))); // decoded images are large
}

function showAhead(session) {
  const { page, cache, failed } = session;
  showBlocked(session);
  showSaved();
  const known = page.ahead.filter((next) => cache.has(next.key)).length;
  const readable = page.ahead.filter((next) => !failed.has(next.key)).length;
  $('ahead').textContent = readable ? `Next pages ready: ${known} of ${readable}`
    : 'No upcoming pages can be read here, so pages are read one at a time.';
}

/** Plays the music for the page in view, if its answer is known. */
function applyPage(session) {
  showAhead(session);
  showUsage();
  const result = session.cache.get(session.page.key);
  if (!result || session.applied || mode !== 'follow') return;
  session.mood = result.mood;
  session.energy = result.energy;
  const option = playableChoice(result, listOptions(ready()));
  clearTimeout(session.timer);
  session.changing = false;
  if (!option) return;
  const left = sameOption(option, current) ? 0 : cooldownLeft(current, option, (Date.now() - since) / 1000, cooldown);
  if (left > 0) { // the page may still be in view when the music may change
    session.changing = true;
    session.timer = setTimeout(() => { if (session === reading) applyPage(session); }, left * 1000 + 50);
    if (!held) say(`Page: ${result.mood}.`);
    return;
  }
  session.applied = true;
  if (!sameOption(option, current)) playOption(option);
  else if (!held) say(`Page: ${result.mood}. Keeping the music.`);
}

/** Waits until the next request is allowed. session.wake ends it early. */
const waitForTurn = (session) => Promise.race([
  wait(Math.max(0, (session.nextRequest ?? 0) - Date.now())), new Promise((resolve) => { session.wake = resolve; }),
]);

async function readAhead(session) {
  if (session.busy) return;
  session.busy = true;
  const { cache, failed } = session;
  while (session === reading && mode === 'follow' && pagesToRead(session.page, cache, failed, pageReader().local).length) {
    await waitForTurn(session);
    if (session !== reading || mode !== 'follow') break;
    const reader = pageReader();
    if (!reader.ready) {
      session.problem = 'No Gemini key: pages are not read.';
      showUsage();
      playWithoutPages(session.energy);
      break;
    }
    if (!cache.has(session.page.key)) await lookAgain(session);
    if (session !== reading) break;
    const { page } = session; // the reader may have moved while waiting
    // A page that was scrolled away cannot be photographed. It is reported when it is back.
    const wanted = pagesToRead(page, cache, failed, reader.local).filter((target) => target !== page || session.inView).slice(0, reader.maxImages);
    if (!wanted.length) break;
    try {
      const options = listOptions(ready());
      if (!options.length) { stopReading(folder ? `No playable songs are left in “${folder}”.` : 'No playable songs are left.'); break; }
      const ahead = wanted.filter((target) => target !== page);
      const [{ image, turned }] = await Promise.all([wanted.includes(page) ? photograph(session, page) : {}, loadAhead(session, ahead)]);
      if (session !== reading) break;
      if (turned) { // this picture would give the page the mood of another one
        session.nextRequest = Math.max(session.nextRequest ?? 0, Date.now() + 500);
        continue;
      }
      const loaded = image ? [{ key: page.key, image }] : [];
      // A slow upcoming page must not hold up the page in view. It goes along next time.
      const late = image ? wait(AHEAD_WAIT_MS) : new Promise(() => {});
      const images = await Promise.all(ahead.map(({ key }) => Promise.race([session.loading.get(key), late])));
      ahead.forEach(({ key }, i) => {
        if (images[i]) loaded.push({ key, image: images[i] });
        else if (images[i] === null) { failed.add(key); session.loading.delete(key); }
      });
      if (session !== reading) break;
      if (!loaded.length) {
        if (!cache.has(page.key)) break; // the manga tab is hidden; it reports again when shown
        continue;
      }
      session.nextRequest = Date.now() + (reader.local ? LOCAL_GAP_MS : PAGE_GAP_MS);
      const { pages, model } = await reader.readPages({
        images: loaded.map(({ image }) => image), options, previousMood: session.mood, direction: page.direction,
        onRequest: () => { session.requests++; if (session === reading) showUsage(); },
        currentIndex: options.findIndex((option) => sameOption(option, current)),
      });
      loaded.forEach(({ key }, i) => {
        cache.set(key, { mood: pages[i].mood, energy: pages[i].energy, option: options[pages[i].choice] });
        session.loading.delete(key);
      });
      session.model = model;
      session.problem = '';
      if (session === reading) applyPage(session);
    } catch (error) {
      if (session === reading) {
        const again = new Date(Date.now() + Math.min(error.retryAfter ?? 0, 600) * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        session.problem = error.limited ? `${pageReader().name}’s ${pageReader().id === 'gemini' ? 'free ' : ''}limit is reached. New pages are read again after ${again}.` : '';
        showUsage();
        if (!session.cache.has(session.page.key)) {
          say(error.limited ? 'The music goes on without reading pages.' : `${error.message} The music goes on.`);
          if (!error.noAccess) playWithoutPages(session.energy);
        }
      }
      if (!error.noAccess) session.nextRequest = Date.now() + (error.limited ? Math.min(error.retryAfter, 600) * 1000 : PAGE_GAP_MS);
      if (session.page.key === page.key) break; // turning the page tries again
    }
  }
  session.busy = false;
}

// --- Moving between the side panel and the player window ---

let panelWindowId;

const packed = () => {
  const state = moved ?? packState({ reading, current, since, mode, info: player.info, paused: player.state === 'paused' });
  return state && { ...state, panelWindowId };
};

/** Takes over from the player window, or from a panel that was just closed. */
async function takeOver() {
  const { handover } = await chrome.storage.session.get('handover');
  await chrome.storage.session.remove('handover');
  // The window answers and closes itself. Without one, nobody answers.
  return handover ?? (inWindow ? null : await chrome.runtime.sendMessage({ type: 'take-over' }).catch(() => null)) ?? null;
}

/** Tells the background what is playing, so that it can go on when this panel closes. */
function reportState() {
  let port;
  const connect = () => {
    port = chrome.runtime.connect({ name: 'panel' });
    port.onDisconnect.addListener(connect); // Chrome restarted the background
    report();
  };
  const report = () => port.postMessage(packed());
  connect();
  setInterval(report, 1000);
  addEventListener('pagehide', report);
}

/** Goes on with what was handed over, once the player is ready. */
async function goOn() {
  const { current: option, time, paused } = moved;
  moved = null;
  if (reading) follow(reading);
  if (!option) return;
  if (!paused) return playOption(option, time);
  player.cue(option, time);
  say('Paused. Press play in the player to go on.');
}

// --- Start ---

const showVolume = () => $('volume').style.setProperty('--level', `${$('volume').value}%`);
$('volume').oninput = () => { showVolume(); player.setVolume(Number($('volume').value)); };
$('volume').onchange = () => chrome.storage.local.set({ volume: player.volume }); // once, when the slider is let go
$('keyForm').onsubmit = async (event) => {
  event.preventDefault();
  apiKey = $('key').value.trim();
  await chrome.storage.local.set({ apiKey });
  $('key').value = '';
  $('settings').open = !apiKey && !pageReader().ready;
  say(apiKey ? 'Key saved.' : 'Key removed.');
  showReader();
  if (!reading) return showUsage();
  reading.nextRequest = 0; // the limits belong to the key
  reading.wake?.();
  if (reading.page) readAhead(reading);
};

// --- Who reads the pages ---

/** The form for the provider in the list, and who reads the pages now. The two differ until a new one is saved. */
function showReader() {
  const now = pageReader();
  const id = $('provider').value;
  const { baseUrl = '', model = '', local = false } = PROVIDERS[id];
  const config = readers.configs?.[id];
  $('readerNow').textContent = now.id === 'gemini' ? `Pages are read by Gemini${now.ready ? '' : ', once you add its key'}.`
    : `Pages are read by ${now.name}, with ${readers.configs[now.id].model}.`;
  $('ownKey').hidden = id === 'gemini';
  $('addressField').hidden = id !== 'custom';
  $('localHelp').hidden = !local;
  $('keyField').hidden = $('paidHelp').hidden = local;
  $('address').value = config?.baseUrl ?? baseUrl;
  $('model').value = config?.model ?? model;
  showLocalModel();
  $('readerKey').value = '';
  $('readerKey').placeholder = config?.apiKey ? 'Saved. Type to replace it' : id === 'custom' ? 'Empty if it needs none' : 'Your own key';
  $('saveReader').textContent = config ? 'Test and use' : 'Test and save';
  $('forgetReader').hidden = !config;
  $('readerProblem').textContent = '';
  $('withKey').hidden = !!now.local;
  $('pagesGoTo').textContent = now.id === 'gemini' ? 'Google’s Gemini' : now.local ? 'Ollama on this computer, and to nobody else' : now.name === now.site ? now.name : `${now.name} (${now.site})`;
  $('otherTerms').hidden = now.id === 'gemini' || now.local;
}

/** The models for an AI on this computer. A click puts one in the form. */
for (const { model, download, card, mac, note } of LOCAL_MODELS) {
  const button = el('button', { type: 'button', value: model });
  button.append(el('b', { textContent: model }), el('span', { textContent: `${note}.` }), el('span', { textContent: `${download} download. Needs a ${card} graphics card or ${mac} Mac.` }));
  button.onclick = () => { $('model').value = model; showLocalModel(); };
  const item = el('li');
  item.append(button);
  $('localModels').append(item);
}
function showLocalModel() {
  const model = $('model').value.trim();
  $('pull').textContent = `ollama pull ${model || LOCAL_MODELS[1].model}`;
  for (const button of $('localModels').querySelectorAll('button')) button.setAttribute('aria-pressed', button.value === model);
}
$('model').oninput = showLocalModel;
$('copyPull').onclick = async () => {
  await navigator.clipboard.writeText($('pull').textContent);
  $('copyPull').textContent = 'Copied';
  setTimeout(() => { $('copyPull').textContent = 'Copy'; }, 2000);
};

/**
 * Ollama answers only requests that come from the computer itself, and refuses the origin that browsers add to those
 * of an extension. The reader chose it and allowed the access, so this panel's requests to it go without an origin.
 */
const openLocal = () => chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [3],
  addRules: [{
    id: 3,
    condition: { initiatorDomains: [location.hostname], urlFilter: `|${PROVIDERS.ollama.baseUrl}/`, resourceTypes: ['xmlhttprequest'] },
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
  }],
});

async function saveReaders(provider, configs) {
  readers = { provider, configs };
  await chrome.storage.local.set({ readers });
  $('provider').value = pageReader().id;
  showReader();
  render();
}

$('provider').onchange = async () => {
  if ($('provider').value !== 'gemini') return showReader(); // used once it has passed the test
  await saveReaders('gemini', readers.configs);
  say('Gemini reads the pages from now on.');
};

/** A picture of a number, to find out whether a model sees it. */
async function numberPicture(number) {
  return toJpeg(320, 160, (context) => {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 320, 160);
    context.fillStyle = '#000';
    context.font = 'bold 110px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(number), 160, 84);
  });
}

$('readerForm').onsubmit = async (event) => {
  event.preventDefault();
  const id = $('provider').value;
  if (id === 'gemini' || testing || reading) return;
  const problem = (text) => { $('readerProblem').textContent = text; };
  const before = readers.configs?.[id];
  const config = { model: $('model').value.trim() };
  try {
    config.baseUrl = cleanAddress($('address').value);
  } catch (error) { return problem(error.message); }
  // A saved key only ever goes to the address it was saved for.
  config.apiKey = $('readerKey').value.trim() || (before?.baseUrl === config.baseUrl ? before.apiKey : '');
  if (!config.model) return problem('Write the name of a model that sees images.');
  const { local } = PROVIDERS[id];
  if (!config.apiKey && id !== 'custom' && !local) return problem('Add your API key.');
  const site = sitePattern(config.baseUrl);
  problem('');
  testing = true;
  render();
  try {
    // Nothing slow may come before this, or the click no longer counts.
    if (!(await allow([site]))) return problem(`Without access to ${siteName(site)}, the extension cannot send it pages.`);
    if (local) await openLocal();
    $('saveReader').textContent = local ? 'Loading the model…' : 'Testing…';
    const number = 100 + Math.floor(Math.random() * 900);
    await chooseReader({ provider: id, configs: { [id]: config } }).checkVision({ image: await numberPicture(number), number });
    testing = false;
    await saveReaders(id, { ...readers.configs, [id]: config });
    say(`The test worked. ${pageReader().name} reads the pages from now on.`);
  } catch (error) {
    problem(`${error.message} Nothing was changed.`);
  } finally {
    testing = false;
    $('saveReader').textContent = readers.configs?.[id] ? 'Test and use' : 'Test and save';
    render();
  }
};

$('forgetReader').onclick = async () => {
  const id = $('provider').value;
  const { [id]: forgotten, ...configs } = readers.configs;
  const { name } = chooseReader({ provider: id, configs: readers.configs });
  await saveReaders(readers.provider === id ? 'gemini' : readers.provider, configs);
  const site = sitePattern(forgotten.baseUrl);
  const shared = Object.values(configs).some(({ baseUrl }) => sitePattern(baseUrl) === site);
  if (!shared) await chrome.permissions.remove({ origins: [site] }).catch(() => {}); // refused while all sites are allowed
  say(`${name} ${PROVIDERS[id].local ? 'is' : 'and its key are'} forgotten.${pageReader().ready ? ` ${pageReader().name} reads the pages.` : ''}`);
};

document.body.classList.toggle('inWindow', inWindow);
if (inWindow) {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.type !== 'take-over') return;
    reply(packed());
    window.close();
  });
} else {
  panelWindowId = (await chrome.windows.getCurrent()).id;
  await refreshTab();
}
moved = await takeOver();
if (inWindow && !moved) window.close(); // for example a window Chrome reopened after a restart
if (moved) {
  ({ current, since, mode } = moved);
  reading = moved.reading && newSession(moved.reading);
  $('mode').value = mode;
}
if (!inWindow && !ownWindow) reportState(); // closing the panel's own window ends the music
await chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }); // keep the key away from web pages
let noticeSeen; // saved when Gemini was the only provider
({ apiKey = '', readers = {}, queue = [], songs = {}, folders = [], folder = '', noticeSeen, agreed = noticeSeen ? [PROVIDERS.gemini.site] : [], layout = 'auto' }
  = await chrome.storage.local.get(['apiKey', 'readers', 'queue', 'songs', 'folders', 'folder', 'noticeSeen', 'agreed', 'layout']));
folders = openFolders(folders, queue);
if (!findFolder(folders, folder)) folder = '';
if (!LAYOUTS.includes(layout)) layout = 'auto';
$('layout').value = layout;
cooldown = readCooldown((await chrome.storage.local.get('cooldown')).cooldown) ?? DEFAULT_COOLDOWN;
$('cooldown').value = cooldown;
const { volume = 70 } = await chrome.storage.local.get('volume');
$('volume').value = player.volume = player.level = volume;
showVolume();
for (const song of Object.values(songs)) delete song.progress; // left over from an interruption
$('settings').open = !pageReader().ready;
for (const [id, { label }] of Object.entries(PROVIDERS)) $('provider').append(el('option', { value: id, textContent: label }));
$('provider').value = pageReader().id;
if (pageReader().local) await openLocal();
showReader();
render();
try {
  await player.open($('player'));
  if (moved) goOn();
  else say(ready().length ? 'Ready. Open a manga page and press Start reading.' : 'Ready. Add a YouTube playlist to begin.');
} catch (error) { say(error.message); }
render();
