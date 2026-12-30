<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="OSTSync" height="72">
  </picture>
</h1>

**Manga with a soundtrack.** Paste a YouTube playlist, start reading, and the right part of the right song plays for the page in front of you: quiet when the scene is quiet, drums when the fight starts.

![The side panel with sample songs: the panel's color follows the energy of the part that is playing](docs/preview.png)

*Sample songs shown here. The panel's color follows the energy of the part that is playing, from calm blue to intense red.*

## What makes it different

- **It picks the part, not just the song.** Each song is split into parts (a calm intro, a battle build-up, a sad ending), and the music starts from the part that fits the page.
- **It doesn't jump around.** The music keeps playing through a scene. It only changes when the story really changes: not within 15 seconds of the last change (you can [set your own cooldown](#use)), unless the mood jumps by 4 or more on the 10-point energy scale.
- **It reads ahead.** Gemini looks at the page you're on and the next 3, so the music is ready before you turn the page.
- **Your music, your taste.** Use the anime's OST, a lo-fi mix or any public YouTube playlist. Nothing is downloaded or bundled.
- **See the song at a glance.** Every song is drawn as a row of manga panels, colored by energy, so you can see where it's calm and where it explodes.

## How it works

1. **Add a playlist.** Paste a public YouTube playlist or video link.
2. **Analyze once.** Gemini listens to each song and splits it into parts, with a feeling, an energy from 1 to 10, and whether it can loop. The result is saved, so a song is only analyzed again if you ask for it.
3. **Read.** Open a manga page and press **Start reading**. Gemini looks at the page, picks the best part, and the extension fades to it.

You can play any part by hand. If Gemini got a part wrong, open the song and press **Edit parts**: change its times, feeling, energy or whether it loops, and press **Preview** to hear it. If two moods ended up in one part, **Split** it at the time you choose. You can also **Remove** a part, or **Add** one where the song has none. **Export** and **Import** save your songs and their folders as a JSON file and load them back.

## Folders

Each playlist you add gets its own folder, named after the playlist, so the Hunter x Hunter songs stay apart from the rest.

- With two or more folders, choose one under **Folder** and the music only comes from there. **All folders** uses everything.
- **Rename** a folder as you like. If you add the same playlist again, its new songs go into the same folder.
- **Move to…** under an open song puts it in another folder, or in a new one. The same song can be in more than one playlist's folder, and is analyzed only once.
- **Remove** takes a folder out of the list. The song analyses stay saved.
- Single videos, and songs you added before there were folders, are in **My songs**. Add their playlist again to put them in a folder of their own, without analyzing them again.
- A JSON file from before there were folders becomes a folder with the file's name. Songs you already have stay where they are.

## Install

You need Chrome 116 or newer, and a free [Gemini API key](https://aistudio.google.com/apikey). Another AI can [read the pages](#other-ai-providers) instead, even [one on your own computer](#local-ai).

1. Download this repository (**Code → Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the extension's icon to open the side panel.
5. Get a Gemini key: sign in to [Google AI Studio](https://aistudio.google.com/apikey) with a Google account, create an API key and copy it.
6. In the panel, open **Gemini key**, paste it and press **Save**. Treat the key like a password: don't share it.

### Firefox, Edge and Opera

Run `python3 scripts/package.py --unpacked` first. It makes a folder for each browser in `dist/`.

- **Edge:** open `edge://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `dist/edge`. It works as in Chrome.
- **Firefox 140 or newer:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose `dist/firefox/manifest.json`. Firefox removes it when you close the browser. The panel is a sidebar. When you close it, the small player window needs one click before the music goes on, because Firefox plays sound only after a click.
- **Opera:** open `opera://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `dist/opera`. Opera has no side panel that an extension can open, so the panel opens in a window beside the page. Closing that window stops the music.

## Use

1. Paste a playlist link, press **Add**, then **Analyze songs**.
   If a song fails because Gemini is busy, too slow or gives an error, the others go on and it gets up to two more turns at the end. A song that still fails shows the reason and a **Try again** button. Gemini can't open some videos at all, such as private ones; another upload of the same song may work.
2. Open a manga page, click the extension's icon there, and press **Start reading**. The browser asks for access to that site the first time.
3. Close the panel with its **X** if you want more room. The music goes on, and keeps following the story, in a small player window. Click the manga page and that window goes behind your browser.

To stop, press **Stop the music** in the player window, or close it. Click the extension's icon to get the panel back: the music moves into it and the window closes. If the music is paused when you close the panel, no window opens and the session ends.

Under **Cooldown** you choose how many seconds music plays before it may change, from 0 (no wait) to 3600 (an hour). It starts at 15. A big jump in mood, 4 or more on the energy scale, still changes the music at once.

If your browser is full screen, the player window may open in a space of its own.

## Other AI providers

The extension uses AI for two jobs:

| Job | Who can do it |
|---|---|
| Analyzing songs | Only Gemini, because it can open a YouTube link and listen. Or skip this: **Import** a JSON file of songs that were analyzed before |
| Reading pages | Gemini, a [local AI](#local-ai) on your own computer, or any provider with an OpenAI-compatible API and a model that **sees images** |

With imported songs and another provider, you don't need a Gemini key.

To change who reads the pages, open **Page reading** in the panel, choose a provider, add your key and press **Test and save**. The browser asks for access to the provider's site. The test sends one small made-up picture with a number in it, and refuses a model that can't read it.

- **OpenAI, DeepSeek, OpenRouter and Groq** are in the list, each with a suggested model. Models come and go, so you can type another one. Text-only models, such as `deepseek-v4-pro`, don't work.
- **Other (OpenAI-compatible)** takes any address that starts with `https://`. For a server on your own computer other than Ollama, `http://localhost` is fine too, but it must accept requests from a browser extension. I haven't tested any of those.

**This can cost money.** You use your own key, and the provider may charge you for every page. A ChatGPT subscription doesn't include API use. Some providers have free quotas, often small ones, and they can change at any time. Check your provider's prices and limits first, and set a spending limit if it has one.

If the provider fails or its limit is reached, the music goes on without reading pages. Your pages are never sent to a different provider than the one you chose.

## Local AI

An AI on your own computer can read the pages, through [Ollama](https://ollama.com/download). It's free, has no limits, and no page leaves your computer. Songs are still analyzed by Gemini, or imported. The setup is the same on Windows, Mac and Linux:

1. Install [Ollama](https://ollama.com/download) and open it.
2. Choose a model from the list below and download it: run `ollama pull qwen3.5:4b`, with your model's name, in Terminal (Mac, Linux) or PowerShell (Windows).
3. In the panel, open **Page reading**, choose **Local AI (Ollama)** and your model, and press **Test and save**. The browser asks for access to `localhost`, which is your own computer. Loading the model can take a minute.

| Model | Download | Graphics card | or Apple Silicon Mac | Good for |
|---|---|---|---|---|
| `qwen3.5:2b` | 2.7 GB | 4 GB | 8 GB | Weak computers. Often picks the wrong part |
| `qwen3.5:4b` | 3.3 GB | 6 GB | 8 GB | **Best start for most people** |
| `qwen3.5:9b` | 6.6 GB | 10 GB | 16 GB | Gaming PCs |
| `gemma4:12b` | 8 GB | 12 GB | 16 GB | Larger, so slower |
| `gemma4:26b` | 18 GB | 24 GB | 32 GB | High-end PCs |

The download sizes are from [Ollama's library](https://ollama.com/library) (December 2026). The memory sizes are estimates. Any other Ollama model that sees images works too: type its name under **Model**.

**What was tested:** `qwen3.5:2b` and `qwen3.5:4b`, on four made-up pages and a computer without a graphics card. `qwen3.5:4b` chose a fitting part for all four and took about 20 seconds a page. `qwen3.5:2b` took about 12 seconds and was often wrong. A graphics card or an Apple Silicon Mac should be much faster. The larger models, and real manga, are untested.

- **System:** Ollama needs macOS 14, Windows 10 (22H2) or Linux, and lists the [graphics cards it can use](https://docs.ollama.com/gpu). Without one it still works, but may be too slow to keep up with you.
- **Too slow?** Choose a smaller model. The music goes on while a page is being read, and the next 3 pages are read ahead.
- **"Ollama does not answer":** open Ollama. It must be running while you read.
- **"Your list of songs is too long":** choose one folder under **Folder**.
- **"Ollama refuses this extension":** update Ollama and your browser first. If that doesn't help, set `OLLAMA_ORIGINS` to `chrome-extension://*,moz-extension://*` as [Ollama explains](https://docs.ollama.com/faq), and restart it.
- **Models that end in `cloud`** run on Ollama's servers, so the panel refuses them here.

## Saving requests

While you read, the panel shows how many requests this session has sent, how many pages were already known, and which model answered. Under **Music** you can stop sending pages:

- **Follow the story** reads the pages and picks the music.
- **Keep this music, read nothing** stays with the part that is playing.
- **Always calm**, **Always tense** or **Always intense** plays the closest part you have.

The music doesn't stop when the AI can't help. Without a key, or when the limits are used up, the panel says so and keeps playing parts of the songs you've already analyzed.

The panel also shows what the player is doing: fading, waiting for an ad or loading, cooling down before the next change, or stalled. If it's stalled, press **Try again**.

## Good to know

- **The video stays visible.** YouTube only allows its player to be embedded when it's visible and not covered, so the player sits at the top of the panel. YouTube's rules also forbid playing in a hidden player, so when the panel is closed the player gets its own small window instead of disappearing.
- **Some songs are skipped.** Private, removed or non-embeddable videos can't be played. The parts you saved for them are kept, and **Try again** under the song checks whether it works again.
- **Gemini's free tier has limits.** It allows 8 hours of YouTube video per day, public videos only, and each model has its own request limits. When one is used up, the next model is tried.
- **It adapts to the site's way of turning pages.** Clicking, arrow keys, swiping, scrolling, page menus and jumps all work the same, because the extension looks at what is on screen afterwards instead of at how you got there. If you skip pages, only the page where you stop counts. I haven't tested every site, so please [open an issue](../../issues) if yours doesn't work.
- **Readers inside a frame work too.** Some sites show the reader inside a frame from another site. The panel then names that site and asks you to allow it. If the frame sends you on to yet another site, the panel can't tell which one, so it says it can't read there. Opening the reader in its own tab may help.

## Layouts and languages

| Layout | What is read as one page |
|---|---|
| One page at a time, or pages below each other | Each page |
| Two facing pages | Both pages together |
| Webtoon as one long image | One screen of it at a time |
| Webtoon cut into short pieces | About one screen of pieces |
| Pages that slide, fade or lie on top of each other | The one you can see |

**Automatic** works out the layout by itself. If pages are read in the wrong order, choose **Right to left**, **Left to right** or **Vertical strip** under **Layout** in the panel.

Reading ahead needs pages that are images. Pages drawn by the site itself (on a canvas) are read one at a time.

Pages can be in any language. The mood shown in the panel is always in English.

## Privacy

The full version is in the [privacy policy](PRIVACY.md).

- Your keys and your song parts stay in your browser's extension storage (not encrypted). Each key is sent only to its own provider.
- While you read, pictures of the manga page in view and the next 3 are sent to Gemini, or to the provider you chose under **Page reading**, with your songs' titles and the feelings of their parts. With a [local AI](#local-ai) they stay on your computer. What another provider keeps is up to its own terms. On Gemini's free tier, Google may use them to improve its products.
- To analyze a song, its YouTube link is sent to Gemini. The player is YouTube's own, so YouTube sees what you play.
- The panel shows all this before anything is sent for the first time, and again when you choose a new provider.
- Under **Saved data** you can delete the saved song parts. Page pictures are never saved, and the answers about them are forgotten when you stop reading.
- No analytics, no server of ours: everything runs in your browser.

## Permissions

When you install it, the browser only mentions www.youtube.com, which the player needs. The rest is asked for when it's needed, and you can take it back under **Site access**:

- **The manga site you're on**, when you press **Start reading**, to see which page is in view and follow you across chapters.
- **The site of the frame the reader is in**, if the pages are inside a frame from another site. The panel asks only when a large frame seems to hold the reader.
- **The site its images come from**, if that's a different one. This is only for reading ahead. Without it, pages are read one at a time.
- **Your AI provider's site**, if you choose one other than Gemini. For a local AI this is `localhost`, your own computer. **Forget this provider** takes it back.
- **All sites**, only if you choose **Allow all sites**. It saves you the questions, and the click on the icon.

Clicking the extension's icon gives it access to that one tab, until you go to another site. The browser needs that click before the extension can take a picture of the page.

## FAQ

**Is it free?** The extension is free. Gemini's free tier is enough for casual reading.

**Does it include music or manga?** No. Music plays through YouTube's official player, and manga stays on the site you read it on.

**Can I use my own AI, or Spotify?** For reading pages, yes: see [Local AI](#local-ai) and [Other AI providers](#other-ai-providers). Spotify's developer rules don't allow this kind of use.

## Ideas for later

More manga sites, and sharing song parts with other readers. These are ideas, not promises. Tell us which one matters to you in an [issue](../../issues).

## Contributing

Bug reports, site reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

Not affiliated with YouTube, Google or any manga site. The font is [Onest](https://github.com/simpals/onest) (SIL Open Font License).
