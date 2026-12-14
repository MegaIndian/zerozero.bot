# AGENTS.md

Guide for AI coding tools (Claude Code, Codex, Copilot, Cursor...) and the people using them. `CLAUDE.md` points here. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the rules every PR follows.

## What this is

zerozero.bot: an open-source streamer bot. A local Node server (`src/`) serves plain HTML/CSS/JS pages (`public/`) to the browser, OBS docks and Browser Sources, and to an Electron shell (`desktop/`). Twitch and YouTube chat, moderation, commands, alerts, TTS, OBS control, Ask AI and an MCP server.

## Run and check

```sh
npm run setup                 # once: privacy guard pre-commit hook
npm start                     # http://127.0.0.1:4777 (PORT=4778 to change)
npm start -- --no-open --profile Test   # no browser tab, Test profile
ZEROZERO_BOT_DATA=/tmp/zzb npm start    # throwaway settings folder
npm run check-privacy         # scan every file
npm test                      # unit tests (node:test, files in test/)
```

There is no build step. `npm test` runs the unit tests in `test/` with Node's built-in test runner (`test/setup.ts` points them at a throwaway settings folder). Also verify by starting the app and using the changed feature; check the terminal and browser console.

## Code rules

- **Node runs `.ts` directly** (type stripping, Node 22.18+). Only erasable TypeScript: no `enum`, no `namespace`, no constructor parameter properties, no decorators. Import local files with the `.ts` extension (`from './settings.ts'`) and types with `import { type X }`.
- **Built-ins first.** The server has one dependency (`@anthropic-ai/sdk`). Don't add packages for what `node:` modules or `fetch` can do.
- **`public/` is plain JavaScript**, no framework and no bundler. One `.js` and `.css` per window, loaded from `public/index.html`.
- **Every new feature** goes in `FEATURES` in `src/profiles.ts` as `stage: 'new'`.
- **Settings and history** live in the app-data folder (`dataDir()` / `profileDataDir()`), per profile where it's a setup choice. Never in the repo.
- **Sign-ins, keys and tokens** go through `src/secrets.ts` (the OS password store). Never a file, never logged, never sent to the page.
- **Server routes** reject requests from other origins (see the origin and host checks in `src/server.ts`); keep new routes behind them.
- **Text for streamers** in plain words: buttons say what they do, errors say what to do next. Update `README.md` for anything a streamer will use.

## Never

- Listen on anything but `127.0.0.1`.
- Add tracking, analytics or calls home (the update check asks GitHub for its releases, nothing else).
- Let viewers (chat commands, `!ask`, the overlay) change settings, control OBS or reach a sign-in. Two exceptions. The banned words list (`src/banned-words.ts`), by the streamer and, unless they switch it off, their mods. And a counter's number (`src/counters.ts`), by the people the streamer ticked, shown in the one OBS text source the streamer picked for it: only the `text` of that source, never anything else in OBS.
- Commit personal data: the privacy guard blocks real emails, home-folder paths and tokens. Use a GitHub noreply email.

## Where things are

| Path | What |
|---|---|
| `src/server.ts` | HTTP server, every `/api/...` route, the live-update stream |
| `src/twitch*.ts`, `src/youtube.ts` | Chat, badges, EventSub, Twitch sign-in |
| `src/moderation.ts`, `src/activity.ts` | Delete, timeout, ban; the Activity list |
| `src/people.ts` | Private notes on chatters and their past timeouts and bans (never sent to the overlay, chat or Ask AI) and the streamer's own buttons on chat messages |
| `src/commands.ts`, `src/timers.ts` | Commands, `fill()` fill-ins, timed messages |
| `src/other-chats.ts`, `public/chats.js` | Other people's chats in tabs or combined. Their messages never go through `emit()`, so nothing in the bot reacts to them |
| `src/counters.ts` | Counters chat can change (`!deaths add 3`): rules, saving, undo, the OBS text source |
| `src/onstream.ts`, `src/obs*.ts`, `src/hotkeys.ts` | Alerts and on-stream text; OBS WebSocket; global hotkeys |
| `src/tts.ts` | Text to speech |
| `src/banned-words.ts`, `public/banned-words.js` | Banned words: `emit()` in `src/server.ts` screens every chat message before anything shows it or reacts to it |
| `src/history.ts`, `src/retention.ts`, `src/stream-info-log.ts`, `public/history.js` | The History window; how long saved history is kept and deleting it. Every write to a saved history file goes through `locked()` |
| `src/ask.ts`, `src/ai-*.ts`, `src/local-llm.ts`, `src/mcp*.ts`, `src/stats.ts` | Ask AI, its tools, local models, the MCP server, saved stats |
| `src/predictions.ts`, `src/stream-controls.ts` | Predictions, titles, polls |
| `src/voice*.ts`, `public/voice.js`, `public/stt-worker.js` | Voice: the microphone, speech to text in the page, the saved transcript, and voice actions ("when I say X"). Text reaches the bot only through `heard()` |
| `src/press-keys.ts`, `src/programs.ts`, `src/minecraft.ts` | What voice actions can do on this computer: press keys, open programs, Minecraft commands. Only the streamer's own rules reach these, never chat |
| `src/auto-predictions*.ts`, `public/auto-predictions.js` | AI auto-Predictions: when it asks, its rules, the panel. It gets what you say from `onVoice()` |
| `src/profiles.ts`, `src/settings.ts` | Profiles, `FEATURES`, app-data folders |
| `src/secrets.ts`, `src/keys.ts` | Password store |
| `public/` | One page per window; `stage.html` and `?overlay=1` are what OBS shows |
| `public/popout.js` | Chat and Activity in windows of their own (`/?popout=chat`) and the Game overlay; the desktop side is in `desktop/main.mjs` |
| `desktop/` | Electron app, tray, installer build; `updates.mjs` finds and installs new versions (Stable or Beta) |
| `.github/workflows/`, `.github/scripts/` | PR checks + PR bot (labels, comments; no `pull_request_target`), issue labels, release build |

## PRs written with AI

Fill in the template yourself, tick the honest AI option, keep the description short and in your own words, and attach screenshots of it working. The title must start with a type (`feat:`, `fix:`...).
