# zerozero.bot

[![License: GPL-3.0](https://img.shields.io/github/license/MegaIndian/zerozero.bot)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/MegaIndian/zerozero.bot)](https://github.com/MegaIndian/zerozero.bot/releases/latest)
[![Good first issues](https://img.shields.io/github/issues/MegaIndian/zerozero.bot/good%20first%20issue)](https://github.com/MegaIndian/zerozero.bot/labels/good%20first%20issue)

**A free, open-source streamer bot for Windows, macOS and Linux.** Twitch chat and YouTube live chat in one window, plus the things you'd normally need three tools for: chat commands, timed messages, alerts and on-stream text, text to speech, OBS scene control, polls, predictions and moderation. Reading chat needs no sign-in and no API keys, and everything it saves stays on your computer.

<!-- demo: docs/demo.gif goes here once recorded -->

**What it does today**

- Twitch and YouTube chat together, with live viewer counts and a viewer graph
- Read a friend's chat next to yours, in its own tab or combined
- Moderate both from one screen: delete, time out, ban, undo, plus your own buttons and private notes on people
- Chat commands and timed messages, with an optional bot account
- Counters chat can change (deaths, wins, fails), shown in chat, on stream or in an OBS text source
- Alerts and on-stream text for OBS from one Browser Source
- Text to speech from a chat command or a channel point reward
- OBS scenes, sources, mute, hotkeys and Stream Deck links
- Manage Twitch Channel Points in **Profile → Features → Twitch Channel Points**. In **Channels → Twitch permissions**, select **Manage Channel Points rewards** along with any other permissions you need. Choose **Connect Twitch** or **Approve additional access**, then **Copy & open Twitch**. Paste the code on Twitch and approve it as the broadcaster. Return to **Channel Points** and refresh. Create a custom reward or expand one created by this Twitch app. Other rewards are read only. Turn on automatic pricing separately for each reward and save its limits, steps and redemption counts. For example, in 15 minutes, five or more redemptions could raise the cost by 50 and zero could lower it by 25. The bot checks about every 30 seconds and changes the cost at most once per full live window. Going offline, disconnecting or switching profiles discards partial windows. Refresh for counts and errors.
- Twitch Predictions, and polls and titles on both platforms at once
- Voice: live text of what you say, made on your own computer for free, saved as a transcript if you want. Say a word and something happens: “TNT” spawns TNT in Minecraft, “Minecraft” opens the game
- AI auto-Predictions: the AI follows what you say and chat, then opens, locks and settles Predictions, and takes `!predict` ideas from viewers
- Ask AI about your streams with ChatGPT through Codex, Claude or your own local model. Search live Twitch transcripts and optionally answer viewers
- Profiles, like OBS, to switch between setups

It's early (v0.1). [Try it](#download), tell us what breaks in [Issues](https://github.com/MegaIndian/zerozero.bot/issues), and see [CONTRIBUTING.md](CONTRIBUTING.md) if you'd like to help build it.

## Install with AI

> **Before you download on Windows**
> Download only from the [official GitHub Releases page](https://github.com/MegaIndian/zerozero.bot/releases/latest). If the installer is unsigned, SmartScreen may say "Windows protected your PC" or Windows may show "Unknown publisher". The AI assistant must stop and leave the installer closed for you to review. Stop on any malware alert or checksum error. Never turn off protection.

Copy this into an AI assistant that can work on your computer.

```text
Install zerozero.bot for me using https://raw.githubusercontent.com/MegaIndian/zerozero.bot/main/install.md
Check my computer and any existing install first. Show me the plan before changing anything.
Use only verified stable downloads. Stop at security warnings. Help me check the app and set up my channels.
Leave sign-ins, permissions and migration choices to me.
```

[Read the steps](install.md). The helper checks Windows x64, Intel and Apple silicon Macs, and Linux x86_64. It requires a valid Windows signature on Windows and Gatekeeper approval on Mac. On Linux it verifies the AppImage against the official release. [Check for an upgrade](install.md#upgrades) without replacing your copy. On a [Windows computer without Node](install.md#windows-without-node), use PowerShell to check the download. If the stable build is [unsigned](install.md#unsigned-release-handoff), leave it closed and wait for a signed release. Already running the app? Use the [bundled helper](install.md#check-setup) for [AI setup and command management](docs/ai-setup.md) without installing Node. On versions with [first-run migration](docs/migration.md), review the import or start fresh. Selected commands and automation drafts save together and start switched off. If the bot closes during import, restart it and [preview the export again](docs/migration.md#if-an-import-stops).

## Download

**Windows users** may see "Windows protected your PC" or "Unknown publisher" for an unsigned installer. Leave it closed and [review the warning](#why-windows-and-mac-warn-you).

Choose the [latest stable release](https://github.com/MegaIndian/zerozero.bot/releases/latest) and [verify the download](install.md#manual-downloads) before opening it.

- **Windows x64** uses the `win-x64.exe` or `Windows-x64.exe` installer. A signed installer opens the app after installation.
- **Mac** uses the `arm64.dmg` for Apple silicon or `x64.dmg` for Intel. Drag the app to Applications if macOS approves it.
- **Linux** uses the x86_64 AppImage. After verification, make it executable and open it. To save new sign-ins and keys, install the package that provides `secret-tool` (`libsecret-tools` on Ubuntu or Debian) and unlock your desktop keyring. On GNOME, open Passwords and Keys and unlock the Login keyring. Older versions could save an unencrypted, user-only file when the keyring was unavailable. Existing files remain readable as a fallback. To move a sign-in to the keyring, sign out and reconnect with the keyring unlocked.

The app opens in its own window. Closing the window keeps the bot running in the tray (Windows) or menu bar (Mac), so your OBS docks and overlays keep working; **Quit** from that icon stops it. On Linux, keep the AppImage at a fixed path for startup. If there is no tray, reopen the app to show its window. The tray menu also copies your OBS links and can start the bot when your computer starts.

**Updates:** the app checks for a new stable release when it starts and every few hours. On Windows and in Linux AppImages it downloads in the background, then the **Update to x.y.z** button at the bottom of the sidebar restarts into it (or it installs the next time you quit, so nothing restarts mid-stream; if you're live, the button asks twice). Other Linux builds offer a matching AppImage when available. On a Mac the button downloads the new `.dmg` to drag into Applications. **Check for updates** in the same spot checks right away. If you start the bot outside the app (`npm start`), the button in the app's window updates only the app, and the bot keeps running. Update the bot with `git pull` and start it again. The check only asks GitHub for its releases; nothing about you or your channels is sent.

**Stable or Beta:** under the update button, pick which versions you get.

- **Stable** (the default): finished versions. Best for streaming.
- **Beta:** new features first, at your own risk. Things can break, even mid-stream. The app asks before switching, and nothing restarts until you say so. From the next restart, features marked NEW are on in every profile, including ones viewers can use such as `!tts`; switch off any you don't want in **Profile → Features…**. When the finished version comes out, you get that too.
- **Going back:** click **Stable**. The app offers the newest finished version, even if it's older than your beta. Your settings stay as they are. A copy from before your first start on Beta is in `backups` in the app-data folder (sign-ins aren't in it); to use it, quit the app and copy what's inside the newest `before-beta-…` folder back into the app-data folder. Features marked NEW go back to each profile's own choice at the next restart.
- Found a bug? [Report it](https://github.com/MegaIndian/zerozero.bot/issues/new/choose) and say you're on the beta.

### Why Windows and Mac warn you

Windows SmartScreen may warn about an unfamiliar app. A matching SHA-256 checksum confirms that the file matches the release, but it cannot verify the publisher or rule out malware. If the signature is missing or invalid, or Windows or macOS blocks the app, leave it closed. Never bypass a warning or disable protection.

## Run it from the source code

You need [Node.js](https://nodejs.org) 22.18 or newer. Chat, viewer counts and predictions need nothing else. Ask AI with Claude needs `npm install` once; with a local model it needs nothing extra.

```sh
npm start
```

Your browser opens the chat screen. Twitch chat works even when the stream is offline. Leave Twitch blank to follow the connected account, or choose a channel in **Channels** and press **Save and connect**. Recent messages come from chat saved locally for this profile and channel. The bot cannot fetch messages it missed while closed.

- **Twitch** connects straight away (read-only, anonymous).
- **YouTube** finds your stream on its own whenever you go live, and checks again every minute when you're offline.
- Purple bar = Twitch, red bar = YouTube. Super Chats, memberships, subs and bits are highlighted.
- **Side panels, not popups:** Activity, Stream, Predictions, Voice, AI Predictions, Commands, TTS, Viewer graph, Ask AI, On stream, OBS, Overlays and Channels open in a panel beside chat, so chat stays in view. Click another item to switch, click the open one again (or **Chat**, or Esc) to close it. The app reopens the last panel you had open. In a narrow window the panel takes chat's place until you close it.
- **Live viewer counts** for each platform (and a total when both are live) sit in the top bar, refreshed every 30 seconds.
- **Viewer graph:** click **Viewer graph** to see your viewers over the last N minutes, hours, days, weeks or months (presets 1h, 24h, 7d, 30d, 90d, 1y), with a **rolling average** over any window you pick (say, the last 7 days). Tiles show the rolling average right now, the average while live, the peak and total time live; filter by Twitch, YouTube or both; hover for exact values, or open the table. Counts are saved every 30 seconds while you're live and the app is open, in the app-data folder (`viewer-history/`, one small file per month). Offline time is left out of every average.
- Scroll up to read back; a **New messages** button takes you back down.
- **Pace busy chat** in **Profile → Features** lets you choose a target speed for this profile (60 messages per minute by default). Messages appear immediately when chat is quiet. During bursts, the chat window and its popout space messages out in order, speeding up as needed to stay within two seconds of live. Switch it off for instant delivery. Moderation, commands and on-stream overlays still run live.
- **Show a selected chat message on stream** in **Profile → Features** adds an action to **People → Your buttons → New button**. Choose **Show on stream**, name the button, and copy the OBS Browser Source link into OBS. Pick a sound or None and set the number of seconds (0 keeps the message up until replaced). Hover a message in your chat and click your button. The next pick replaces it immediately. Use **Clear message from stream** in People to take it down early.
  - For your own effect, choose **Custom sound**, select an audio file, preview it, and save the button. The original audio stays on this computer with the profile. Choose a new file to replace it.

### Advanced chat tools

The desktop app limits microphone and notification access to the main desk. External links normally ask before opening. Check the destination and cancel if you do not recognize it. The Twitch activation page and the desktop updater's own release links can open directly.

Choose **Test** or enable the features you want under **Profile → Features**. Click **Split** up to three times for four independent views. Pick a source, quick filter and search expression for each. Keep moderation on the original messages. Save a named arrangement under **Layouts**. Open **@** or type `/mentions` for mentions across loaded chats. `/layouts` opens the layout manager. The up and down arrows recall recently sent messages for the current sender and destination. Try **Ctrl+F** and `(from:Orion OR from:Phoenix) AND NOT has:link`, `in:kick`, `is:first` or `is:reply`. **End** jumps to live chat.

- Click a name for recent messages and up to 200 saved messages from the past 30 days with History enabled. Older logs without an account ID match by name. Twitch's first-message flag drives First chat. Select a reply arrow to follow the loaded conversation.
- Choose the sender and destination beside **Send**. Twitch supports native replies. YouTube uses @mentions. Type `@` to complete a name or `:` for emotes from 7TV, BetterTTV and FrankerFaceZ. Choose with the arrow keys and Tab.
- Use the gear for highlights, optional desktop notifications without message content, sounds, shortcuts, hover pause, ignore rules, appearance, streamer mode and link previews.
- Open **Production > OBS docks** with **Advanced chat tools** enabled in **Profile > Features**. Copy a URL for **Chat only**, **Events only**, **Chat and events** or **Follows and raids**. In OBS on the same computer, choose **Docks > Custom Browser Docks**, enter a name and URL per row, click **Apply** and drag each dock into place. Keep the bot running on the same port. Docks are read-only, follow the active profile and show events from the time they connect. Keep them off stream. **Sync dock appearance** lasts for the session. Existing `?feed=chat` links still show chat and events.
- Priority messages and returning viewer reminders start off. Add a private note like `Birthday: 02-14` for a reminder when that person chats.
- **Twitch desk** offers chat modes, AutoMod review, whispers and clips. Enable **Twitch moderation and whispers** and grant the permissions you need.
- In **Channels**, Kick polls recent messages about every ten seconds and can miss bursts. For sending and moderation, enable **Kick sending and moderation** and follow **Kick desk** setup. The default callback is `http://127.0.0.1:4777/kick/callback`. TikTok LIVE is read-only through a local TikFinity Desktop connection or a local chat bridge. Use one source per chat to avoid duplicates.

### Automations, AI Studio and rehearsal

Enable **Automations**. Choose a trigger, conditions and steps. Try a command trigger `!hello`, add one to `greetings`, then show the private notice `Hello {user}, greeting {greetings}`. Test with sample values, save disabled, then enable when ready. Variables can be shared across chats or scoped to individual viewers. Steps can prepare chat drafts, play sounds, show alerts or notify moderators. Chat drafts need a person to press Send.

**AI Studio** drafts editable actions from a description. Use a configured local model, Claude API, signed-in Codex CLI or signed-in Claude Code, or paste a JSON draft. Review it and test before enabling. **Catch-up** and **Stream assistant** offer local review and optional AI analysis of up to 60 recent message texts. Chat may contain personal information. Check the selected provider before sharing. Review unanswered questions, mark moments, and save a wrap-up.

**Stream rehearsal and health** shows connection and OBS metrics. Rehearse a message, event or burst privately. Simulated actions use temporary variables and muted previews. **Stream assistant and performance** adds performance readings, Low resource and Gaming modes. Use **Soundboard** with on-stream alerts for presets and up to 12 MP3, WAV or Ogg clips of 1 MiB each.

**Tip feeds** with Automations supports StreamElements tips and merchandise and Streamlabs donations. Streamlabs merchandise needs a separate local forwarder. Keep provider tokens private. Use external event triggers such as `streamelements.tip` and `streamlabs.tip`.

### Moderator decks

Enable **Decks**. Start with **Custom** for an empty selection, or choose **Owner**, **Trusted moderator** or **Moderator** and review the checked controls. Presets only fill in checkboxes. Save a template or choose buttons for each person. Grant only the controls they need, such as manual actions, counters, sounds, alerts, moderator notifications, signals or authorized Twitch controls. A counter can update its linked OBS text. Templates store control selections without invitation credentials.

Local invitations work on this computer. For temporary internet access, install cloudflared on PATH or set `ZZB_CLOUDFLARED` to its executable and choose the temporary public URL option. The public relay forwards only the deck controller. Keep the main app port private. [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) use a fresh address each session.

[Share a saved deck with a moderator or tablet](docs/deck-sharing.md) and edit its permissions during a stream. Send the link and pairing code separately. Anyone holding both can pair once within ten minutes. Five wrong attempts invalidate the invite. Paired access defaults to one hour. Choose up to 24 hours or **No time limit**. Confirm extended access for 24 hours or no limit. On a trusted browser, **Remember this device** lets you reopen the same link while the invite and its original tunnel are active. This keeps the same expiry. Find the named **Trusted device** in **Invites and sessions** to revoke it individually. Revoke access, switch profiles or quit to end sharing. Losing the tunnel ends internet access. Restarting the bot does not restore sessions.

Leave **Ask me before** checked to review sensitive actions locally. Keep the main app open and watch for **Review deck requests** even with the dialog closed. Approve or deny each request within a minute.

For viewers, **Create a public deck** lets anyone with the link use selected built-in sounds and studio signals immediately, without pairing. Review the warning before sharing. Check **Decks → Button history** for private session and button results, even after sharing ends. Public presses are anonymous. Search by date, session or control and export all matches to CSV or JSON. Private and public history each default to 90 days. **Unlimited** can keep using more disk space.

### Local developer API

With Automations enabled, GET `/api/v1/automations/schema` or `/api/v1/automations/list` on the local app port. POST JSON `{"draft":{...},"context":{...}}` to `/api/v1/automations/test`, `{"event":{...}}` to `/api/v1/automations/rehearse` with rehearsal enabled, or `{"draft":{...}}` to `/api/v1/automations/draft` to create a disabled action. MCP tools include `automation_schema`, `automation_list`, `automation_test`, `automation_rehearse` and `automation_draft`. Enable MCP building for drafts.

Enable **Local event API and chat bridges** only for trusted programs. GET `/api/v1/events/schema` for the active profile and event names. Subscribe to server-sent events at `/api/v1/events?types=chat,activity`. POST JSON with `profile`, `name` and optional `message`, `user` and `amount` to `/api/v1/events` to trigger an external event. With Advanced chat tools, POST `profile`, `platform` (kick or tiktok), `user` and `message` to `/api/v1/events/chat`. Include an optional `eventId` to suppress retries within the last 2,000 bridge IDs in this session. These are real inputs that can run enabled actions.

**Plugins → Community packages** shares selected plugins, automations, alert and text overlays, sounds and deck templates as local files. Inspect the contents and permissions before importing. Try the Orbit quiz starter with a chat source that supplies stable account IDs. Imports do not grant remote access.

### Profile pictures and plugins

The wide main chat shows Twitch and YouTube profile pictures. A colored icon stays in place while a photo loads or if it is unavailable. Twitch lookups use account IDs and work without signing in. YouTube supplies the picture with the message.

Turn on **Plugins** in your profile's features, then open **Plugins → New plugin**. The starter highlights questions and counts them in the right sidebar. Choose **Save disabled**, then **Enable** to see it on existing messages. **Disable** removes its effects. Changes belong to this profile.

Use the form or **Edit JSON**. To share a plugin, choose **Export** and send the JSON file. The recipient can **Import JSON**, review it and save it disabled. Review any replies before enabling them. Plugins describe built-in actions and cannot run scripts or install software.

```json
{
  "version": 1,
  "name": "Questions",
  "match": { "contains": "?" },
  "style": { "accent": "#4285ff", "label": "Question" },
  "widget": { "title": "Questions in chat", "metric": "matches" },
  "command": { "trigger": "!askhere", "response": "Hi {user}, put a question mark at the end so I can find it.", "cooldownSeconds": 30 }
}
```

- Keep any combination of `style`, `widget` and `command`. Filters combine a case-insensitive phrase, a platform (`twitch`, `youtube`, `kick` or `tiktok`) and an exact badge name such as `Mod`. The first matching style wins.
- Widgets show the number of matching messages (`matches`), the latest matching name (`latest`), total viewers (`viewers`) or current OBS scene (`obs`). Message widgets use the main chat's recent rows, excluding removed and hidden messages. The sidebar appears in wide windows.
- Commands use their own trigger and ignore the style filters. Turn on **Chat commands** too. Permission can be `everyone`, `subs`, `mods` or `streamer`. Standard commands and counters have priority. Twitch replies require a connected account. YouTube replies appear in the app only. Plugin usage counts reset on reload.

### Moderate from the chat screen

Hover any message (or Tab to it) and buttons appear on the right, so you never open another tab to deal with someone:

- **Delete** removes that one message (Twitch).
- **Time out 10m** in one click; **▾** for 1 min, 1 hour, 24 hours or 7 days.
- **Ban** needs a second click within 3 seconds, so a slip of the mouse never bans anyone.
- A line at the top of chat says what happened, with **Undo** for timeouts and bans.
- Removed messages turn grey and crossed out in the app, and **disappear from the OBS overlay**, so nothing removed stays on stream. This also happens when another mod, or Twitch or YouTube itself, removes someone.
- No buttons on your own messages, and none on the overlay.

**Twitch** uses your main Twitch sign-in. If you connected before moderation existed, the first click asks you to **Reconnect Twitch** once (two new permissions). **YouTube** uses the Stream window's YouTube sign-in: time out and ban work; single messages can't be deleted from here (YouTube's website feed and its API use different message IDs), so use Time out. Unban on YouTube works for bans made in this app since it was started.

### Notes on people and your own buttons

Hover a message and two more things sit next to Time out and Ban. (A new feature: on in the Test profile, or switch it on under **Profile → Features…**.)

- **Note** opens a small card where you write something to remember about that person. Next time they talk, a note icon shows by their name; hover it to read, click it to add or remove. Notes are saved by account, so they stay with someone who changes their name, and you can still add one after a ban.
- **Past timeouts and bans:** the same card says "Timed out twice, banned once in the past year". Click that line for the dates, lengths, reasons and which mod did it. It reads the [Activity](#activity-subs-gifts-follows-bans) list, so it knows only what happened while the app was open. On YouTube it says **Removed by a mod**, because YouTube doesn't tell the app whether it was a ban or a timeout.
- **Your own buttons:** open **People** in the sidebar, then **+ New button**. Make up to 8. A button can:
  - **say something in Twitch chat**, like `Welcome in, {user}!`
  - **post a saved Twitch command reply** with the selected viewer as both `{user}` and `{target}`. This uses the enabled command’s current wording and the button’s press count.
  - **time them out** for the length you pick, with a reason
  - **add a note** you write often, like `Warned about spoilers`
  - **change a [counter](#counters)** by 1
- Choose **+ Add action** to run up to five actions in order. For example, add a private note, post a reminder, then time the viewer out for ten minutes. Put the timeout last. **Undo** only lifts the timeout. If an action fails, the button stops and tells you which actions already ran.
- **Fill-ins:** `{user}` (the person you pressed it on), `{platform}`, `{channel}`, `{count}` (times pressed), `{random:a|b|c}`, and any counter, like `{deaths}`.
- Your buttons work in one click. When chat is too narrow for them all (an OBS dock, or with a panel open), they and Note sit under **⋯**. Chat holds still while your mouse is on the buttons, so a new message can't move someone else under it.
- **People → Notes** lists everyone you have a note on, with a search box.
- The bot can't post in YouTube chat yet, so buttons with a message or command reply are greyed out on YouTube messages. The rest work there.
- **Only you see notes.** They never show on the overlay or in chat, and Ask AI can't read them.

### Other people's chats next to yours

Streaming with a friend? Read their chat in the same window. (A new feature: on in the Test profile, or switch it on under **Profile → Features…**.)

- Click **+ Add a chat** at the top right of chat (widen the window if you don't see it) and type a Twitch channel name, a YouTube @handle, or paste a link. No sign-in, for you or them. Up to 20, because Twitch only lets one computer join about 20 chats at a time.
- Each one gets a **tab** above chat, next to **My chat**. A number on a tab counts new messages you haven't looked at.
- **+ Combine** reads the chats you tick as one list, in a tab of its own. Make as many as you like: one for you and your friend, another for your opponent and theirs. Messages that aren't from your chat get a colored tag. **✎** renames a combined tab, changes who's in it, or deletes it.
- **↗** opens the tab you're on in its own small window, so you can watch two at once. Its address also works as an OBS dock.
- **Twitch Shared Chat:** a message that shows in both channels appears once when combined.
- **Reading only.** Commands, text to speech, alerts, Activity, stats and Ask AI ignore their chat, it isn't saved, and it stays off your stream unless you pick it for the overlay. There's no Time out or Ban on their messages, because those work on your own channel; your private [notes](#notes-on-people-and-your-own-buttons) do work.

**On your stream:** the overlay shows only your chat. To show a friend's chat or a combined one, open **Overlays**, pick it under **Whose chat**, and put the new link in OBS. When that chat is closed, the overlay goes back to yours. What a friend's mods remove leaves your stream too, but you can't remove their messages yourself, so pick people whose chat you trust.

### Stream Workspaces (desktop)

Open **Get Ready to Stream** in the sidebar. Use Test or turn on **Stream Workspaces** in your profile’s features. Start the desktop app with its built-in server. A browser, OBS dock or separately started server cannot run a workspace.

1. Name a workspace for each setup. Use **Choose app** to pick a trusted local app (Windows `.exe`, Mac `.app`, or Linux ELF executable or AppImage). Add **Chat pop-out** for this app’s chat.
2. Arrange one main window per app, then choose **Capture layout**. On Windows, minimized windows keep their restore position and minimized state. For the TikTok LIVE Center launcher, leave LIVE Center selected in one Chrome window. If an app is only in the tray or Windows cannot report its position, the previous layout stays saved. Positions and sizes scale with the display work area. A missing screen falls back to the primary display.
3. Choose **Get Ready to Stream** to open missing apps and reuse running ones. **Restore only** skips closed apps. Choose **Launch only** to leave a window alone or **Minimize** to tuck it away. Each delay runs before that app during preparation.
4. For Stream Deck, save a hotkey such as `Ctrl+Shift+F12` and assign it to a Hotkey button. It prepares the selected workspace while the desktop app is running.

On Mac, capturing and moving windows may require Automation and Accessibility access. On Linux, window control needs X11 with `wmctrl`, `xrandr`, `xprop` and `xdotool`. On Wayland you can launch apps and resize Chat. Global shortcuts and overlay behavior depend on the compositor. See [desktop setup and limits](docs/desktop-platforms.md).

Workspaces stay in the profile folder on this computer. The app never sends start or stop streaming commands. On Windows only, **Close started apps** asks for confirmation and requests a normal close only for apps it can still identify as its own launches. OBS and Chat stay open. Tray-only apps, elevated windows and launchers that hand off to another executable may need manual attention.

### Pop-outs and Game overlay

Click **↗ Pop out** at the top of Chat or Activity to open it in a window of its own, to put on any monitor while the main window is minimized. **Bring back** puts it back. (A new feature: on in the Test profile, or switch it on under Profile → Features.)

- In the desktop app each window remembers its place, size and monitor, has **Always on top**, and opens again with the app.
- **Game overlay** (desktop app, Chat only) puts chat over your game: see-through, and clicks go to the game. `Ctrl+Shift+O` turns it on and off from inside the game once you have used it the first time; change the key in **Channels**. The tray menu has it too. Point at the small **Overlay** label in its corner to change how see-through it is, or turn it off.
- Run the game in **borderless** or **windowed** mode. A game in exclusive full screen hides every other window.
- For see-through chat in OBS, use `http://127.0.0.1:4777/?popout=chat&seethrough=40` as a Browser Source (0 to 100 sets the background).

### Activity: subs, gifts, follows, bans

Click **Activity** in the sidebar for one list of everything that happened, newest first:

- **Twitch:** new subs and resubs (tier: Tier 1, 2, 3 or Prime, and total months), gifted subs (**who gave it, who got it**, tier; anonymous gifts say Anonymous), community gift bombs (how many), gifted subs someone kept paying for, raids (viewers), cheers (bits), bans and timeouts (how long). These come from chat and work with no sign-in.
- **Twitch, signed in:** **follows**, and for bans and timeouts **which mod did it and the reason**, plus **unbans**. Needs your Twitch sign-in as the channel owner or one of its mods; if you signed in before this existed, press **Reconnect Twitch** in the Activity window once.
- **YouTube:** new members (membership level), member milestones (months), gifted memberships (who bought them, how many, and who received each one) and Super Chats / Super Stickers. When a mod bans or times someone out, YouTube removes their messages; that shows as **Removed by a mod** (YouTube doesn't say which, or why). YouTube doesn't show new subscribers in live chat, so they aren't listed.
- Filter by **Subs, Gifted, Follows, Bans & timeouts** or **Raids, bits, Super Chats**, by platform, by time (3 hours to a year), or by a name (matches the viewer, the gift receiver or the mod). Tiles count new subs, resubs, gifted subs, follows, bans, timeouts, raids, bits and Super Chats for what you picked.
- Follows, bans, timeouts and unbans also get a short line in the chat list.
- Saved in the app-data folder (`activity/`, one small file per day), never in the project folder; the same list is at `GET /api/activity?days=7` (`&kind=gift,gift-bomb`, `&platform=twitch`, `&q=name`).

### History: look back at any stream

Click **History** to go back to any past stream or day, months or years later. (A new feature: on in the Test profile, or switch it on under Profile → Features.) Every profile shows the same history.

- **Keep history for:** 1 day, 1 week, 1 month, 1 year or **Forever** (the default). Picking a shorter time first shows exactly what would be deleted (chat messages, viewer counts, sub/follow/ban events, title changes, and the size) and deletes only after you confirm. After that, anything older is deleted every hour and whenever the app starts. Saved as `history-settings.json` in the app-data folder; also `GET /api/history/keep?keep=1w` (what it would delete) and `POST /api/history/keep` with `{"keep":"1w"}`.

- **Calendar:** each month shows which days you were live, with the peak and how long; days with chat but no stream are marked too. **Go to day** jumps to any date.
- **Streams list:** every stream that month with its title and category, average and peak viewers, chat messages, subs and follows.
- **One stream or day:** the viewer graph (Twitch, YouTube and total), every chat message (search by words or name; click the graph to jump to what chat was saying at that moment), who subbed, resubbed, gifted subs and to whom, tier, follows, raids, bits, Super Chats, bans and timeouts, and the top chatters.
- **Delete this stream / Delete this day:** removes everything saved for that one stream or day (chat, viewer counts, subs and events, title changes, and the transcript if you save one). It first shows exactly what goes, with spreadsheet links to keep a copy, and deletes only after you confirm. Also `GET /api/history/clear?from=<ms>&to=<ms>` (what it would delete) and `POST /api/history/clear` with `{"from":…,"to":…}`.
- **Download as a spreadsheet:** chat, subs and events, or viewer counts for that stream or day, as a CSV file that opens in Excel or Google Sheets.
- The title and category are checked every 5 minutes while you are live on Twitch and signed in (Predictions → Connect Twitch), saved only when they change (`stream-info/`). YouTube titles are not checked, to save the shared YouTube quota.
- With local chat saving enabled, refreshing or restarting restores up to 200 recent chat messages from the past 24 hours for the same profile and channels. The dashboard and chat pop-up use a local index into retained history. Emotes appear as text. Restored messages do not run commands, play speech or go to OBS.
- Everything is read from the app-data folder (`viewer-history/`, `chat-history/`, `activity/`, `stream-info/`); the top of the window shows how far back it goes, how much space it uses, and copies the folder path. Data is only saved while the app is running, so leave it open while you stream. Chat is kept unless you turn off **Save chat on this computer** in Ask AI → Settings.
- The same data as JSON: `GET /api/history/month?y=2026&m=6`, `GET /api/history/range?from=<ms>&to=<ms>`, `GET /api/history/export?kind=chat|activity|viewers&from=<ms>&to=<ms>`.

### Twitch Predictions

Click **Predictions**, then **Connect Twitch** once: the app shows a code, you approve it on twitch.tv/activate, and it stays signed in. Your channel must be Affiliate or Partner.

- Write the question (45 characters max) and 2 to 10 answers, pick the voting time, and press **Start prediction**.
- Watch the points come in live, then **Lock voting**, click the answer that won to pay out, or **Cancel & refund**. Payouts and refunds need a second click to confirm.
- **Run it again** reuses the last question and answers.

The sign-in is stored in your computer's password store (Keychain on Mac, Windows' own encryption on Windows), never in a file in this project, and the chat screen never sees it. The app is registered on Twitch as a public client, so there is no client secret anywhere.

### Voice: live text, transcript and voice actions

Click **Voice** and switch on **Listen to my microphone**. What you say turns into text while you're still talking, on your own computer: free, no key, no AI model. (A new feature: on in the **Test** profile and in the Beta version; otherwise switch it on in **Profile → Features…**.)

**When I say…** runs something the moment it hears your words. There's no start word: just say it. Click **+ New voice action**, type the words, and pick what happens:

- **Run a Minecraft command** (Java Edition): spawn TNT, a creeper, lightning, or your own command. Either typed into the game for you (single player with cheats on, only while Minecraft is in front), or sent to your own Java server over RCON, which works whatever window is in front. RCON isn't encrypted, so keep it to a server on this computer or your own network; its password goes in your computer's password store and is only ever sent to the address you typed it for.
- **Open a program or game** from your Start menu, Applications folder or Steam. It waits 5 minutes before opening it again, so talking about the game doesn't keep opening it; change that in the form.
- **Press a key**, with Ctrl, Alt or Shift, for as long as you like, and only while the window you name is in front. Some online games' anti-cheat treats keys pressed for you as cheating: check the rules of games you play online. On a Mac, allow the app under Privacy & Security → Accessibility. On Linux it needs `xdotool`.
- **Start a prediction you wrote** (the quickest way: no AI involved), switch OBS scene, mute, change a counter, or post in chat.

Good to know:

- If it keeps mishearing a word, press **Hear me say it** in the form and say it: the way it heard you is added as another spelling. A short word said alone is also compared by sound, so "TNT" works even when it's written down wrong.
- Two-word phrases ("press X") are safer than single letters. At most 15 actions run in 10 seconds, and this app's own text to speech never sets one off. **What fired** shows what it did and why something didn't work.
- **Wear headphones if anything else talks out loud.** Game sound, friends on Discord, or a donation read out by another app (StreamElements, Streamlabs) is heard as you: it could set off a voice action, or count as your word in AI Predictions.

**Transcript.** Off by default: what you say stays in memory for 5 minutes and is never written down. Switch on **Save what I say** to keep it, for as many minutes, hours or days as you like, or forever. Older lines are deleted for good while the app is open. Download or delete any day. Deleting a stream or day in **History** deletes its transcript too.

Speech to text uses [Moonshine](https://huggingface.co/onnx-community/moonshine-base-ONNX) for English and Whisper for other languages. The library and engine (from jsDelivr, checked against fixed fingerprints before they run) and the model (about 30 to 250 MB, from Hugging Face) download once. It works in the desktop app and in Chrome or Edge with `npm start` (not Firefox); on a Mac, allow the microphone when asked. Only one window listens at a time.

### Rotating forbidden words in Overlays

Enable **Voice** and **Rotating forbidden words overlay** in the current profile. In **Overlays**, select **Forbidden words** in the **Overlay** dropdown. The example shows the live list. Choose **Copy link** and use that Browser Source in OBS at the displayed size.

With the microphone listening, the oldest of ten words is replaced every five minutes by the most frequent eligible word from that interval. Ties go to the first one heard. An empty interval leaves the list unchanged. The OBS link stays the same. The game listener controls whether hits cause an action. Assign `@death` in Zero Followers and use the bot's own port for voice. Other active word challenges take priority. Turn off the overlay feature to restore ordinary game voice commands.

### Forbidden words for Zero Followers

Give viewers a phrase to try to make you say. 00 Bot listens for it through your microphone. Each hit sends a named event to Zero Followers, where you choose what happens in the game.

1. In **Profile → Features…**, enable **Voice** and **Forbidden words challenge**. Open **Voice** and switch on **Listen to my microphone**.
2. Open **AI & voice → Forbidden words**. Expand **Edit phrase list** and enter one phrase per line. Choose a rotation interval of 5–3,600 seconds and click **Save changes**. You can save a draft. Starting requires 2–5,000 distinct phrases of up to 120 characters each.
3. Connect Zero Followers to 00 Bot. In the game's **F8 → Voice rules**, assign an action to `@forbidden`. To run a different action for some phrases, give those lines an event name after a vertical bar and map that name in F8.
4. Click **Copy OBS address** and paste it into an OBS **Browser Source** at 900 × 270. Hide the OBS preview to avoid seeing the phrase yourself. The overlay is transparent while stopped.
5. Click **Start challenge**. Your panel shows the timer, phrase count and hits. The OBS source shows the phrase and event. **Skip phrase** draws another one. **Stop challenge** lets you edit again.

For example, these three lines send `@forbidden` for “apple” and `@fruit` for either of the other two phrases.

```text
apple
banana | fruit
green pear | fruit
```

Event names can have up to 32 letters, digits, underscores or hyphens. Start with a letter or digit and leave the `@` out of the list. Each hit draws the next phrase immediately and pauses further hits for two seconds. Stopping the microphone ends the challenge. The profile keeps your list and interval for next time.
### Triggers & Actions

In **Profile → Features**, enable **Voice** and **Triggers & Actions**. Open **Voice** and turn on **Voice actions** and your microphone. Existing **When I say…** rules still work independently.

1. Under **Actions**, save each step with a name. For example, make a counter increment, a buzzer, a viewer message, a wait and a key press. You can reuse all the original action types.
2. In **Groups & macros**, add saved steps in order. Use the arrows to reorder them. **Dry run** shows the steps in **Run history** without doing anything. **Run** asks for confirmation and performs real actions. You have five seconds to switch windows for a keyboard test.
3. In **Triggers**, choose a group, turn on **Enabled** and save. Match a whole word, phrase or list entry, count a word within a rolling time window, or react to a hidden word. Matching ignores case, accents and punctuation. Only final microphone sentences count. The bot skips repeated revisions and speech overlapping its own TTS. **Once per attempt** holds a trigger until **Rearm**, which also resets cooldowns and frequency counts.
4. Save a **Word list / tag** with at least five different single words. These lists are separate from moderation. Under **Hidden word challenge & exclusions**, pick the list, enter any words to ignore and save. Exclusions apply to the new triggers and challenge only.
5. Add the URL under **OBS viewer source** as an OBS Browser Source with audio enabled. Keep the preview out of the player's sight. **Start saved challenge** draws five random words. Every ten minutes the most frequent eligible word spoken in that interval joins them. At ten, the oldest leaves first. Empty intervals change nothing. Adjust the limits, choose random additions from the list or switch to manual additions. **Rearm** keeps the current list.

During a challenge, only the local viewer source shows the active list and five-second violation notice. Anyone at the computer can open that URL. Voice hides its editor and logs, pauses live text, transcript saving and speech input to AI Predictions, and keeps a word-free run history. **End challenge** restores the ordinary view. Settings are saved per profile. Active attempts and run history stay in memory.

For a Windows macro, combine key presses (including Ctrl, Alt or Shift), holds of 40–5000 ms and waits of up to 60 seconds. Set the same exact foreground process name on every key. Check game rules first. A failed step or wrong foreground process stops the sequence. Groups have up to 32 steps and skip overlapping runs. **Cancel run** interrupts waits and key holds. **Stop all voice actions** also ends the challenge and turns off voice actions. Neither undoes completed steps or recalls requests already sent. Chat cannot configure or supply steps, and there is no shell or script runner.

**Moonshine Small Streaming (English, CPU)** is off by default in each profile. For the Windows stream-only desktop listener, follow the [local setup and benchmark guide](docs/moonshine-small.md). In the Stream profile, open **Voice > Microphone and speed**, read the performance warning and turn on **Use Moonshine Small Streaming**. Turning it off restores your previous speech model. The listener waits for OBS and a live channel. It sends partial text and finished lines to Voice. Only finished lines can enter saved speech when saving is on. If the model fails, listening stops. Check the local setup and toggle Voice off and on to retry, or turn off Small Streaming.

### AI auto-Predictions

Let the AI run Predictions for you, so chat has something to bet on without you stopping to type. Click **AI Predictions** (under Predictions) and switch on **Let the AI run predictions**. It needs Twitch connected in **Predictions**, and an AI model: Claude with your key from Ask AI, or a local model. It's off until you switch it on.

- **It hears you through [Voice](#voice-live-text-transcript-and-voice-actions).** Switch that on first; without it, the AI only reads chat.
- **It starts as you talk.** After a couple of words it asks the AI, about once a second while you go on, and the AI can open a prediction before you finish the sentence. It can guess too early; **Cancel & refund** gives everyone their points back. Prefer it to wait? Pick **When I finish the sentence** under **How fast**. The AI sees the last 30 seconds (10 to 300) of what you said, plus the running prediction or, when there is none, recent Twitch and YouTube chat, and decides: open one, lock voting, settle it, or do nothing. It opens one when you're clearly about to do something (a boss fight, a match, a run), picks the question and answers within Twitch's limits (question 45 characters, answers 25, 2 to 10 answers, 30 s to 30 min to vote), and posts a short line in Twitch chat (you can turn that off).
- **It only pays out when it's sure.** It has to say how sure it is and quote whole lines of what **you** said after voting opened that prove who won (at least 3 words; viewers' chat never counts as proof, since they bet: the AI doesn't even see chat while a prediction is running, and what you said while chat was being read out loud doesn't count either). At or above your bar (90% unless you change it) it locks voting and pays out by itself, and the reason shows in the window and in **Activity** (your own words only in the window). Below that, or with no real proof, it pays out nothing and shows a **"<answer> won"** button for each answer plus **Cancel & refund**. Twitch can't undo a payout, so it asks you whenever it's unsure.
- **Calm by default:** at least 5 minutes between the predictions it opens (1 to 30), at most 4 an hour (1 to 12), never while another prediction is running, and it only locks and settles the ones it opened, never yours.
- **Chat ideas:** viewers type `!predict will he beat this level?`. Each viewer waits 2 minutes between ideas (you and your mods don't). The AI sees the list and, when it uses one, says so in chat: "Prediction from @name: …". Rename the command, change the wait, or switch ideas off in the window. Remove ideas you don't want with **Remove**. It never opens one with a web address or one of your banned words in it.
- **The off switch stops everything at once:** the checks, and any answer still on its way. Voice keeps its own switch.
- **Privacy:** audio never leaves your computer. While this is on, the last moments of what you said go to the AI model you picked, and nowhere else. Settings are saved per profile (`auto-predictions.json` in that profile's app-data folder).
- **Speed and cost:** it uses Claude Haiku 5.5, the fastest and cheapest Claude, with your key from Ask AI, or the local model you set there. Each question costs a little. Bigger models (under **AI model**) are slower and cost more, so they are asked at most every 10 seconds. The window shows how long the last answer took. It asks nothing while it's cooling down or when nothing new was said or typed, at most 600 times an hour (120 for bigger models), and chat alone starts a question only every 2 minutes (30 seconds while you're talking). After an error it waits 30 seconds, then longer. It sends at most about 6,000 characters of chat each time.
- A new feature: on in the **Test** profile; switch it on for **Stream** in **Profile → Features…**.

### Chat commands

Click **Commands**, then **+ New command**. Type the command (`!link`) and what the bot should say (`Here's the link: https://example.com`). When anyone types `!link` in chat, the bot posts that reply, and Twitch turns the link into a clickable link.

- **Fill-ins** you can put in a reply: `{user}` (who typed it), `{target}` (the @name they typed, or them), `{args}` (everything after the command), `{1}` to `{9}` (single words after it), `{count}` (times used), `{platform}`, `{channel}`, `{random:a|b|c}` (one at random), and any [counter](#counters), like `{deaths}`. The **Try it** box shows the reply before you save.
- **More options:** other words that run the same command (`!discord !socials`), who can use it (everyone, subs/VIPs/members, mods, only you), how many seconds to wait between uses (mods and you skip the wait), and which platforms it answers on.
- Each time a command runs, a small line in the app's chat says whether it was answered, skipped or failed (never shown on the OBS overlay).
- **Bot account (optional):** in Commands, press **Connect a bot account** and approve the code while signed in to Twitch as your bot (a private window is easiest). Replies then come from the bot's name instead of yours; your main account still runs Predictions and viewer counts. Make the bot a mod (`/mod <botname>` in your chat) so slow mode and follower-only chat never block it. **Disconnect** goes back to your main account.
- With no bot account, replies come from your main Twitch account (the same sign-in as Predictions). If you connected before commands existed, the Commands window asks you to reconnect once so it may post.
- **YouTube:** commands typed in YouTube chat are recognised and the reply is shown in the app, but posting into YouTube chat needs a Google sign-in that isn't built yet.
- Commands are saved in your computer's app-data folder (`commands.json`), never in this project folder.

### Counters

A number your chat can change: deaths, wins, how many you caught. In **Commands**, open the **Counters** tab and press **+ New counter**. Make as many as you like; every setting below belongs to one counter. (A new feature: on in the Test profile, or switch it on under **Profile → Features…**.)

| Someone types | What happens |
|---|---|
| `!deaths` | The bot answers, for example `12 this stream, 340 total` |
| `!deaths 3` | Adds 3 when the viewer addition checkbox is enabled. Anyone allowed to check the counter can add with `!deaths 3` or `!deaths +3`. With change permission, `!deaths -3` subtracts three. The same limits apply. |
| `!deaths add` or `!deaths add 3` | Adds 1, or 3, to both numbers |
| `!deaths remove 2` | Takes 2 off both, never below 0 |
| `!deaths set 340` | Corrects the total (only mods and you) |
| `!deaths new` | Starts this stream at 0 and keeps the total (only mods and you) |

- **Who can change it** and **who can check it:** tick any mix of Anyone, Subs, VIPs, Members (YouTube) and Mods. You always can. Tick nothing and it's only you.
- **Seconds between changes** (0 to 3600, starts at 10) stops two people counting the same death. Mods wait too; you don't. 0 means no wait. Checking has its own wait, so people asking never block a change.
- **Most per change** (starts at 10): `!deaths add 500` does nothing. Anything that isn't a whole number does nothing either.
- **In the app:** **+1**, **−1**, **New stream**, and **Recent changes**: who changed it, by how much and when, each with **Undo**.
- **In your own texts:** `{deaths}` is the total and `{deaths_stream}` is this stream. They work in command replies, timed messages and on-stream text boxes, so "Deaths: {deaths}" on stream is always current.
- **In OBS:** if you already have a text source for it, connect [OBS](#obs-scenes-sources-mute-and-hotkeys) and pick that source in the counter. The app changes only the words in it (you write them, like `Deaths: {deaths}`); the font, colour and place stay yours. If OBS is closed, counting goes on and the text catches up when OBS opens.
- **YouTube:** changes typed in YouTube chat count, but the bot's reply shows only in the app for now.
- In a Twitch Shared Chat, only what people type in your own channel counts.
- Saved the moment it changes, per profile, in `counters.json` in the app-data folder.

**Moving over from Streamer.bot (or another bot):** make the counter, type your current number in **Total**, and pick the text source your old bot was writing to. Then turn off the death commands in the old bot. If both stay on, both will answer in chat and they'll write over each other in OBS.

### Timed messages

In **Commands**, open the **Timed messages** tab and press **+ New timed message**. Write the message (`Follow me on Instagram: https://example.com`) and how often to post it.

- **Post every N minutes** (1 to 1440).
- **Only after this many chat messages** (default 5): the message waits until people have chatted that much since it last posted, so a quiet chat isn't filled with the bot's messages. Set 0 to post on time no matter what. The bot's own messages don't count.
- **Only while I'm live on Twitch** (on by default). Going live starts every clock fresh, so nothing posts the moment you start.
- Two timed messages never post within a minute of each other.
- **Post now** sends one straight away; the switch on each row turns it off without deleting it. Each row shows when it posts next and how many times it has posted.
- Fill-ins: `{channel}`, `{count}` (times posted), `{random:a|b|c}`, and any [counter](#counters), like `{deaths}`.
- Posted as the bot account if one is connected, otherwise your main account; Twitch only for now. Saved in `timers.json` in the app-data folder.
### Text to speech (TTS)

Click **TTS**. Viewers get their message read out loud on your computer in two ways, and you can change either one at any moment: every change saves by itself and works straight away, no restart.

- **Chat command:** type the command you want (`!tts`, `!say`, anything) and press Enter. Viewers type it and their message: `!tts hello chat`. Pick who can use it (everyone, subs/VIPs/members, mods, only you), how long each viewer waits between messages (mods and you skip the wait), and which platforms it listens on.
- **Channel point reward:** make a reward on Twitch with **Require viewer to enter text** switched on, then pick it in the list (connect Twitch so the app can read your rewards), or press **Use the next one redeemed** and redeem it once. Pick another reward at any time; **No reward** turns it off. Works without a sign-in, because Twitch puts the reward on the chat line.
- **Voice:** any voice installed on the computer (macOS voices, Windows voices, espeak on Linux), speed, volume, and a **Test** box. It plays through the default speakers, so OBS records it as desktop audio. Nothing to install.
- **Rules:** how it's read (`{user} says {message}`; `{platform}` too), longest message, how many may wait at once, links left out, emote names off by default, long repeats squashed (`looooool` → `loool`), and a list of words that stop a message from being read.
- **Panic buttons:** the **TTS on** switch, **Skip** and **Stop all** in the window; mods can type `!ttsskip` or `!ttsstop` in chat. The queue shows who is waiting, and ✕ drops one.
- **Recent** shows every try: read, waiting (cooldown), not allowed, blocked, queue full.
- Each profile keeps its own TTS settings (`tts.json` in that profile's app-data folder, never in this project folder). TTS is a new feature: it's on in **Test**; switch it on for **Stream** in **Profile → Features…**.

### ChatGPT through Codex and Twitch transcript questions

In **Profile → Features**, enable **Ask AI**, **ChatGPT through Codex**, **Voice** and **Twitch transcript questions**. The new features are available in Test and Beta. Recording and public answers start off.

1. Have a compatible Codex CLI on your PATH (tested with the native Windows executable, 0.177.4). In **Ask AI → AI model**, select **ChatGPT through Codex**, click **Sign in with ChatGPT**, finish in your default browser (use **Continue sign-in in your browser** if it does not open), then **Check sign-in** and **Use this model**. Codex saves your sign-in in the computer's password store and checks it when you restart or return to this profile with Codex selected. Each profile has its own sign-in, separate from your usual CLI. Switching models or closing the bot keeps it. **Sign out** removes it for this profile. Sign out before deleting a profile. If your session expires, sign in again. If the password store is unavailable, unlock it and click **Check sign-in** or retry **Sign out**. There is no file fallback.
2. This selection also overrides the model in AI Predictions. Your ChatGPT plan and usage limits apply. The bot uses no API key or fallback model in this mode. If sign-in fails or you reach a limit, requests can fail. Automatic predictions can use your allowance quickly. Codex gets questions and requested bot data, including chat or recent speech for enabled predictions. Viewer questions have read-only stats access. Only requests in the app can build with Codex.
3. Connect Twitch as the owner of the channel you are reading. In **Voice**, enable the microphone and **Save what I say**. This also saves offline speech locally. Choose how long to keep it. In **Ask AI → Chat commands and transcript settings**, enable indexing and save. Leave the app listening. Predictions can stay off.
4. Try **Search live transcripts**. Type `count hello` or `How many times did Zero say 'hello'?`. Whole words are counted locally, ignoring case, over all retained, confirmed streams for this profile and Twitch account/channel. Counts describe the transcript. Speech recognition can miss words and the mic may include other people. Twitch checks about every 30 seconds, so the start, end and connection gaps can be missing. Older unmarked transcripts, hidden speech, detected bot TTS and unconfirmed lines are excluded. There is no VOD backfill.
5. For public answers, enable both transcript replies and **Also post answers in Twitch chat**. Viewers can use `!? count hello` or `!question What happened in the dragon race?`. Both share the audience, cooldown and hourly limits with `!ask`. Other questions use keyword search and send up to 12 short matching excerpts to ChatGPT to select a dated quote. A missing match does not prove something never happened. Banned words and common private details are screened, but filters can miss sensitive speech. Only enable public answers if past indexed speech is safe to quote. Disable public replies to stop posting. Use **Voice** to delete saved speech. Deleting local history cannot recall messages already posted.

### Ask AI about your streams

While it runs, the app saves your viewer counts (every 30 seconds while you're live) and your chat on your computer. Then you can just ask:

- "How many viewers do I have right now?" / "What was my viewer count at 9 PM?"
- "What was my average this hour?" / "When did I peak yesterday?"
- "How did my last stream compare to the one before?"
- "Who chatted the most last stream?" / "What did viewer_01 say about the boss fight?"

Three ways to ask, all reading the same files:

1. **Ask AI window.** Click **Ask AI**, open *AI model* and pick one:
   - **ChatGPT through Codex** uses your own sign-in as described above.
   - **Claude:** run `npm install` once and paste your [Anthropic API key](https://console.anthropic.com/settings/keys). The key goes in your computer's password store (or set `ANTHROPIC_API_KEY`), never in a file here.
   - **Your own local model:** free, no key, and nothing leaves your computer. Start [Ollama](https://ollama.com) (`ollama pull qwen3:8b`), [LM Studio](https://lmstudio.ai) (Developer → Start Server), a llama.cpp server, Jan, or anything with an OpenAI-style API; choose it from the list (or type its address, even one on another computer on your network), click **Find models**, pick one and **Use this model**. Ask AI and `!ask` then use it, with the same tools as Claude. Pick a model that supports tool calling (Qwen 3, Llama 3.1+, Mistral Small); small models get more answers wrong.
2. **`!ask` in chat.** Turn it on under Ask AI → *Chat commands and transcript settings*. Viewers type `!ask what's the peak today?` and the answer appears in the chat window and the overlay. On Twitch it's also posted in chat, by the same account that answers chat commands. You choose who can ask (everyone, subs and up, or mods), a wait per viewer, and a limit per hour so the API bill stays predictable. Viewers can only ask about the stream; they can't change anything.
3. **Any AI app, over MCP.** Claude Desktop, Claude Code and other local MCP clients can read stream statistics and saved chat by default. Building needs your permission. No AI key is needed in zerozero.bot for this connection.
   - While the app runs: `claude mcp add --transport http zerozero-bot http://127.0.0.1:4777/mcp`
   - Even when it's closed (reads the files directly): `node src/mcp-stdio.ts` as the server command. Ask AI → *Connect AI apps* shows the exact Claude Desktop config for your computer.
   - Apps that chat with a local model can connect the same way: in LM Studio, Program → Install → Edit `mcp.json` and add `{"mcpServers": {"zerozero-bot": {"url": "http://127.0.0.1:4777/mcp"}}}`; Jan, Msty, Open WebUI and other MCP apps take the same address or the `node src/mcp-stdio.ts` command. *Connect AI apps* shows the block to paste.

#### Ask about something you said

Turn on **Ask AI about approved speech** in your profile. In **Voice**, switch on the mic and **Save what I say** to record future speech. Saving works off air too. Forever keeps the files on this computer until you delete them or shorten retention.

In **Ask AI** under **!ask in chat**, choose access for yourself and viewers separately. Both start off. Viewers also need the chat command enabled and must pass its usual permissions and limits. Select a configured channel, enter local start and end times for a completed public segment, click **Add public range**, then **Save settings**. Review the broadcast first. Exclude muted sections, breaks and anything private. Approval certifies that the recorded speech was public on that channel, including older lines without channel tags. The bot cannot verify the broadcast mix. Approve each platform separately. YouTube needs a channel ID or handle, not a video link. Remove a range and save to revoke access.

Try `!ask what did you say about the final boss?` or type `speech: final boss` in Ask AI. Search uses exact topic words across up to 64 approved ranges of up to 24 hours each. It checks up to 64 UTC files, 8 MiB and 40,000 rows, newest days first. Large files can be skipped. It ignores expired lines and lines marked as overlapping the bot's text to speech. Older lines need 30 seconds of room before the end of a range. The selected model receives up to eight matches and picks up to two to quote with UTC timestamps. Speech recognition and selection can be wrong. Deleting recordings stops future lookup. It cannot recall replies or data already sent to a provider.

#### It can build things too

Ask in plain words and it makes the chat command, timed message, on-stream text or alert for you. Commands show up in the Commands window like ones you made yourself; text and alerts in the On stream window:

- "I want a link to my YouTube channel" → `!youtube` (and `!yt`) replying `Watch the YouTube channel: https://www.youtube.com/@yourhandle`
- "Make !discord say https://discord.gg/… and post it every 20 minutes while I'm live"
- "Rename !dc to !discord", "only mods can use !so", "delete !oldlink"
- "Show my viewer count top right", "put the last sub in the bottom left"
- "An alert for every new sub with a chime", "a bigger alert with a fanfare for 500+ bits", "a raid alert for raids of 10 or more" (it plays a test so you see it)

Links to your own Twitch and YouTube come from your Channels settings. For any other link it uses only the URL you give it, and asks if you didn't give one; it never makes one up. Every change is listed under Ask AI → *What the AI built*, each with an **Undo** button.

In **Ask AI**, you can build directly. Choose who may build commands through `!ask` in chat. Regular viewers cannot build. Chat requests never get OBS controls, even from the streamer or a moderator.

**MCP permissions** start off for building and OBS control. Earlier versions saved building as enabled by default, so existing profiles also need a fresh choice. In Ask AI settings, enable **Let local MCP clients build** only for a computer with trusted local clients. To grant OBS control, also enable **Also let MCP clients control OBS**. These permissions apply to all local MCP clients for that profile. Building requires the app to be running.

**Remote model servers** can receive questions, chat text, tool results and prediction transcripts. Check the address before approving a server outside this computer. **Find models** asks for one lookup. **Use this model** saves approval for that specific address. An existing remote server needs fresh approval. Use HTTPS for remote connections.

Scripts can use the plain HTTP version: `GET /api/stats` lists the tools, and `GET /api/stats/get_viewer_stats?from=this%20hour` runs one.

| Tool | Answers |
|---|---|
| `get_live_now` | Live right now? Current viewers per platform, plus the current time |
| `get_viewers_at` | Viewers at one moment |
| `get_viewer_stats` | Average, peak and lowest over a range, per 5 min, 15 min, hour or day |
| `list_streams` | Past streams with length, average, peak, chat messages and chatters |
| `get_chat_stats` | Messages, unique chatters, top chatters, busiest 5 minutes, Super Chats, bits and subs |
| `search_chat` | Messages by words and/or by viewer |
| `get_viewer_activity` | One viewer's first and last visit, messages and streams attended |
| `get_channel_info` | Your own Twitch and YouTube links, from your settings |
| `list_commands` | Every chat command and timed message |
| `create_command` / `update_command` / `delete_command` | Build or change a chat command (logged, undoable) |
| `create_timed_message` / `update_timed_message` / `delete_timed_message` | Build or change a timed message (logged, undoable) |
| `list_overlays` | Every on-stream text box and alert, the live values, and the OBS address |
| `create_overlay_text` / `update_overlay_text` / `delete_overlay_text` | Build or change on-stream text (logged, undoable) |
| `create_alert` / `update_alert` / `delete_alert` | Build or change an alert (logged, undoable) |
| `test_alert` | Play an alert on stream with made-up details |
| `get_obs_state` | OBS: the live scene, every scene's sources, audio and mute, streaming or recording |
| `switch_obs_scene` / `set_obs_source_visible` / `toggle_obs_mute` | Switch scene, show or hide a source, mute or unmute (OBS switched on in the profile) |

Times can be written as `2026-12-05T21:00`, `2026-12-05`, `now`, `today`, `yesterday`, `this hour`, `this week`, `2h ago` and similar, in your computer's time zone. Data exists only for times the app was running. Turn off chat saving under *!ask in chat* if you'd rather not keep it.

Use **Hide viewers** beside **Live chat** to hide the total and individual channel counts. **Show viewers** brings them back. This setting stays on your computer. The **Show live viewer counts** checkbox in Overlays controls each OBS chat source separately.

### Chat overlay sizes and platforms

In **Overlays**, choose **Chat**. Select the platforms you want together, choose the text size and enter your Browser Source width and height. Choose **Copy link**. Use those same dimensions in OBS. Duplicate a preset to make separate sources for different platforms. Update the OBS link after changing a chat preset. Filters only show messages from connected channels. OBS chat overlays omit follows, moderation notices, redemptions, subscriptions, gifts, raids, cheers and paid highlights. Activity and alerts keep their own feeds.

### Channel accounts

Open **Channels** or click a Twitch or YouTube connection indicator to reach the account controls. **Save and connect** reads chat without signing in. Account sign-in is separate and requires approval on the provider's website. If this copy lacks Google sign-in configuration, YouTube chat still works.

### Stream window: title, category and polls

Click **Stream** in the sidebar.

- **Link titles:** In **Stream → Title**, turn on **Copy Twitch titles to my live YouTube video** for this profile. Sign in to both accounts and set your own channels in **Channels**. Zero Zero copies the current Twitch title when the link starts and checks Twitch every 30 seconds while open, including edits made on Twitch. It uses the connected YouTube chat’s video or an exact video URL in Channels. Only a live video owned by your signed-in channel qualifies. Scheduled streams stay unchanged. Use up to 100 characters without angle brackets. Check the status under the switch or turn it off there. YouTube edits never change Twitch. New and copied profiles start with the link off.
- **Title:** type the new title, tick Twitch, YouTube or both, pick a Twitch category if you want, and press **Update title**. Each platform reports back separately.
- **Poll:** question, 2 to 5 answers (4 if YouTube is included), poll time, then **Start poll**. Twitch votes show live; YouTube's show when the poll ends. **End poll now** stops it everywhere.
- Twitch needs extra permissions for this: if you connected Twitch before, the window shows **Reconnect Twitch**.
- YouTube needs **Connect YouTube** (Google sign-in). Reading chat and viewer counts still needs no sign-in. See [docs/google-project.md](docs/google-project.md) for why the project's Google keys are not in this repo.

### Banned words (a backup to Twitch's own filters)

**Set up Twitch's filters first.** In your Twitch dashboard, Settings → Moderation: turn on **AutoMod** (it holds risky messages for you or your mods) and add your words to **Blocked Terms** (a message with one never shows in your chat). On YouTube: YouTube Studio → Settings → Community → **Blocked words**. Those stop a message for everyone in chat; nothing in this app can do that.

Then click **Banned words** for the backup list. (A new feature: on in the Test profile, or switch it on under Profile → Features.) It catches what gets past those filters, on what this app puts on stream:

- **Chat overlay:** a message with a banned word is kept off the overlay (or, if you pick it, shown with the word starred out). In the app it shows folded as "Hidden from stream", with a **Show** button.
- **Alerts:** a cheer, sub or Super Chat with a banned word still plays its alert, with the word starred out; a viewer name with one shows as "a viewer", also in text boxes like `{last_sub}`. Follow and ban lines with one stay off the overlay.
- **Bot replies:** a message with a banned word never runs a command, a counter or `!ask` and is never read out by text to speech, and the bot never posts a reply, answer or timed message that contains one.
- One word or phrase per line. Capitals, accents, repeated letters (`baaad`), invisible characters and look-alikes (`b4d`, `$`, `0`, Cyrillic `а`) are caught. Whole words only (`ass` leaves `class` alone); a `*` at either end catches longer words too (`dumb*` catches `dumbest`). **Try it** shows what a sample message would do.
- **From chat:** you and your mods can type `!banword word` and `!unbanword word` (mods can be turned off; from chat, a word with `*` needs at least 3 letters). Those lines never show on stream, and the bot never repeats the word; the result shows in the app only.
- It works on other people's chats too, in the app and on your overlay. `!banword` works in your own chat only.
- Each profile has its own list (`banned-words.json` in the profile's folder). Saved chat keeps the original message.

### Overlays page (preview, colours, copy link)

Click **Overlays** in the sidebar. Change how the chat overlay looks: the background (transparent, black or any colour), colours and size, and watch the live preview change. Press **Copy link** and paste it into an OBS Browser Source, at the width and height shown under the link.

**Multiple chat overlays** is available in Test and Beta, or under **Profile > Features**. Your existing look starts as **Main**. Pick **New overlay** for a fresh design or **Duplicate** to start from the selected one. Give it a unique name, then switch between designs with the **Overlay** menu. Changes save automatically in this browser or app for this profile. **Rename**, **Remove** and **Back to default look** affect only the selected design. You must keep at least one.

To show two chats at once, choose **Whose chat** for each design and copy each link into a separate OBS Browser Source. Links keep the settings you copied, even if you rename or remove a design. To update one source, paste its new link into that source. Older links still work.

### On stream: text and alerts

Add one Browser Source in OBS: `http://127.0.0.1:4777/stage.html`, 1920 × 1080. Everything below shows there (transparent everywhere else), and updates without refreshing. `?only=alerts` or `?only=text` shows just one kind.

- **Text boxes** go in one of nine spots on screen and fill in live values: `{viewers}`, `{twitch_viewers}`, `{youtube_viewers}`, `{peak_today}`, `{messages_today}`, `{chatters_today}`, `{last_chatter}`, `{last_sub}`, `{last_gift}`, `{last_bits}`, `{last_raid}`, `{last_superchat}`, `{last_member}`, `{time}`, and any [counter](#counters), like `{deaths}`.
- **Alerts** pop up with a sound (chime, bell, pop or fanfare, made in the page, no files) for Twitch subs, resubs, gifted subs (a gift bomb counts once), bits and raids, and YouTube Super Chats, Super Stickers and new members. Give an alert a minimum to make tiers: when several match, the highest minimum wins. Alerts play one at a time.
- The **On stream** window shows a live preview, the OBS address, and every text box and alert with Test, Show/Hide and Delete. Type what you want there and Ask AI builds it.

Twitch follows aren't available yet (they need a different Twitch connection).

### OBS: scenes, sources, mute and hotkeys

Click **OBS** in the sidebar. It works with the scenes and sources you made in OBS: switch scenes, show or hide sources, mute or unmute audio. It never adds, renames or deletes anything in OBS. A [counter](#counters) can also write its number into a text source you pick. (A new feature: on in the Test profile, or switch it on under Profile → Features.)

- **OBS on this computer** — Click **OBS → Connect to local OBS** once. Enable the WebSocket server and authentication in OBS if prompted. Zero Zero reads the local OBS settings when it connects, including after a restart. Click **Disconnect** to stop automatic connections.
- **Manual connection or another computer** — In OBS, open **Tools → WebSocket Server Settings**, tick **Enable WebSocket server**, and press **Show Connect Info**. Copy the Server Port (usually 4455) and Server Password into the app; the address is `127.0.0.1` when OBS runs on the same computer. The password goes in your computer's password store and is never shown again. The app reconnects by itself every 5 seconds while OBS is closed.
- **Scenes:** one button per scene, the live one in red. Click one to go live with it.
- **Sources:** the sources of the live scene (or pick another scene), each with an eye to show or hide it.
- **Audio:** every source with sound, with **Mute** / **Unmute** and a red **MUTED** tag that follows OBS live, even when you mute in OBS itself.
- **Hotkeys:** click the key box, press a combo (say `Ctrl+Alt+M`), pick **Switch to scene** or **Mute / unmute**, and **Add hotkey**. Mute is one key that flips it, never separate mute and unmute keys. The keys work while a game has focus:
  - **Windows** (`npm start` or the desktop app): yes. With `npm start`, a small PowerShell helper registers the keys with Windows; nothing to install.
  - **Mac and Linux:** only in the desktop app. Started with `npm start`, hotkeys are saved but don't work outside the app.
  - If another program already has a combo, the window says so next to it.
  - **Keys OBS already uses:** the app reads OBS's own hotkeys (the scene collection and profile in use) and warns you, for example *Ctrl+Alt+1 is taken: OBS: Switch to scene Starting Soon*. Tick **Use it anyway** to save it regardless; then both OBS and the app react to it.
  - Hotkeys are saved per profile (`hotkeys.json` in the profile's folder).
- **MIC MUTED on stream:** switch it on and pick your mic. While it's muted, the On stream Browser Source (`stage.html`) shows a big red **MIC MUTED** box. Off by default, saved per profile. `stage.html?mic=0` never shows it.
- **Explosion.** In **Profile → Features**, enable **Stream Deck explosion**, **On-stream text and alerts** and **OBS scenes and hotkeys**. Refresh your full `stage.html` source once or add `http://127.0.0.1:4777/stage.html?only=explosion` as a 1920 × 1080 Browser Source above gameplay. Use one source. For an optional boom append `&boom=30` (or `?boom=30` on the full stage), with volume from 0 to 100. In **OBS → Stream Deck**, click **Copy** beside **Explosion**. Paste that private link into a Stream Deck **Website** button and tick **GET request in background**. Keep alerts running. Each press restarts the effect. No OBS WebSocket connection is needed.
- **Stream Deck** links control scenes, mute and source visibility. In **OBS → Stream Deck**, copy a link into a **Website** action and tick **GET request in background**. Keep the link private. Choose **Make new links** if a link gets out. At startup, the bot moves an existing secret into protected operating-system storage, verifies it and replaces the local file contents with a reference. Existing links keep working after migration. If migration fails, the original file stays intact and the links stay unavailable until protected storage works.
- **Ask AI and MCP** can control scenes, sources and mute when OBS is enabled. Use the in-app Ask AI window or explicitly grant both MCP building and OBS control. Chat cannot control OBS through `!ask`.
- The connection (address and port) is the same in every profile (`obs.json` in the app folder).

### Profiles

Like OBS profiles: one app, and a **Profile** menu at the top of the sidebar to switch between setups. Make as many as you like.

- **What a profile holds:** your channels, chat commands, counters, your own chat buttons, other people's chats you added, timed messages, Ask AI settings, on-stream text and alerts, TTS settings, OBS hotkeys and the MIC MUTED box, and which features are on. Switching swaps all of that in place; there's no second app and nothing to restart. Every open page, including OBS docks and overlays, follows the switch.
- **ChatGPT through Codex** has a separate sign-in for each profile. Duplicating a profile copies the model choice only.
- **What every profile shares:** your sign-ins (Twitch, bot account, YouTube, API key), viewer history, saved chat, notes on people and the activity log.
- **The menu:** pick a profile (✓ marks the one in use), **New…** (starts empty), **Duplicate…** (a copy of the one in use), **Rename…**, **Remove** (asks twice) and **Features…** (switch parts of the app on or off for this profile).
- Two come ready-made: **Stream** (only features marked ready; can't be removed) and **Test** (new features switched on as they arrive). Any profile but Stream shows its name in orange so you always know where you are.
- **Remove** never erases anything: the profile's folder moves to `profiles/_deleted` in the app-data folder.
- The app starts in the profile you used last. `npm start -- --profile "Horror games"` starts in a given one.
- For developers: add every new feature to `FEATURES` in `src/profiles.ts` as `new` (on only in profiles that take new features); mark it `ready` once it has been tried.

### In OBS

- **As a dock:** Docks → Custom Browser Docks → URL `http://127.0.0.1:4777`
- **On stream:** add a Browser Source with URL `http://127.0.0.1:4777/?overlay=1` (transparent background, no buttons)
- **Viewer graph as a dock:** `http://127.0.0.1:4777/?graph=7d` (any span: `90min`, `6h`, `2w`, `3mo`)
- **On stream with viewer counts:** `http://127.0.0.1:4777/?overlay=1&viewers=1`

## Privacy

- Your channel names, viewer history, chat history and notes on people are saved in your computer's app-data folder (`viewer-history/`, `chat-history/`, `activity/`, `stream-info/`, `people-notes.json`), and the transcript if you switch that on (`transcript/`), outside the project folder. ChatGPT through Codex receives the context described above. When you use Ask AI with Claude, only your question and the numbers or messages it looks up are sent to Anthropic. With a local model they go only to the server address you chose.
- The app only listens on `127.0.0.1`, so nothing outside your computer can reach it.
- No tracking or analytics of any kind.

## Building the desktop app

The desktop app lives in `desktop/`. It runs the same server as `npm start` inside [Electron](https://www.electronjs.org) and shows the chat screen in a window.

```sh
cd desktop
npm install
npm start          # try it
npm run dist       # build the installer for this computer into desktop/dist/
```

Pushing a tag like `v0.1.0` builds the Windows, Mac and Linux installers on GitHub and attaches them to a draft release. The tag must match the version in `desktop/package.json`.

**Betas** come from `main`, like everything else; there's no beta branch. Set the version to the coming release plus a beta number (`0.2.0-beta.1`) and push the tag `v0.2.0-beta.1`. Its draft has **Set as a pre-release** ticked; leave it ticked when you publish, and only people on Beta get it. When the features have proven themselves, change them from `new` to `ready` in `src/profiles.ts`, set the version to `0.2.0` and tag `v0.2.0`: everyone gets it, beta testers included.

## Contributing

Bug reports, ideas and code are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md): how to run it, how the code is laid out, and how to send a change. New here? Pick an issue labelled [good first issue](https://github.com/MegaIndian/zerozero.bot/labels/good%20first%20issue). Questions go in [Discussions](https://github.com/MegaIndian/zerozero.bot/discussions). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## How YouTube chat is read

Through the same public chat feed the YouTube website's chat box uses, so no Google project or quota is needed. If YouTube changes its site, the fix goes in `src/youtube.ts`.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).

### Stream-only desktop Voice on Windows

For a dedicated Stream setup, launch the Node server with `ZZB_STREAM_VOICE=1` and `ZZB_LISTENER_EXE` set to the Electron executable. Turn Voice on in Stream. The desktop listener starts with the server. It uses the default microphone only after local OBS reports streaming and a configured Twitch login or YouTube handle confirms a live broadcast. Enable the authenticated OBS WebSocket server in OBS. This mode reads its local configuration for status only. It does not enable OBS controls. Closing OBS, losing confirmation or switching profiles stops listening. Startup and status checks can miss the first words. Saving and retention remain separate settings.
