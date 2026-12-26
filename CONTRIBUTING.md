# Contributing

Thanks for helping! The easiest ways to help:

- **Report a site.** Tell us whether the extension works on the manga site you use, and what went wrong if it doesn't.
- **Report a bad choice.** If the music clearly didn't fit a page, say which song part and what you expected.
- **Send a pull request.** Small, focused changes are easiest to review.

## Run it

You need Node.js 22.9 or newer.

```
npm test        # runs the tests; needs no key and no internet
npm run fake    # opens a one-video test page with made-up song data
```

To try the extension, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. After a change, click the reload icon on the extension and reopen the side panel.

## Where things are

| File | What it does |
|---|---|
| `extension/panel.html`, `panel.css`, `panel.js` | The side panel: look and behavior |
| `extension/background.js` | Opens the panel, and the small player window when the panel closes |
| `extension/player.js` | The YouTube player: fading, seeking, ads |
| `extension/watcher.js` | Runs in the manga tab and reports which images are where |
| `extension/lib/layout.js` | Works out which page is in view and which come next |
| `extension/lib/director.js` | The rules for when the music changes (plain code, easy to test) |
| `extension/lib/gemini.js` | Calls to Gemini: analyzing songs and reading pages |
| `extension/lib/handover.js` | What moves between the panel and the player window |
| `extension/lib/access.js` | Works out which sites to ask access for |
| `extension/lib/parts.js` | Checks song parts, and handles import and export |
| `src/`, `public/` | The one-video test page |

The panel's colors are the variables at the top of `extension/panel.css`.

## Ground rules

- Keep the tests passing, and add one for new rules in `director.js`.
- Never commit API keys or the `.env` file.
- Never add manga pages, songs or OSTs to the repository. Use made-up data and generated placeholders.
- Keep the video player visible and uncovered, and keep browser permissions to a minimum.
- Be kind. We're all here for the manga.
