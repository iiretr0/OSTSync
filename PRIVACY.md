# OSTSync privacy policy

Last updated: 28 December 2026

OSTSync is a free browser extension that plays the part of your own YouTube playlist that fits the manga page you are reading. **Its developer receives nothing about you.** There is no OSTSync server, no account, no analytics and no ads. Some features need other services, and this page says what each of them gets.

## What is sent, to whom, and when

| What | To | When |
|---|---|---|
| Small pictures of the manga page in view and up to 3 upcoming pages, the titles of your songs, the feelings of their parts, and the mood of the page before | The AI provider you use for page reading: Google Gemini, or another one that you set up yourself. With **Local AI (Ollama)**, they go only to Ollama on your own computer | While you read with **Follow the story**, after you pressed **Start reading** |
| The YouTube link and length of a song | Google Gemini | When you press **Analyze songs** or **Analyze again** |
| Your API key | Only the provider it belongs to | With each request to that provider |
| What you play, and what YouTube's player collects itself | YouTube | When the panel is open, because it holds YouTube's own player |
| The link of a playlist | YouTube, to look up its title | When you add a playlist |
| Ordinary requests for page images, with the manga site's address as in normal browsing | The site that hosts the images | While you read, to prepare upcoming pages |

The pictures contain what is on the manga page. OSTSync does not send the page's address to the AI provider. It reads pages only in the tab where you pressed **Start reading**, and stops when you press **Stop reading**.

Before anything is sent to an AI provider for the first time, the panel shows what will be sent and waits for you to press **OK, continue**.

## What stays in your browser

Your songs and their parts, folders, settings and API keys are saved in the extension's storage in your browser. They are not encrypted. Page pictures are never saved. The answers about pages are forgotten when you stop reading.

## The other services

- OSTSync uses YouTube's embedded player and YouTube API Services. By playing music you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms). [Google's Privacy Policy](https://policies.google.com/privacy) covers what Google does with the data. YouTube's player may use cookies and similar technology, and may show ads.
- For Gemini, the [Gemini API terms](https://ai.google.dev/gemini-api/terms) apply. On the free tier, Google may use what is sent to improve its products.
- If you choose another provider for page reading, its own terms and privacy policy apply.
- **Local AI (Ollama)** is a program that you install on your own computer. OSTSync sends it pages at `localhost` and refuses the models that Ollama runs on its own servers.

OSTSync does not sell data, and does not use it for ads or for anything other than choosing and playing music.

## Your choices

- **Send no pages:** choose another option than **Follow the story** under **Music**, or press **Stop reading**.
- **Take back access to sites:** press **Remove access** under **Site access**.
- **Delete keys:** save an empty **Gemini key**, and press **Forget this provider** for others.
- **Delete songs:** press **Delete saved analyses** under **Saved data**, and **Clear** the list.
- **Delete everything:** remove the extension from your browser.

The developer has no data of yours to look up or delete. For data that Google or another provider holds, use that provider's own tools.

## Changes and questions

Changes to this policy are published on this page with a new date. Questions are welcome as an [issue on GitHub](https://github.com/iiretr0/OSTSync/issues). Issues are public, so don't put private information or keys in them.
