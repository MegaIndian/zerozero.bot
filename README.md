# zerozero.bot · Twitch and YouTube multichat for OBS

[**Download free**](https://github.com/MegaIndian/zerozero.bot/releases/latest) · [Website](https://megaindian.github.io/zerozero.bot/) · [OBS setup](https://megaindian.github.io/zerozero.bot/guides.html) · [Compare bots](https://megaindian.github.io/zerozero.bot/#compare) · [Reviews and feedback](https://megaindian.github.io/zerozero.bot/reviews.html)

zerozero.bot is a free, open-source desktop app for Twitch and YouTube streamers. Read both chats in one window, moderate messages, and control OBS without switching away from your stream.

Save a different setup for each show. Try new commands and layouts in the **Test** profile before you go live. Your settings, chat history, and private notes stay on your computer.

## Key features

- **Chat and moderation** — Follow both chats, manage timeouts, and keep private notes on viewers.
- **Viewer list** — Search Twitch chat participants, label bot accounts, or hide them from the list.
- **Channel Points** — Create custom rewards and adjust their cost automatically as demand changes.
- **Audience interaction** — Run polls, predictions, chat commands, timers, and on-screen counters.
- **OBS controls** — Switch scenes, mute sources, and show alerts and chat overlays.
- **Voice and AI** — Trigger actions by voice, read messages aloud, or ask questions about past streams.

## See it in action

With a deaths counter set up, a moderator can type `!deaths add 3` to update the score in OBS. Choose who can change the count and try it in the Test profile first.

<details>
<summary>See the People editor for custom moderation buttons</summary>

![Example moderation button with notes, a rules reply and a timeout](docs/people/after.png)

</details>

## Installation

1. Open [GitHub Releases](https://github.com/MegaIndian/zerozero.bot/releases). Choose **Latest** for the stable version or **Pre-release** for the newest features.
2. Under **Assets**, download the file for your computer.
   - **Windows** — Run the `.exe` installer. The app is unsigned, so SmartScreen may show a warning. Verify the download source before continuing.
   - **macOS** — Choose the `arm64.dmg` for Apple silicon or `x64.dmg` for Intel. Open it and drag zerozero.bot into Applications.
   - **Linux** — Make the `.AppImage` executable and run it. Install `libsecret-tools` on Debian or Ubuntu and unlock your keyring to save sign-ins.
3. Open **Channels** and add your channel. In the beta, use **Twitch permissions** to approve the features you want together.

[Full guide](GUIDE.md) · [Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/MegaIndian/zerozero.bot/issues/new/choose) · [License](LICENSE)
