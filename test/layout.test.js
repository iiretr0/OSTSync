import assert from 'node:assert/strict';
import test from 'node:test';
import { findPages } from '../extension/lib/layout.js';

// A window of 1000 x 900. Pages are named by letter.
const img = (url, left, top, width = 600, height = 850) => ({ url, box: { left, top, width, height }, ratio: width / height, canvas: false });
const hidden = (url, ratio = 0) => ({ url, box: null, ratio, canvas: false });
const find = (items, layout) => findPages({ viewWidth: 1000, viewHeight: 900, items }, layout);
const keys = (page) => page && [page.key, ...page.ahead.map(({ key }) => key)];

test('one page at a time, with the next three', () => {
  const pages = ['a', 'b', 'c', 'd', 'e'].map((url, i) => img(url, 200, i * 850));
  const page = find(pages);
  assert.deepEqual(keys(page), ['a#0', 'b#0', 'c#0', 'd#0']);
  assert.deepEqual([page.x, page.y, page.width, page.height, page.direction], [200, 0, 600, 850, '']);
  assert.deepEqual(keys(find([hidden('a', 0.7), img('b', 200, 0), hidden('c', 0.7), hidden('d')])), ['b#0', 'c#0', 'd#0']);
});

test('ignores small images and finds nothing in an empty page', () => {
  assert.equal(find([]), null);
  assert.equal(find([hidden('a')]), null);
  assert.equal(find([img('icon', 0, 0, 150, 150)]), null);
  assert.deepEqual(keys(find([img('cover', 0, 0, 200, 300), img('a', 300, 0), img('ad', 0, 900, 200, 300), img('b', 300, 900)])), ['a#0', 'b#0']);
});

test('a long strip is read one screen at a time', () => {
  const page = find([img('a', 200, -1000, 600, 4000), hidden('b')]);
  assert.deepEqual(keys(page), ['a#1', 'a#2', 'a#3', 'a#4']);
  assert.deepEqual([page.y, page.height, page.direction], [0, 900, 'vertical']);
  assert.deepEqual(keys(find([img('a', 200, -2900, 600, 4000), hidden('b')])), ['a#3', 'a#4', 'b#0']);
});

test('short pieces of a webtoon are read a screenful at a time', () => {
  const strip = (scroll) => 'abcdefghijkl'.split('').map((url, i) => img(url, 200, i * 300 - scroll, 600, 300));
  const page = find(strip(0));
  assert.deepEqual(keys(page), ['a b c', 'd e f', 'g h i', 'j k l']);
  assert.deepEqual([page.height, page.direction], [900, 'vertical']);
  assert.deepEqual(keys(find(strip(1000))), ['d e f', 'g h i', 'j k l']); // same pages after scrolling
  assert.deepEqual(keys(find([...strip(0).slice(0, 8), hidden('i')])), ['a b c', 'd e f']); // "g h" may still grow
  assert.deepEqual(keys(find(strip(0), 'rtl')).slice(0, 2), ['a#0', 'b#0']); // the reader says: not a strip
});

test('taller pieces are only joined when the reader chose a vertical strip', () => {
  const pieces = ['a', 'b', 'c', 'd'].map((url, i) => img(url, 200, i * 700, 600, 700));
  assert.equal(find(pieces).key, 'a#0');
  assert.equal(find(pieces, 'vertical').direction, 'vertical');
  const small = ['a', 'b', 'c', 'd'].map((url, i) => img(url, 200, i * 545, 600, 545));
  assert.equal(find(small, 'vertical').key, 'a#0'); // two would be more than a screen
});

test('two facing pages are one page, in either direction', () => {
  const page = find([img('a', 500, 0, 500), img('b', 0, 0, 500), hidden('c', 0.7), hidden('d', 0.7), hidden('wide', 1.4), hidden('e'), hidden('f')]);
  assert.deepEqual(keys(page), ['a b', 'c d', 'wide#0', 'e f']);
  assert.deepEqual([page.x, page.width, page.direction], [0, 1000, 'rtl']);
  assert.deepEqual(page.ahead[0].urls, ['d', 'c']); // drawn as the reader will show it: first page on the right
  const comic = find([img('a', 0, 0, 500), img('b', 500, 0, 500), hidden('c'), hidden('d')], 'ltr');
  assert.deepEqual([comic.direction, comic.ahead[0].urls], ['ltr', ['c', 'd']]);
  const scrolled = ['a', 'b', 'c', 'd'].map((url, i) => img(url, (i % 2) * 500, Math.floor(i / 2) * 850, 500));
  assert.deepEqual(keys(find(scrolled)), ['a b', 'c d']);
});

test('a cover alone, then facing pages', () => {
  const pages = [img('cover', 250, 0, 500), img('a', 500, 850, 500), img('b', 0, 850, 500), img('c', 500, 1700, 500), img('d', 0, 1700, 500)];
  assert.deepEqual(keys(find(pages)), ['cover#0', 'a b', 'c d']);
});

test('a row scrolled sideways follows the reading direction', () => {
  const leftwards = ['a', 'b', 'c', 'd'].map((url, i) => img(url, 200 - i * 620, 0));
  assert.deepEqual(keys(find(leftwards)), ['a#0', 'b#0', 'c#0', 'd#0']);
  assert.equal(find(leftwards).direction, 'rtl');
  // The document lists the last page first. Only the reader's choice can tell.
  const lastFirst = ['d', 'c', 'b', 'a'].map((url, i) => img(url, 200 - (3 - i) * 620, 0));
  assert.deepEqual(keys(find(lastFirst, 'rtl')), ['a#0', 'b#0', 'c#0', 'd#0']);
  assert.deepEqual(keys(find(leftwards, 'rtl')), ['a#0', 'b#0', 'c#0', 'd#0']);
  assert.deepEqual(keys(find(leftwards.toReversed(), 'ltr')), ['a#0']); // the last page of a comic
});

test('pages that a slider keeps out of sight are not in view', () => {
  const clip = { left: 200, top: 0, width: 600, height: 850 };
  const slide = (from, width, urls, more) => urls.split('').map((url, i) => ({ ...img(url, 200 + (i - from) * width, 0, width), clip, ...more }));
  assert.deepEqual(keys(find(slide(1, 600, 'abcde'))), ['b#0', 'c#0', 'd#0', 'e#0']);
  assert.deepEqual(keys(find(slide(1, 400, 'abc', { clip: { left: 200, top: 0, width: 400, height: 850 } }))), ['b#0', 'c#0']); // not a pair, though both fit the window
  const page = find(slide(2, 300, 'abcdef'));
  assert.deepEqual([keys(page), page.x, page.width], [['c d', 'e f'], 200, 600]);
  // Each page in a box of its own, which the slider cuts off too.
  const boxed = slide(2, 300, 'abcdef').map((item) => {
    const left = Math.max(item.box.left, 200);
    return { ...item, clip: { ...clip, left, width: Math.max(0, Math.min(item.box.left + 300, 800) - left) } };
  });
  assert.deepEqual([keys(find(boxed)), find(boxed).width], [['c d', 'e f'], 600]);
});

test('drawn pages (canvas) are read only when in view', () => {
  const canvas = (url, left, top, width) => ({ ...img(url, left, top, width), canvas: true });
  assert.deepEqual(keys(find([canvas('a', 200, 0, 600), canvas('b', 200, 850, 600)])), ['a#0']);
  assert.deepEqual(keys(find([canvas('a', 500, 0, 500), canvas('b', 0, 0, 500)])), ['a b']);
});
