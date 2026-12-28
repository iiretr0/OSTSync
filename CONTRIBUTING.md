# Contributing

Thanks for helping! The easiest ways to help:

- **Report a site.** Tell us whether the extension works on the manga site you use, and what went wrong if it doesn't.
- **Report a bad choice.** If the music clearly didn't fit a page, say which song part and what you expected.
- **Send a pull request.** Small, focused changes are easiest to review.

## Run it

You need Node.js 22.9 or newer, and 22.13 or newer and Python 3 for the tests.

```
npm install     # once, for the tests; the extension itself has no dependencies
npm test        # runs the tests; needs no key and no internet
npm run fake    # opens a one-video test page with made-up song data
```

To try the extension, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. After a change, click the reload icon on the extension and reopen the side panel.

`extension/` is the Chrome version. For the other browsers, `python3 scripts/package.py` makes a zip for each store in `dist/`, and `--unpacked` also makes folders to load. The code is the same everywhere, so check whether an API exists before you call it, and write browser differences in the manifest into `scripts/package.py`. In Firefox, ask for access directly in the click handler: after an `await` it is refused.

## Where things are

| File | What it does |
|---|---|
| `extension/panel.html`, `panel.css`, `panel.js` | The side panel: look and behavior |
| `extension/background.js` | Opens the panel, and the small player window when the panel closes |
| `extension/player.js` | The YouTube player: fading, seeking, ads |
| `extension/watcher.js` | Runs in the manga tab and its larger frames, and reports which images are where |
| `extension/lib/frames.js` | Puts together the reports from a page and its frames, and picks the one with the manga |
| `extension/lib/layout.js` | Works out which page is in view and which come next |
| `extension/lib/director.js` | The rules for when the music changes (plain code, easy to test) |
| `extension/lib/gemini.js` | Calls to Gemini: analyzing songs and reading pages |
| `extension/lib/pages.js` | The question about manga pages and the checks on the answer, for every AI |
| `extension/lib/providers/` | The AI providers that can read pages, and the calls to those that copy OpenAI's API, and to Ollama on the reader's computer |
| `extension/lib/handover.js` | What moves between the panel and the player window |
| `extension/lib/access.js` | Works out which sites to ask access for |
| `extension/lib/folders.js` | The folders: one for each playlist, and where imported songs go |
| `extension/lib/parts.js` | Checks song parts, and handles import and export |
| `scripts/package.py` | Makes the packages for the Firefox, Opera and Edge stores |
| `docs/store-listing.md` | What to paste and upload in each store |
| `src/`, `public/` | The one-video test page |
| `test/` | The tests. GitHub runs them on every pull request |
| `testing/` | Stand-ins for Chrome, YouTube, the AI providers and a manga page, used by the tests |

Tests for the panel, the player and the watcher look at what the reader hears and sees, not at how the code does it. A test marked `todo` describes a known bug: it may fail until the bug is fixed. Remove the mark when you fix it.

The panel's colors are the variables at the top of `extension/panel.css`.

## Ground rules

- Keep the tests passing, and add one for new rules in `director.js`.
- Never commit API keys or the `.env` file.
- Never add manga pages, songs or OSTs to the repository. Use made-up data and generated placeholders.
- Keep the video player visible and uncovered, and keep browser permissions to a minimum.
- Be kind. We're all here for the manga.
