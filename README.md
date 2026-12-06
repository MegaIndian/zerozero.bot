# Open Stream Bot

An open-source streamer bot for Windows, macOS and Linux. Working name.

**Right now it does one thing well:** shows your Twitch chat and YouTube live chat together in one window. No logins, no API keys.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer. Nothing else to install.

```sh
npm start
```

Your browser opens the chat screen. Click **Channels**, type your Twitch channel name and your YouTube `@handle`, and press **Save and connect**.

- **Twitch** connects straight away (read-only, anonymous).
- **YouTube** finds your stream on its own whenever you go live, and checks again every minute when you're offline.
- Purple bar = Twitch, red bar = YouTube. Super Chats, memberships, subs and bits are highlighted.
- **Live viewer counts** for each platform (and a total when both are live) sit in the top bar, refreshed every 30 seconds.
- **Viewer graph:** click **Viewer graph** to see your viewers over the last N minutes, hours, days, weeks or months (presets 1h, 24h, 7d, 30d, 90d, 1y), with a **rolling average** over any window you pick (say, the last 7 days). Tiles show the rolling average right now, the average while live, the peak and total time live; filter by Twitch, YouTube or both; hover for exact values, or open the table. Counts are saved every 30 seconds while you're live and the app is open, in the app-data folder (`viewer-history/`, one small file per month). Offline time is left out of every average.
- Scroll up to read back; a **New messages** button takes you back down.

### Twitch Predictions

Click **Predictions**, then **Connect Twitch** once: the app shows a code, you approve it on twitch.tv/activate, and it stays signed in. Your channel must be Affiliate or Partner.

- Write the question (45 characters max) and 2 to 10 answers, pick the voting time, and press **Start prediction**.
- Watch the points come in live, then **Lock voting**, click the answer that won to pay out, or **Cancel & refund**. Payouts and refunds need a second click to confirm.
- **Run it again** reuses the last question and answers.

The sign-in is stored in your computer's password store (Keychain on Mac, Windows' own encryption on Windows), never in a file in this project, and the chat screen never sees it. The app is registered on Twitch as a public client, so there is no client secret anywhere.

### In OBS

- **As a dock:** Docks → Custom Browser Docks → URL `http://127.0.0.1:4777`
- **On stream:** add a Browser Source with URL `http://127.0.0.1:4777/?overlay=1` (transparent background, no buttons)
- **Viewer graph as a dock:** `http://127.0.0.1:4777/?graph=7d` (any span: `90min`, `6h`, `2w`, `3mo`)
- **On stream with viewer counts:** `http://127.0.0.1:4777/?overlay=1&viewers=1`

## Privacy

- Your channel names and viewer history are saved in your computer's app-data folder, never in this project folder.
- The app only listens on `127.0.0.1`, so nothing outside your computer can reach it.
- No tracking or analytics of any kind.

## Contributing

After cloning, run `npm run setup` once. It turns on a privacy guard that checks every commit for tokens, keys, personal email addresses, home-folder paths and any word on your own private list (kept outside the repo). Use a GitHub noreply email for commits.

## How YouTube chat is read

Through the same public chat feed the YouTube website's chat box uses, so no Google project or quota is needed. If YouTube changes its site, the fix goes in `src/youtube.ts`.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
