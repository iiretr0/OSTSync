# Manga Music Director

**Manga with a soundtrack.** Paste a YouTube playlist, start reading, and the right part of the right song plays for the page in front of you: quiet when the scene is quiet, drums when the fight starts.

![The side panel with sample songs: the panel's color follows the energy of the part that is playing](docs/preview.png)

*Sample songs shown here. The panel's color follows the energy of the part that is playing, from calm blue to intense red.*

## What makes it different

- **It picks the part, not just the song.** Each song is split into parts (a calm intro, a battle build-up, a sad ending), and the music starts from the part that fits the page.
- **It doesn't jump around.** The music keeps playing through a scene. It only changes when the story really changes: not within 15 seconds of the last change, unless the mood jumps by 4 or more on the 10-point energy scale.
- **It reads ahead.** Gemini looks at the page you're on and the next 3, so the music is ready before you turn the page.
- **Your music, your taste.** Use the anime's OST, a lo-fi mix or any public YouTube playlist. Nothing is downloaded or bundled.
- **See the song at a glance.** Every song is drawn as a row of manga panels, colored by energy, so you can see where it's calm and where it explodes.

## How it works

1. **Add a playlist.** Paste a public YouTube playlist or video link.
2. **Analyze once.** Gemini listens to each song and splits it into parts, with a feeling, an energy from 1 to 10, and whether it can loop. The result is saved, so each song is analyzed only once.
3. **Read.** Open a manga page and press **Start reading**. Gemini looks at the page, picks the best part, and the extension fades to it.

You can play any part by hand, and fix mistakes by exporting, editing and importing the song parts as JSON.

## Install

You need Chrome 116 or newer, and a free [Gemini API key](https://aistudio.google.com/apikey).

1. Download this repository (**Code → Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the extension's icon to open the side panel, then save your Gemini key under **Gemini key**.

## Use

1. Paste a playlist link, press **Add**, then **Analyze songs**.
2. Open a manga page and press **Start reading**. Chrome asks for access to websites the first time.
3. Keep the side panel open: closing it stops the music.

## Good to know

- **The video stays visible.** YouTube only allows its player to be embedded when it's visible and not covered, so the player sits at the top of the panel.
- **Some songs are skipped.** Private, removed or non-embeddable videos can't be played.
- **Gemini's free tier has limits.** It allows 8 hours of YouTube video per day, public videos only, and each model has its own request limits. When one is used up, the next model is tried.
- **Works on reader sites that show pages as images.** Reading ahead works best on scrolling readers. Elsewhere, pages are read one at a time. Readers that show pages inside a frame from another site aren't supported yet. I haven't tested every site, so please [open an issue](../../issues) if yours doesn't work.

## Privacy

- Your Gemini key and your song parts stay in your browser's extension storage (not encrypted), and the key is sent only to Google.
- While you read, pictures of the manga page in view and the next 3 are sent to Gemini. On the free tier, Google may use them to improve its products.
- The extension asks for access to all websites only when you press **Start reading**, so it can see the manga page and follow you across chapters.
- No analytics, no server of ours: everything runs in your browser.

## FAQ

**Is it free?** The extension is free. Gemini's free tier is enough for casual reading.

**Does it include music or manga?** No. Music plays through YouTube's official player, and manga stays on the site you read it on.

**Can I use my own AI, or Spotify?** Not yet. Spotify's developer rules don't allow this kind of use. Local AI is an idea for later.

## Ideas for later

Firefox support, more manga sites, sharing song parts with other readers, and running page reading on a local AI. These are ideas, not promises. Tell us which one matters to you in an [issue](../../issues).

## Contributing

Bug reports, site reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

Not affiliated with YouTube, Google or any manga site. The font is [Onest](https://github.com/simpals/onest) (SIL Open Font License).
