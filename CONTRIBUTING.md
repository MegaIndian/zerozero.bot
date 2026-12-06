# Contributing to zerozero.bot

Thanks for helping. Bug reports, ideas, docs fixes and code are all useful, and you don't need to be a streamer or an expert to help.

## Ways to help

- **Try it on a real stream** and [report what breaks](https://github.com/MegaIndian/zerozero.bot/issues/new/choose). Reports from Linux, Intel Macs and YouTube-only streamers are especially welcome.
- **Ask or suggest** in [Discussions](https://github.com/MegaIndian/zerozero.bot/discussions) before starting anything big, so nobody builds the same thing twice.
- **Fix something.** Issues labelled [good first issue](https://github.com/MegaIndian/zerozero.bot/labels/good%20first%20issue) are small and say which files to look at. Comment on one to claim it.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer. There is no build step: Node runs the TypeScript in `src/` directly.

```sh
git clone https://github.com/MegaIndian/zerozero.bot.git
cd zerozero.bot
npm run setup      # once: turns on the privacy guard (below)
npm start          # http://127.0.0.1:4777 opens in your browser
```

- Port busy? `PORT=4778 npm start` (on Windows PowerShell: `$env:PORT=4778; npm start`).
- `npm install` is only needed for Ask AI with Claude.
- To try your change without touching your real setup, use the **Test** profile: pick it in the Profile menu at the top of the sidebar, or start in it with `npm start -- --profile Test`.
- Twitch chat works with any channel name and no sign-in, so pick any live channel to see messages flow.

The desktop app (Electron) is in `desktop/`: `cd desktop && npm install && npm start`.

## How the code is laid out

| Where | What |
|---|---|
| `src/server.ts` | The local web server: every `/api/...` route, and the live-update stream the pages listen to |
| `src/twitch.ts`, `src/youtube.ts` | Reading chat from each platform |
| `src/commands.ts`, `src/timers.ts` | Chat commands, fill-ins like `{user}`, timed messages |
| `src/onstream.ts`, `src/obs*.ts` | Alerts and on-stream text, and OBS control |
| `src/tts.ts` | Text to speech |
| `src/ai-*.ts`, `src/mcp*.ts`, `src/local-llm.ts` | Ask AI, its tools, and the MCP server |
| `src/profiles.ts` | Profiles, and the `FEATURES` list |
| `src/secrets.ts`, `src/keys.ts` | Sign-ins, kept in the computer's password store |
| `public/` | The pages: plain HTML, CSS and JavaScript, no framework |
| `desktop/` | The Electron app and installer build |

Settings and history are saved in the computer's app-data folder, never in the project folder.

## Making a change

1. Fork the repo and make a branch from `main`.
2. Keep each pull request to one change. Small ones get merged fastest.
3. **New feature?** Add it to `FEATURES` in `src/profiles.ts` with `stage: 'new'`, so it's switched on in the Test profile only until it has been tried on a real stream.
4. Write for streamers, not programmers: buttons and messages in plain words, and a short section in `README.md` for anything they'll use.
5. Try it by hand: start the app, use what you changed, and check the browser console and terminal for errors. If it touches the overlay, check `/?overlay=1` and `/stage.html` too.
6. Open the pull request and fill in the short template.

## The privacy guard

`npm run setup` adds a pre-commit hook that stops a commit containing tokens, keys, personal email addresses, home-folder paths, or any word from your own private list (kept outside the repo, at `~/.config/zerozero-bot/private-strings.txt`). It also asks you to commit with your GitHub **noreply** email, so your real address isn't published:

```sh
git config user.email "<id>+<username>@users.noreply.github.com"   # from github.com/settings/emails
```

Run `npm run check-privacy` to check every file at any time.

## Things the app never does

Please keep these true in any change:

- Listens only on `127.0.0.1`, never on the network.
- No tracking, analytics or calls home (the update check asks GitHub for the latest release, nothing else).
- Sign-ins and keys go in the password store, never in a file.
- Viewers using `!ask` or chat commands can never change settings or control OBS.

## License

zerozero.bot is GPL-3.0-or-later. By sending a pull request you agree your change is released under the same license.
