// Works out what counts as a page, and which pages come next. No browser code here, so it is easy to test.
//
// watcher.js reports a view: { viewWidth, viewHeight, items }. For a frame, frames.js adds clip, the part of the
// window it shows in: { left, top, width, height }. The items are the images and canvases in
// document order: { url, box: { left, top, width, height } or null when not shown, ratio: width / height, canvas }.
// An item in a box that cuts off what sticks out, such as a slider, also has clip: where that box is.
//
// A page is one image, two facing images, one screen of a long image, or a screenful of short stacked images.
export const LAYOUTS = ['auto', 'rtl', 'ltr', 'vertical'];
const AHEAD = 3;
const MIN_SIZE = 200;
const LONG = 1.5; // taller than this many screens: read one screen at a time

const overlap = (startA, lengthA, startB, lengthB) => Math.min(startA + lengthA, startB + lengthB) - Math.max(startA, startB);

const clipOf = ({ clip, viewWidth, viewHeight }) => clip ?? { left: 0, top: 0, width: viewWidth, height: viewHeight };

/** The part of a box that is on screen, or null. `cut` is where the box around it is, if one cuts it off. */
function onScreen(box, view, cut) {
  const limits = [clipOf(view), box, ...(cut ? [cut] : [])];
  const x = Math.max(...limits.map(({ left }) => left));
  const y = Math.max(...limits.map(({ top }) => top));
  const width = Math.min(...limits.map((limit) => limit.left + limit.width)) - x;
  const height = Math.min(...limits.map((limit) => limit.top + limit.height)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

const area = (rect) => (rect ? rect.width * rect.height : 0);

function around(boxes) {
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  return {
    left, top,
    width: Math.max(...boxes.map((b) => b.left + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.top + b.height)) - top,
  };
}

/** Where these items can show, or undefined when nothing cuts them off. */
function clipAround(items) {
  const clips = items.map(({ clip }) => clip);
  return clips.every(Boolean) ? around(clips.some(area) ? clips.filter(area) : clips) : undefined;
}

/** Side by side, not one above or behind the other. */
const sameRow = (a, b) => !!a.box && !!b.box
  && overlap(a.box.top, a.box.height, b.box.top, b.box.height) >= 0.8 * Math.min(a.box.height, b.box.height)
  && overlap(a.box.left, a.box.width, b.box.left, b.box.width) <= 0.1 * Math.min(a.box.width, b.box.width);

/** One directly under the other, with the same width: pieces of one strip. */
function stacked(a, b, viewHeight) {
  const gap = b.box.top - (a.box.top + a.box.height);
  const slack = 0.02 * a.box.width;
  return Math.abs(a.box.width - b.box.width) <= slack && Math.abs(a.box.left - b.box.left) <= slack
    && gap >= -2 && gap <= 0.1 * viewHeight;
}

/** Not known to be wide. A wide image is already a whole spread. */
const canBeHalf = ({ ratio, box }) => (ratio || (box ? box.width / box.height : 0)) < 1;

/** Pages in a row go one way. More than two in a row show which way the document lists them. */
function rowDirection(items) {
  let toRight = 0;
  let toLeft = 0;
  let run = 1;
  let longest = 1;
  for (let i = 1; i < items.length; i++) {
    if (!sameRow(items[i - 1], items[i])) { run = 1; continue; }
    longest = Math.max(longest, ++run);
    if (items[i].box.left > items[i - 1].box.left) toRight++; else toLeft++;
  }
  return { direction: toLeft > toRight ? 'rtl' : toRight > toLeft ? 'ltr' : '', longest };
}

/** The two facing pages in view, if the reader shows two at a time. Returns the first one's position. */
function findSpread(items, best, view) {
  const shown = ({ box, clip }) => { // how much of its width
    if (!box) return 0;
    const tall = (rect) => rect && { ...rect, top: clipOf(view).top, height: 1 };
    return clip && !area(clip) ? 0 : area(onScreen(tall(box), view, tall(clip))) / box.width;
  };
  const at = items.indexOf(best);
  const start = [at, at - 1].find((i) => {
    const [a, b] = [items[i], items[i + 1]];
    if (!a || !b || !sameRow(a, b) || !canBeHalf(a) || !canBeHalf(b)) return false;
    const gap = -overlap(a.box.left, a.box.width, b.box.left, b.box.width);
    return shown(a) >= 0.8 && shown(b) >= 0.8 && gap <= 0.1 * a.box.width && best.box.height <= LONG * view.viewHeight;
  });
  if (start === undefined) return -1;
  // A third page in the same row means a row of single pages, scrolled sideways.
  const others = items.filter((item, i) => i !== start && i !== start + 1 && sameRow(item, best) && shown(item) >= 0.2);
  return others.length ? -1 : start;
}

/** Cuts everything from `start` on into pages, in reading order. */
function cutIntoPages(items, start, { view, layout, best, spread }) {
  const { viewHeight } = view;
  const shortLimit = { auto: 0.6, vertical: 1 }[layout] ?? 0; // paged layouts have no strips of short pieces
  const isShort = (item) => !!item?.box && !item.canvas && item.box.height <= shortLimit * viewHeight;
  const firstOnRight = spread && items[start].box.left > items[start + 1].box.left;
  const pages = [];

  const isPair = (a, b) => {
    if (!b || a.canvas !== b.canvas || !canBeHalf(a) || !canBeHalf(b)) return false;
    if (!a.box || !b.box) return !!spread; // not shown yet: expect the same as now
    return sameRow(a, b) && (spread || (a !== best && !sameRow(a, best)));
  };

  for (let i = start; i < items.length; i++) {
    const item = items[i];
    const next = items[i + 1];
    if (isPair(item, next)) {
      const swap = item.box && next.box ? item.box.left > next.box.left : firstOnRight;
      const box = item.box && next.box ? around([item.box, next.box]) : null;
      pages.push({ key: `${item.url} ${next.url}`, urls: swap ? [next.url, item.url] : [item.url, next.url], across: true, box, whole: box, clip: clipAround([item, next]), canvas: item.canvas });
      i++;
    } else if (isShort(item) && isShort(next) && stacked(item, next, viewHeight)) {
      const run = [item];
      while (isShort(items[i + 1]) && stacked(run.at(-1), items[i + 1], viewHeight)) run.push(items[++i]);
      const whole = around(run.map(({ box }) => box));
      const groups = [];
      for (const piece of run) {
        const group = groups.at(-1);
        const height = group ? around([...group, piece].map(({ box }) => box)).height : Infinity;
        if (height > 1.1 * viewHeight) groups.push([piece]); else group.push(piece);
      }
      groups.forEach((group, n) => pages.push({
        key: group.length > 1 ? group.map(({ url }) => url).join(' ') : `${group[0].url}#0`,
        urls: group.map(({ url }) => url), box: around(group.map(({ box }) => box)), whole, clip: clipAround(run), strip: true,
        slice: 0, cssWidth: whole.width, viewHeight,
        open: n === groups.length - 1 && !!items[i + 1] && !items[i + 1].box, // more may be added when the next piece loads
      }));
    } else {
      const { url, box, canvas } = item;
      const slices = box && box.height > LONG * viewHeight ? Math.ceil(box.height / viewHeight) : 1;
      for (let slice = 0; slice < slices; slice++) {
        const cut = slices > 1 ? { ...box, top: box.top + slice * viewHeight, height: Math.min(viewHeight, box.height - slice * viewHeight) } : box;
        pages.push({ key: `${url}#${slice}`, urls: [url], slice, box: cut, whole: box, clip: item.clip, canvas, strip: slices > 1, cssWidth: box?.width ?? best.box.width, viewHeight });
      }
    }
  }
  return pages;
}

/**
 * The page in view and the next ones, or null. `layout` is what the reader chose, one of LAYOUTS.
 * `direction` is 'rtl', 'ltr', 'vertical', or '' when unknown.
 */
export function findPages(view, layout = 'auto') {
  const seen = (item) => area(item?.box && onScreen(item.box, view, item.clip)); // of an item or a page
  let best = null;
  for (const item of view.items) if (seen(item) > seen(best)) best = item;
  if (!best) return null;

  let items = view.items.filter((item) => !item.box || item.box.width >= 0.4 * best.box.width); // no covers, ads, avatars
  const row = rowDirection(items);
  const chosen = ['rtl', 'ltr'].includes(layout) ? layout : '';
  // Some readers list a right-to-left row from left to right. The reader's choice settles it.
  if (chosen && row.longest > 2 && row.direction && row.direction !== chosen) items = items.toReversed();

  const spreadAt = layout === 'vertical' ? -1 : findSpread(items, best, view);
  let start = spreadAt >= 0 ? spreadAt : items.indexOf(best);
  // A strip of short pieces is always cut from its beginning, so that its pages stay the same while scrolling.
  while (spreadAt < 0 && items[start - 1]?.box && !best.canvas && stacked(items[start - 1], items[start], view.viewHeight)) start--;

  const pages = cutIntoPages(items, start, { view, layout, best, spread: spreadAt >= 0 });
  let at = 0;
  pages.forEach((page, i) => { if (seen(page) > seen(pages[at])) at = i; });
  const page = pages[at];
  const rect = onScreen(page.whole, view, page.clip);
  if (!rect || rect.width < MIN_SIZE || rect.height < MIN_SIZE) return null;

  const ahead = [];
  for (const next of pages.slice(at + 1)) {
    if (ahead.length === AHEAD || page.canvas || next.canvas) break; // canvases cannot be read before they are shown
    if (page.urls.length > 1 && page.strip && (!next.box || next.open)) break; // its pieces are not known yet
    ahead.push(next);
  }
  const direction = chosen || (page.strip || layout === 'vertical' ? 'vertical' : row.direction === 'rtl' ? 'rtl' : '');
  return { key: page.key, ...rect, viewWidth: view.viewWidth, ahead, direction };
}
