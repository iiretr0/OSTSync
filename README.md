# Manga Music Director

A Chrome extension that plays the right part of your YouTube playlist for the manga page you are reading.

1. It lists the songs in a public YouTube playlist.
2. Gemini splits each song into parts (time, feeling, energy, can it loop). Each song is analyzed once.
3. While you read, Gemini looks at the page in view and the next 3, and picks the best part for each. Music fades between parts.

## Install

1. Download this repository (Code → Download ZIP) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the extension's icon to open the side panel, then add a [Gemini API key](https://aistudio.google.com/apikey).

## Use

1. Paste a public YouTube playlist link, press **Add**, then **Analyze songs**.
2. Open a manga page and press **Start reading**. Chrome asks for access to websites the first time.
3. Keep the side panel open: closing it stops the music.

**Export** and **Import** save and load song parts as JSON, so you can correct them by hand.

## Privacy

- Your key and song parts stay in your browser. The key is sent only to Google.
- While reading, pictures of the manga page in view and the next 3 are sent to Gemini. On Gemini's free tier, Google may use it to improve its products.

## Limits

- Each Gemini model has its own free request limits. When one is used up, the next model is tried.
- Gemini's free tier allows 8 hours of YouTube video per day, and public videos only.
- Private, removed or non-embeddable videos are skipped.
- Reading ahead needs a site that already lists its next pages, such as a scrolling reader. Elsewhere, pages are read one at a time.
- Readers that show pages inside a frame from another site are not supported yet.

## Development

`npm test` needs no key or internet. `npm run fake` opens a one-video test page with made-up song data.
