// Which sites the extension needs access to. No browser code here, so it is easy to test.
export const ALL_SITES = '<all_urls>';

/** "https://manga.example/chapter/1" -> "https://manga.example/*". Null for anything that is not a website. */
export function sitePattern(address) {
  try {
    const { protocol, hostname } = new URL(address);
    return /^https?:$/.test(protocol) && hostname ? `${protocol}//${hostname}/*` : null;
  } catch { return null; }
}

/** The sites these pages' images come from. Images made inside the page have none. */
export const imageSites = (pages) => [...new Set(pages.flatMap(({ urls }) => urls).map(sitePattern).filter(Boolean))];

/** "https://manga.example/*" -> "manga.example" */
export const siteName = (pattern) => pattern.replace(/^\w+:\/\//, '').replace(/\/\*$/, '');
