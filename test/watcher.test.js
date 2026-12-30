import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { openMangaPage } from '../testing/manga-page.js';
import { advance } from '../testing/time.js';

const url = (n) => `https://img.example/${n}.jpg`;
const SETTLED = 1_000; // longer than the watcher waits after the last movement

afterEach(() => mock.timers.reset());

/** A chapter with its pages below each other. */
async function openStrip(count = 5) {
  const manga = openMangaPage();
  for (let i = 0; i < count; i++) manga.addImage({ src: url(i + 1), screen: i });
  manga.watch();
  await advance(SETTLED);
  return manga;
}

test('reports the page in view and the next ones when it starts', async () => {
  const manga = await openStrip();
  assert.deepEqual(manga.inView, [url(1)]);
  assert.deepEqual(manga.upcoming, [url(2), url(3), url(4)]);
  assert.equal(manga.views[0].again, true); // new here, so worth another try
});

test('reports a new page once, after the reader stops scrolling', async () => {
  const manga = await openStrip();
  const before = manga.views.length;
  for (const screen of [0.3, 0.8, 1.4, 1.9, 2]) {
    manga.scrollTo(screen);
    await advance(200);
  }
  assert.equal(manga.views.length, before, 'nothing while it moves');
  await advance(SETTLED);
  assert.equal(manga.views.length, before + 1);
  assert.deepEqual(manga.inView, [url(3)]);
  assert.equal(manga.views.at(-1).again, false);
});

test('is quiet while nothing changes', async () => {
  const manga = await openStrip();
  const before = manga.views.length;
  manga.document.body.append(manga.document.createElement('p')); // a comment
  manga.document.body.className = 'menu-open';
  manga.press('Shift');
  manga.scrollTo(0);
  await advance(5_000);
  assert.equal(manga.views.length, before);
});

/** A reader that turns pages by itself: another image in the same place, without a click or a new address. */
async function turnPage(loadingMs) {
  const manga = openMangaPage();
  const img = manga.addImage({ src: url(1) });
  manga.watch();
  await advance(SETTLED);
  img.src = url(2);
  await advance(loadingMs);
  manga.finish(img);
  await advance(SETTLED);
  return manga;
}

test('notices a page turn that puts another image in the same place', async () => {
  assert.deepEqual((await turnPage(200)).inView, [url(2)]);
});

test('notices that page turn also when the image loads slowly', async () => {
  assert.deepEqual((await turnPage(3_000)).inView, [url(2)]);
});

test('notices a page turn in readers that keep all pages and show one', async () => {
  const manga = openMangaPage();
  const [one, two] = [1, 2].map((n) => manga.addImage({ src: url(n) }));
  two.style.display = 'none';
  manga.watch();
  await advance(SETTLED);
  assert.deepEqual(manga.inView, [url(1)]);
  one.style.display = 'none';
  two.style.display = '';
  await advance(SETTLED);
  assert.deepEqual(manga.inView, [url(2)]);
});

test('notices a page turn while something else on the page never stops moving', async () => {
  const manga = openMangaPage();
  const img = manga.addImage({ src: url(1) });
  const banner = manga.document.body.appendChild(manga.document.createElement('div'));
  setInterval(() => { banner.style.width = `${Date.now() % 97}px`; }, 100);
  manga.watch();
  await advance(SETTLED);
  img.src = url(2);
  manga.finish(img);
  await advance(2 * SETTLED);
  assert.deepEqual(manga.inView, [url(2)]);
});

test('notices the next chapter in readers that do not load a new address', async () => {
  const manga = await openStrip(2);
  manga.window.history.pushState({}, '', '/chapter/2');
  manga.document.body.replaceChildren();
  manga.scrollTo(0);
  for (const n of [11, 12]) manga.addImage({ src: url(n), screen: n - 11 });
  await advance(SETTLED);
  assert.deepEqual(manga.inView, [url(11)]);
  assert.deepEqual(manga.upcoming, [url(12)]);
});

test('notices a turn in readers that draw their pages, by click or by key', async () => {
  const manga = openMangaPage();
  const canvas = manga.addCanvas();
  manga.watch();
  await advance(SETTLED);
  const pages = [manga.inView.join()];
  for (const turn of [() => manga.press('ArrowLeft'), () => manga.click(canvas)]) {
    turn();
    await advance(SETTLED);
    pages.push(manga.inView.join());
  }
  assert.equal(new Set(pages).size, 3, 'each turn is a new page');
});

test('notices a page that moved without any event', async () => {
  const manga = await openStrip();
  for (const [i, img] of [...manga.document.images].entries()) img.place.top = (i - 2) * manga.window.innerHeight;
  await advance(2_500);
  assert.deepEqual(manga.inView, [url(3)]);
});

test('follows a slow scroll that does not stop, but not a fast one', async () => {
  const manga = await openStrip(40);
  const scroll = async (from, step) => {
    const before = manga.views.length;
    for (let i = 0; i < 80; i++) { manga.scrollTo(from + i * step); await advance(100); }
    return manga.views.length - before;
  };
  assert.ok(await scroll(0, 0.03) >= 2);
  await advance(SETTLED);
  assert.equal(await scroll(3, 0.3), 0);
});

test('answers the panel with what is on screen at that moment', async () => {
  const manga = await openStrip();
  manga.scrollTo(3);
  const { items } = await manga.ask({ type: 'look' });
  assert.equal(items.findIndex(({ box }) => box.top === 0), 3);
});

test('a modifier key does not turn a drawn page', async () => {
  const manga = openMangaPage();
  manga.addCanvas();
  manga.watch();
  await advance(SETTLED);
  const before = manga.inView.join();
  manga.press('Shift');
  await advance(SETTLED);
  assert.equal(manga.inView.join(), before);
});

test('knows upcoming images that the site has not loaded yet', async () => {
  const manga = openMangaPage();
  manga.addImage({ src: url(1) });
  manga.addImage({ 'data-src': '/images/2.jpg', screen: 1 });
  manga.addImage({ src: 'data:image/gif;base64,R0lGOD', 'data-lazy-src': url(3), screen: 2, loaded: false });
  manga.addImage({ src: url(4), screen: 3, loaded: false });
  manga.watch();
  await advance(SETTLED);
  assert.deepEqual(manga.inView, [url(1)]);
  assert.deepEqual(manga.upcoming, ['https://manga.example/images/2.jpg', url(3), url(4)]);
});

test('notices images that are added later', async () => {
  const manga = await openStrip(1);
  assert.deepEqual(manga.upcoming, []);
  manga.addImage({ src: url(2), screen: 1 });
  await advance(SETTLED);
  assert.deepEqual(manga.upcoming, [url(2)]);
});

test('is quiet in a hidden tab, and reports again when it is shown', async () => {
  const manga = await openStrip();
  manga.setVisible(false);
  const before = manga.views.length;
  manga.scrollTo(1);
  await advance(5_000);
  assert.equal(manga.views.length, before);
  manga.setVisible(true);
  await advance(SETTLED);
  assert.deepEqual(manga.inView, [url(2)]);
  assert.equal(manga.views.at(-1).again, true);
});

test('started twice in one page, it reports once', async () => {
  const manga = await openStrip();
  manga.watch();
  await advance(SETTLED);
  const before = manga.views.length;
  manga.scrollTo(1);
  await advance(SETTLED);
  assert.equal(manga.views.length, before + 1);
});

test('is quiet after it is stopped, also about a movement just before', async () => {
  const manga = await openStrip();
  const before = manga.views.length;
  manga.scrollTo(1);
  manga.window.ostSyncStop();
  await advance(SETTLED);
  manga.scrollTo(2);
  manga.addImage({ src: url(9), screen: 2 });
  await advance(SETTLED);
  assert.equal(manga.views.length, before);
});

test('copies an image for the panel, and answers when it is gone', async () => {
  const manga = await openStrip(2);
  const drawn = [];
  manga.window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage: (img) => drawn.push(img.src) });
  manga.window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,copy';
  assert.equal(await manga.ask({ type: 'copy-image', url: url(2) }), 'data:image/jpeg;base64,copy');
  assert.deepEqual(drawn, [url(2)]);
  assert.equal(await manga.ask({ type: 'copy-image', url: url(9) }), null);
});

test('stops for good when the extension was updated, without errors in the page', async () => {
  const manga = await openStrip();
  let tries = 0;
  manga.window.chrome.runtime = { sendMessage: () => { tries++; throw new Error('Extension context invalidated.'); } };
  manga.scrollTo(1);
  await advance(SETTLED);
  assert.equal(tries, 1);
  manga.scrollTo(2);
  await advance(5_000);
  assert.equal(tries, 1);
});
