# Publishing OSTSync

What to upload and paste for Firefox Add-ons, Opera add-ons and Microsoft Edge Add-ons. Store rules were checked on 28 December 2026.

## 1. Make the packages

```
python3 scripts/package.py
```

| Store | Upload |
|---|---|
| [Firefox](https://addons.mozilla.org/developers/) | `dist/ostsync-firefox-<version>.zip` |
| [Opera](https://addons.opera.com/developer/) | `dist/ostsync-opera-<version>.zip` |
| [Edge](https://partner.microsoft.com/dashboard/microsoftedge/) | `dist/ostsync-edge-<version>.zip` |

For an update, raise `version` in `extension/manifest.json` first. Stores refuse a version they already have.

**Source code:** nothing is minified, bundled or generated, so there is no separate source package. When Firefox asks whether you use a minifier, bundler or similar, answer **No**.

**Never change the Firefox ID** (`ostsync@iiretr0.github.io`) after the first upload. Firefox would treat it as another extension.

## 2. Text for every store

**Name**

```
OSTSync
```

**Summary** (81 characters; Opera and Edge take it from the manifest)

```
Plays the right part of your YouTube playlist for the manga page you are reading.
```

**Detailed description**

```
Manga with a soundtrack. OSTSync plays the part of your own YouTube playlist that fits the page in front of you: quiet when the scene is quiet, drums when the fight starts.

HOW TO USE IT
1. Click the OSTSync icon to open its panel, with the YouTube player at the top and your songs below it.
2. Add your own free Gemini API key from Google AI Studio.
3. Paste a public YouTube playlist or video link and press "Analyze songs". Each song is split into parts, with a feeling and an energy from 1 to 10.
4. Open a manga page, click the OSTSync icon there and press "Start reading". The music now follows the story, page by page and chapter by chapter.

WHAT YOU GET
• The right part, not just the right song: a calm intro, a battle build-up, a sad ending.
• Music that stays through a scene and fades when the story really changes. You set how long it must play first.
• Upcoming pages are read ahead where the site allows it, so the music is ready when you turn the page.
• Works with single pages, double pages, webtoons, and right-to-left or left-to-right reading.
• A folder for each playlist, and parts that you can edit, split, add or remove.
• If the AI is not available, the music simply goes on.

WHAT YOU NEED
• A Google Gemini API key of your own. There is a free tier with limits. For reading pages you can use another AI provider with your own key instead, and that provider may charge you. Or use a free local AI on your own computer, through Ollama.
• Your own choice of music. OSTSync contains no music and no manga, and downloads neither. Songs play in YouTube's official player, which stays visible and may show ads.

PRIVACY
While you read, small pictures of the manga pages are sent to the AI provider you use, together with your songs' titles. With a local AI they stay on your computer. The panel tells you this before anything is sent. The extension has no server, no account and no analytics. Your songs, settings and keys are saved only in your browser.

OSTSync is free and its code is public: https://github.com/iiretr0/OSTSync
It is not affiliated with YouTube, Google or any manga site.
```

**Other fields**

| Field | Value |
|---|---|
| Privacy policy | `https://github.com/iiretr0/OSTSync/blob/main/PRIVACY.md` |
| Website | `https://github.com/iiretr0/OSTSync` |
| Support | `https://github.com/iiretr0/OSTSync/issues` |
| Price | Free |
| Category | Entertainment, or the closest one that the store offers |
| Search terms (Edge, at most 7) | `manga`, `manga music`, `webtoon`, `soundtrack`, `reading music`, `ost`, `youtube playlist` |

## 3. Why each permission is needed

| Permission | Browsers | Reason to paste |
|---|---|---|
| `activeTab` | All | When the user clicks the extension's icon on a manga page, this gives temporary access to that tab. It is used to find the manga page and take a picture of it, to work out its mood. |
| `sidePanel` | Edge | The extension's whole interface is in the side panel: the YouTube player, the songs and the reading controls. |
| `storage` | All | Saves the user's songs, song parts, folders, settings and own API keys in the browser. |
| `scripting` | All | Adds the extension's own script (`watcher.js`, included in the package) to the tab where the user pressed "Start reading". It reports which page images are in view, so that the music follows page turns. No remote code is used. |
| `declarativeNetRequestWithHostAccess` | All | Changes one header on three kinds of the extension's own requests. It sets the Referer for YouTube's embedded player, which refuses to play without one (error 153), and for manga images that are loaded ahead, because image servers often expect the manga site's address. It removes the Origin from requests to Ollama, an AI program on the user's own computer (http://localhost:11434), because Ollama refuses extensions by default. This is used only if the user chooses it. It blocks nothing and does not change the requests of other pages. |
| `https://www.youtube.com/*` | All | Needed for YouTube's embedded player in the panel (its Referer header), and to look up the title of a playlist the user adds. |
| `<all_urls>` (optional) | All | Not granted at installation. Manga is on many different sites, so the extension asks for the one site the user is on when they press "Start reading", and if needed for the site its reader frame or images come from, or the AI provider the user set up. The user can allow all sites with a separate button, and can take back access in the panel. |

**Single purpose (Edge)**

```
OSTSync plays background music that matches the manga page the user is reading, chosen from the user's own YouTube playlist.
```

**Remote code (Edge):** No, I am not using remote code. YouTube's player runs in its own frame, and the answers from AI providers are data.

**Data usage (Edge):** tick **Website content** (pictures of manga pages) and **Authentication information** (the user's own API key, sent only to its own provider). The other kinds of data are not collected.

**Data collection (Firefox):** already in the manifest as `websiteContent` and `authenticationInfo`. Firefox shows both when someone installs the extension.

## 4. Short privacy statement

For a dashboard that wants text instead of a link. The full version is [PRIVACY.md](../PRIVACY.md).

```
OSTSync has no server, no accounts, no analytics and no ads, and its developer receives no user data. While the user reads, small pictures of the manga page in view and up to 3 upcoming pages are sent to the AI provider the user chose (Google Gemini by default, or a program on the user's own computer), with the user's song titles, the feelings of their parts and the mood of the previous page, only to choose fitting music. To analyze a song, its YouTube link and length are sent to Google Gemini. The user's own API key is sent only to the provider it belongs to. Music plays in YouTube's embedded player, so YouTube receives what is played, under YouTube's Terms of Service and Google's Privacy Policy. The panel explains this and asks for agreement before anything is sent to an AI provider. Songs, settings and keys are saved only in the user's browser, unencrypted. Page pictures are never saved. Removing the extension deletes all of it. Data is never sold or used for ads.
```

## 5. Notes for the reviewer

Reviewers can't try the extension without a key and songs. Paste this, and add a **separate, temporary** Gemini key in the private reviewer field. Delete that key after the review.

```
To test: 1) Click the toolbar icon to open the panel. 2) Paste the Gemini API key below under "Gemini key" and save. 3) Paste any public YouTube music video link, press Add, then "Analyze songs" (about a minute per song). 4) Open any page with manga or comic page images, click the toolbar icon again and press "Start reading". 5) Turn pages: the panel shows the mood of each page and the part that plays.
The code is not minified or bundled. Source: https://github.com/iiretr0/OSTSync
```

Add for Firefox:

```
After closing the sidebar, the music moves to a small window. Firefox needs one click there before it plays sound.
```

Add for Opera:

```
Opera has no side panel API, so the panel opens in a small window beside the page.
```

## 6. Pictures to export

| Store | Picture | Size (pixels) | How many |
|---|---|---|---|
| Firefox | Icon | 64 × 64 and 32 × 32 (PNG or JPEG). 128 × 128 is in the package | 1 |
| Firefox | Screenshots | 1280 × 800, or another size with the ratio 1.6 : 1 | No fixed number. 3 to 5 is plenty |
| Opera | Icon | 64 × 64 (PNG) ¹. 128 × 128 is in the package | 1 |
| Opera | Screenshots | 612 × 408, and never larger than 800 × 600 | At least 2 ² |
| Opera | Promotional picture | 300 × 188 ¹ | Optional |
| Edge | Logo | 300 × 300, at least 128 × 128, ratio 1 : 1 | 1, required |
| Edge | Screenshots | 1280 × 800 or 640 × 480 | Up to 6, optional |
| Edge | Small promotional tile | 440 × 280 | Optional |
| Edge | Large promotional tile | 1400 × 560 | Optional |

¹ Reported by other developers. Opera's public guide does not give these sizes, so check the upload form.
² Opera's public guide gives the size but no minimum number. Two is a safe choice.

Five screenshots at 1280 × 800 serve Firefox and Edge. Opera's ratio is 3 : 2, so take those separately instead of stretching them. Make icons from `docs/icon.svg`.

Use made-up manga pages in the screenshots, or pages you have the rights to. Don't show another browser: Edge refuses listings that mention one.

Sources: [Firefox listing](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/), [Firefox data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), [Opera publishing guidelines](https://help.opera.com/en/extensions/publishing-guidelines/), [Opera acceptance criteria](https://help.opera.com/en/extensions/acceptance-criteria/), [Edge publishing](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension), [Edge policies](https://learn.microsoft.com/legal/microsoft-edge/extensions/developer-policies).
