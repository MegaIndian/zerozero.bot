# Contributing to zerozero.bot

Thanks for helping. Bug reports, ideas, docs fixes and code are all useful, and you don't need to be a streamer or an expert to help.

By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

## Ways to help

- **Try it on a real stream** and [report what breaks](https://github.com/MegaIndian/zerozero.bot/issues/new/choose). Reports from Linux, Intel Macs and YouTube-only streamers are especially welcome.
- **Ask or suggest** in [Discussions](https://github.com/MegaIndian/zerozero.bot/discussions) before starting anything big, so nobody builds the same thing twice.
- **Fix something.** Issues labelled [good first issue](https://github.com/MegaIndian/zerozero.bot/labels/good%20first%20issue) are small and say which files to look at. Comment on one to claim it.
- **Vote.** Add a 👍 to the issues you want most; that's how we pick what to build next.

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
| `src/counters.ts` | Counters chat can change, like `!deaths add 3` |
| `src/onstream.ts`, `src/obs*.ts` | Alerts and on-stream text, and OBS control |
| `src/tts.ts` | Text to speech |
| `src/ai-*.ts`, `src/mcp*.ts`, `src/local-llm.ts` | Ask AI, its tools, and the MCP server |
| `src/profiles.ts` | Profiles, and the `FEATURES` list |
| `src/secrets.ts`, `src/keys.ts` | Sign-ins, kept in the computer's password store |
| `public/` | The pages: plain HTML, CSS and JavaScript, no framework |
| `desktop/` | The Electron app and installer build |

Settings and history are saved in the computer's app-data folder, never in the project folder.

## The rules

These keep the project easy to review. The PR checks enforce most of them.

### 1. New features start with an issue

Before writing a new feature, [open an idea](https://github.com/MegaIndian/zerozero.bot/issues/new?template=feature_request.yml) and wait until a maintainer marks it `approved`. That way nobody spends a weekend on something that won't be merged. Bug fixes, docs and the `good first issue` list can start straight away.

### 2. Every PR

- **One change per PR.** Small ones get merged fastest.
- **Title starts with a type** ([Conventional Commits](https://www.conventionalcommits.org)): `feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `chore:` or `security:`. PRs are squash-merged, so the title becomes the commit and the line in the release notes. `feat!:` marks a change that breaks something people rely on.
- **Validation proof** for anything you can see: screenshots or a screen recording of it working, before and after. Overlays shown in OBS or at `/?overlay=1` / `/stage.html`. It saves the maintainer re-testing by hand and gets your PR merged faster.
- **AI assistance:** pick one option in the PR template. It tells the maintainer how closely to review; it isn't a judgement on using AI. You're still responsible for understanding what you send.
- **New feature:** add it to `FEATURES` in `src/profiles.ts` with `stage: 'new'`, so it's on in the Test profile only until it has been tried on a real stream.
- **README:** a short section, in plain words, for anything a streamer will use.
- **Tests:** run `npm test` and keep it passing; new logic needs a test in `test/` (Node's built-in test runner, no packages).
- **Code integrity and license:** you certify there's no malicious code, and agree your change is released under [GPL-3.0-or-later](LICENSE).

### 3. Workflow

1. Fork the repo and make a branch from `main`.
2. `npm run setup` once (the privacy guard, below).
3. Make the change and try it by hand: start the app, use what you changed, and check the browser console and terminal for errors.
4. Open the PR, fill in the template, and attach the proof.

### 4. Automatic checks on your PR

- **PR checks** read your title and checklist. They label the PR from its title, make sure the mandatory boxes for your kind of change are ticked (and that exactly one AI option is), and post one comment saying what's missing. Edit the description and the check runs again. On your first PR the checks start once a maintainer approves them (GitHub asks for that on new contributors), and while the PR has merge conflicts they wait until you resolve them.
- **Don't delete checkboxes** from the template; the check looks for them.
- **CodeRabbit** reviews every PR automatically. Answer or fix each comment; ask it questions in the thread (`@coderabbitai`).
- When your PR merges, the issue it closes gets a comment, and another when the release with it is out.

### For AI coding tools

[AGENTS.md](AGENTS.md) has the project map and rules for Claude Code, Codex, Copilot and similar tools. Point yours at it.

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
- Viewers using `!ask` or chat commands can never change settings or control OBS. The one exception is a counter's number: people the streamer ticked can change it, and it can show in the one OBS text source the streamer picked for it (only the words in it).

Thanks for contributing!
