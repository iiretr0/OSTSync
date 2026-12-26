// Puts together what the watchers in the page and in its frames report. No browser code here, so it is easy to test.
//
// Each watcher reports a view (see layout.js) of its own document, plus: id, a name it made up for itself, and
// frames: the frames it shows, as { id, box, host, site, turns }. A frame's id is the name of the watcher inside
// it, '' when there is none, or null when that is not known yet.
const READABLE = 0.25; // a frame that covers less of the window is an ad or a widget
const READER = 0.4;    // one that covers this much may well be the reader

const size = ({ width, height }) => width * height;

function overlap(a, b) {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return { left, top, width: Math.max(0, width), height: Math.max(0, height) };
}

/**
 * `reports` maps Chrome's frame IDs to { view, origin }. 0 is the page itself. `source` is the frame ID where
 * pages were found before, or null: that frame counts even when it is scrolled out of view. Returns:
 * - views: [{ frameId, origin, view }], the page first. All boxes are measured in the window, so that a page in
 *   a frame is found, and cut from the picture of the tab, like any other. view.clip is where the frame shows.
 * - closed: the largest frame that cannot be read, as { area, host, site }, or null.
 * - waiting: the area of the largest frame that is not known yet, or 0.
 */
export function joinFrames(reports, source = null) {
  const found = { views: [], closed: null, waiting: 0 };
  const page = reports.get(0);
  if (!page) return found;
  const inside = new Map([...reports].filter(([frameId]) => frameId).map(([frameId, report]) => [report.view.id, { frameId, ...report }]));
  const { viewWidth, viewHeight } = page.view;
  const windowSize = viewWidth * viewHeight;

  function visit({ frameId, origin, view }, { box, clip, height, turns, from }) {
    const scale = box.width / view.viewWidth; // some pages shrink their frames
    const place = (inner) => inner && {
      left: box.left + inner.left * scale, top: box.top + inner.top * scale, width: inner.width * scale, height: inner.height * scale,
    };
    const site = /^https?:/.test(origin) ? origin : from; // a frame written by its page has no address of its own
    // A click outside the frame can turn a drawn page too. `known` says that its address tells what is drawn.
    const items = view.items.map((item) => ({
      ...item, box: place(item.box), url: item.canvas && !item.known ? item.url + turns : item.url, ...(item.clip && { clip: place(item.clip) }),
    }));
    found.views.push({ frameId, origin: site, view: { viewWidth, viewHeight: height, clip, items } });

    for (const frame of view.frames ?? []) {
      const frameBox = place(frame.box);
      const shown = overlap(clip, frameBox);
      const area = size(shown);
      const report = inside.get(frame.id);
      if (area < READABLE * windowSize && !(report && report.frameId === source)) continue;
      if (report) {
        inside.delete(frame.id); // each one once, whatever a page claims
        visit(report, { box: frameBox, clip: shown, height: Math.min(height, frameBox.height), turns: `${turns} ${frame.turns}`, from: site });
      } else if (frame.id !== '') found.waiting = Math.max(found.waiting, area);
      else if (area >= READER * windowSize && area > (found.closed?.area ?? 0)) found.closed = { area, host: frame.host, site: frame.site };
    }
  }

  const whole = { left: 0, top: 0, width: viewWidth, height: viewHeight };
  visit({ frameId: 0, ...page }, { box: whole, clip: whole, height: viewHeight, turns: '', from: page.origin });
  return found;
}

/**
 * Which document holds the manga. `pages` are [{ frameId, page, area }], where page is null when none is in view.
 * `source` is the frame ID where pages were found before, or null. It is kept while it exists, so that an ad
 * further down is not taken for a page, unless another one shows a page as large as a reader's.
 */
export function chooseSource(pages, source, windowSize) {
  const largest = pages.reduce((best, next) => (next.area > best.area ? next : best));
  const before = pages.find(({ frameId }) => frameId === source);
  return before && !(largest.area > before.area && largest.area >= READER * windowSize) ? before : largest;
}
