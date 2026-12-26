import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseSource, joinFrames } from '../extension/lib/frames.js';
import { findPages } from '../extension/lib/layout.js';

// A window of 1000 x 900.
const SITE = 'https://manga.example';
const READER = 'https://reader.example';
const img = (url, left, top, width = 600, height = 850) => ({ url, box: { left, top, width, height }, ratio: width / height, canvas: false });
const frame = (id, left, top, width, height, more) => ({ id, box: { left, top, width, height }, host: 'reader.example', site: READER, turns: 0, ...more });
const report = (id, items, frames = [], viewWidth = 1000, viewHeight = 900, origin = SITE) => ({ origin, view: { id, viewWidth, viewHeight, items, frames } });
const join = (reports, source) => joinFrames(new Map(Object.entries(reports).map(([frameId, value]) => [Number(frameId), value])), source);
const rect = (page) => page && [page.x, page.y, page.width, page.height];

test('a page without frames is read as before', () => {
  const items = [img('a', 200, -100), img('b', 200, 750)];
  const { views, closed, waiting } = join({ 0: report('top', items) });
  assert.deepEqual([views.length, closed, waiting], [1, null, 0]);
  assert.deepEqual(findPages(views[0].view), findPages({ viewWidth: 1000, viewHeight: 900, items }));
  assert.deepEqual(join({ 5: report('early', items) }).views, []); // the page itself has not reported yet
});

test('a page in a frame is measured in the window', () => {
  const { views } = join({ 0: report('top', [], [frame('in', 100, 50, 800, 850)]), 7: report('in', [img('a', 100, 0, 600, 800), img('b', 100, 800, 600, 800)], [], 800, 850, READER) });
  assert.deepEqual(views.map(({ frameId, origin }) => [frameId, origin]), [[0, SITE], [7, READER]]);
  const page = findPages(views[1].view);
  assert.deepEqual(rect(page), [200, 50, 600, 800]);
  assert.deepEqual([page.viewWidth, page.ahead.map(({ key }) => key)], [1000, ['b#0']]);
});

test('what a frame hides is not in view', () => {
  // The frame ends at 550. Its second image would be in the window, but the frame cuts it off.
  const { views } = join({ 0: report('top', [], [frame('in', 0, 50, 1000, 500)]), 7: report('in', [img('a', 200, -700, 600, 800), img('b', 200, 100, 600, 800)], [], 1000, 500) });
  const page = findPages(views[1].view);
  assert.deepEqual([page.key, ...rect(page)], ['b#0', 200, 150, 600, 400]);
});

test('a frame as tall as the whole chapter scrolls with the page', () => {
  const pages = ['a', 'b', 'c', 'd'].map((url, i) => img(url, 200, i * 850));
  const at = (scroll) => findPages(join({ 0: report('top', [], [frame('in', 0, 200 - scroll, 1000, 3400)]), 7: report('in', pages, [], 1000, 3400) }).views[1].view);
  assert.equal(at(0).key, 'a#0');
  assert.deepEqual([at(1900).key, ...rect(at(1900))], ['c#0', 200, 0, 600, 850]);
  const strip = join({ 0: report('top', [], [frame('in', 0, -1000, 1000, 4000)]), 7: report('in', [img('s', 200, 0, 600, 4000)], [], 1000, 4000) });
  assert.equal(findPages(strip.views[1].view).key, 's#1'); // cut by the window's height, not the frame's
});

test('a slider in a frame is measured in the window too', () => {
  const items = [img('a', -600, 0), img('b', 0, 0)].map((item) => ({ ...item, clip: { left: 0, top: 0, width: 600, height: 850 } }));
  const { views } = join({ 0: report('top', [], [frame('in', 200, 50, 600, 850)]), 7: report('in', items, [], 600, 850) });
  assert.deepEqual([findPages(views[1].view).key, ...rect(findPages(views[1].view))], ['b#0', 200, 50, 600, 850]);
});

test('facing pages in a frame further down the window', () => {
  const { views } = join({ 0: report('top', [], [frame('in', 0, 200, 1000, 700)]), 7: report('in', [img('a', 500, 0, 500, 700), img('b', 0, 0, 500, 700)], [], 1000, 700) });
  assert.deepEqual([findPages(views[1].view).key, findPages(views[1].view).direction], ['a b', 'rtl']);
});

test('frames in frames, and frames shrunk by their page', () => {
  const { views } = join({
    0: report('top', [], [frame('mid', 0, 100, 1000, 800)]),
    3: report('mid', [], [frame('in', 100, 0, 800, 800)], 2000, 1600, 'null'), // drawn at half size
    4: report('in', [img('a', 0, 0, 800, 800)], [], 800, 800, 'null'),
  });
  assert.equal(views.length, 2); // 'in' is only 400 wide and 400 high in the window: too small
  assert.equal(views[1].origin, SITE); // written by the page, so it has no address of its own
  const large = join({
    0: report('top', [], [frame('mid', 0, 100, 1000, 800)]),
    3: report('mid', [], [frame('in', 200, 0, 1600, 1600)], 2000, 1600),
    4: report('in', [img('a', 0, 0, 1600, 1600)], [], 1600, 1600, READER),
  });
  assert.deepEqual(rect(findPages(large.views[2].view)), [100, 100, 800, 800]);
});

test('says which frame cannot be read, and which is not known yet', () => {
  const closed = (...frames) => join({ 0: report('top', [], frames) });
  assert.deepEqual(closed(frame('', 0, 0, 1000, 800)).closed, { area: 800_000, host: 'reader.example', site: READER });
  assert.equal(closed(frame('', 0, 0, 970, 250)).closed, null); // an ad
  assert.equal(closed(frame('', 0, 900, 1000, 800)).closed, null); // further down
  assert.equal(closed(frame(null, 0, 0, 1000, 800)).waiting, 800_000);
  assert.equal(closed(frame('in', 0, 0, 1000, 800)).waiting, 800_000); // it has a watcher, which has not reported yet
  assert.equal(join({ 0: report('top', [], [frame('mid', 0, 0, 1000, 900)]), 3: report('mid', [], [frame('', 0, 0, 1000, 800)]) }).closed.area, 800_000);
});

test('small frames are not read, except the one with the manga', () => {
  const reports = { 0: report('top', [], [frame('in', 0, 800, 1000, 900)]), 7: report('in', [img('a', 200, 0)]) };
  assert.equal(join(reports).views.length, 1);
  assert.equal(join(reports, 7).views.length, 2);
});

test('a page may claim the same frame twice, or itself, without harm', () => {
  const twice = join({ 0: report('top', [], [frame('in', 0, 0, 1000, 900), frame('in', 0, 0, 1000, 900)]), 7: report('in', [], [frame('in', 0, 0, 1000, 900), frame('top', 0, 0, 1000, 900)]) });
  assert.equal(twice.views.length, 2);
});

test('clicks beside a frame count as turning a drawn page inside it', () => {
  const canvas = { ...img('canvas 0', 0, 0), canvas: true };
  const url = (turns) => join({ 0: report('top', [], [frame('in', 0, 0, 1000, 900, { turns })]), 7: report('in', [canvas, img('a', 0, 0)]) }).views[1].view.items.map((item) => item.url);
  assert.notEqual(url(1)[0], url(2)[0]);
  assert.equal(url(1)[1], 'a');
  canvas.known = true; // compared by what is drawn
  assert.equal(url(1)[0], url(2)[0]);
});

test('stays with the document that has the manga', () => {
  const choose = (areas, source) => chooseSource(areas.map((area, frameId) => ({ frameId, area })), source, 900_000).frameId;
  assert.equal(choose([100_000, 500_000], null), 1);
  assert.equal(choose([500_000, 500_000], null), 0); // the page itself first
  assert.equal(choose([100_000, 300_000], 0), 0); // an ad below the last page
  assert.equal(choose([0, 300_000], 0), 0);
  assert.equal(choose([100_000, 500_000], 0), 1); // a reader opened in a frame, next to a cover
  assert.equal(choose([100_000, 500_000], 9), 1); // that frame is gone
});
