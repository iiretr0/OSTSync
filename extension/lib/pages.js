// What every AI is asked about manga pages, and the checks on its answer. The same for all providers.
export const PAGES_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      description: 'One entry per page image, in the same order',
      items: {
        type: 'object',
        properties: {
          mood: { type: 'string', description: 'Mood of the scene in 2-6 words' },
          energy: { type: 'integer', minimum: 1, maximum: 10 },
          choice: { type: 'integer', description: 'Number of the best music part' },
        },
        required: ['mood', 'energy', 'choice'],
      },
    },
  },
  required: ['pages'],
};

const DIRECTIONS = {
  rtl: 'Panels and facing pages are read from right to left.',
  ltr: 'Panels and facing pages are read from left to right.',
  vertical: 'The images are cut from a vertical strip, read from top to bottom. A scene may start in one image and end in the next.',
};

/** The question sent after `count` page images. `options` come from listOptions(), `direction` from findPages(). */
export function pagesPrompt({ count, options, currentIndex = -1, previousMood = '', direction = '' }) {
  // Each title is written once, above its parts: with a long playlist this list is most of the request.
  const list = options.map((o, i) => {
    const heading = o.videoId === options[i - 1]?.videoId ? '' : `"${o.title}"\n`;
    return `${heading}${i}. ${o.part.feeling}, energy ${o.part.energy}`;
  }).join('\n');
  return `You choose background music for someone reading a comic (manga, manhwa, manhua, webtoon or other).
Above are ${count} page image(s) in reading order. One image may show two facing pages.
${DIRECTIONS[direction] ?? ''}
For each image, judge the mood of the scene from the drawing and any dialogue, then choose the best music part by number.
The text may be in any language and script. If you cannot read it, judge from the drawing alone. Describe the mood in English.
Keep the same part from page to page unless the mood clearly changes.
${previousMood ? `The page before these felt: ${previousMood}.` : ''}
${currentIndex >= 0 ? `Part ${currentIndex} is playing now.` : ''}
Music parts, listed under their song's title, with energy from 1 to 10:
${list}`;
}

/** The answers, one per page. Throws when they cannot be used, naming who answered. */
export function checkPages(data, count, options, who) {
  const pages = data?.pages ?? [];
  if (pages.length !== count) throw new Error(`${who} did not answer for every page.`);
  if (pages.some((page) => !options[page?.choice] || !(page.energy >= 1 && page.energy <= 10))) throw new Error(`${who} chose a part that does not exist.`);
  return pages.map(({ mood, energy, choice }) => ({ mood: String(mood), energy, choice }));
}
