# Share a saved deck

1. Open **Bot tools → Decks** in the streaming profile. If Decks is hidden, enable it in the profile. To make a deck, check the controls, enter a saved deck name and choose **Save deck**.
2. Pick a saved deck and choose **Share saved deck**. Choose **My iPad** or enter a distinct label for a moderator. The label helps you recognize the session. It does not verify identity or grant special access.
3. Review the checked controls. Manual actions can affect your stream. Leave notifications unchecked unless this person needs moderator messages. Add Twitch review or clip access individually when available. Twitch permissions cannot be saved in a template.
4. Choose 1 (default), 2, 4, 8, 12 or 24 hours, or **No time limit**. The timer starts at pairing. Confirm the risk for 24 hours or no time limit each time you share. Access could continue after the stream. For a separate device, check **Share over the internet** and choose **Create internet invite**. Local invites work only on the bot computer.
5. Copy the full link, including everything after the # sign. Give the eight-digit code separately. For your own iPad, open the link in Safari and use **Show code** on the computer while off stream. Enter it on the tablet and tap **Connect**. Keep the bot open. By default the browser uses a session cookie. Closing a tab may leave access available in that browser. Only check **Remember this device** on a trusted browser. Anyone using that browser with the same link can then use the deck.
6. Repeat for each person or device. Up to 20 pending and paired sessions can coexist. Each link and code pair works once, expires after ten minutes and locks after five wrong attempts. Anyone with both can pair first. Revoke an unexpected pairing immediately.

## Choose controls and approvals

Start with a saved deck or choose a **Role preset**. Choosing a preset replaces the current selection. Only checked permissions count. Even **Owner** gives no access to the bot settings. Edit individual controls to switch a paired preset to **Custom**.

| Preset | Initial selection when available |
| --- | --- |
| Custom | Nothing |
| Owner | Built-in sounds, studio signals and counters |
| Trusted moderator | Built-in sounds, studio signals and moderator notifications |
| Moderator | Studio signals |
| Public audience | Nothing. Choose from built-in sounds and studio signals only. |

Review any manual actions, custom sounds, alert controls or Twitch permissions individually. A saved deck stores controls. Choose approval and expiry for each new invite.

Leave **Ask me before** checked for local approval of manual actions, Twitch moderation and clips, counter changes and alert controls. Uncheck it only if this person should run those controls immediately. Sounds and signals run without approval. For an existing device choose **Edit controls**, adjust the checkbox and choose **Apply permissions**.

Keep the main bot window open and out of private mode. **Review deck requests** shows a count even when Decks is closed. Select it to see the device label, action, any available context and deadline. Review Twitch message text as untrusted input. Choose **Approve** to run the action once or **Deny** to dismiss it. A request expires after one minute or sooner if access ends. Editing permissions or revoking access cancels pending requests. Check **Button history** for the outcome before trying again.

## Reconnect or revoke a trusted device

**Remember this device** saves a persistent cookie for this invite. It does not extend access. **No time limit** controls expiry and does not make the browser remember the invite. Neither option grants extra permissions. The **Trusted moderator** preset is independent of both.

Reopen the original full link in the same browser profile. The controller renews five-minute access automatically while the invite and original tunnel are active. It retries after a network interruption without replaying a press. If cookies are blocked, keep the tab open and request a fresh invite after five minutes. If you clear site data, change browsers or lose the original address, ask for a fresh invite.

On the bot, choose **Refresh** in **Invites and sessions**. Find the named **Trusted device** and choose **Revoke** beside its name. Other invites stay open. On the controller, **Forget this device** revokes that invite when the bot confirms removal. If removal fails, revoke it on the bot. Even **No time limit** ends when you revoke, stop sharing, switch profiles or quit. Internet sessions also end when the tunnel process exits. Restarting does not restore grants.

## Share a public deck

Choose **Public audience** or check **Create a public deck instead of pairing one device**. Enter a title viewers can see and choose only the built-in bell, chime, pop or success sound and studio signals. Custom actions, moderator tools and messages are unavailable. Check the public warning and choose **Create public link**. Access starts immediately. Anyone can use or forward the link without a code. Use **Copy public link** in **Invites and sessions** whenever you need it again. Confirm public access again when editing its controls. Revoke the link to stop everyone using it. All public decks share one press every three seconds.

## Check button history

Open **Bot tools → Decks → Button history** even after sharing ends. Choose **Refresh history** and search for a person, session, button or result. The newest events appear first with local dates and times. Compare session IDs to distinguish repeated labels. Anonymous public events identify the link session only. A started action may still be running. Check its final result before retrying.

Use **Access** to separate anonymous public links from private sessions, including paired internet invites. **From** and **Through** include both selected dates in local time. Search for a device label, event or result. **Older** and **Newer** move through up to 100 events per page.

**Export CSV** and **Export JSON** download every matching page, starting at the newest match. Narrow the date range first for large exports. CSV uses UTC timestamps and protects spreadsheet cells that could run as formulas. JSON keeps timestamps in milliseconds since the Unix epoch. Keep downloads private. Changing retention does not remove exported copies.

History stays in the owner's profile. Controllers cannot see it. Under **History retention**, set separate periods for private sessions and public links. Both start at 90 days. Choose 7, 30, 90, 180 or 365 days, or **Unlimited**. Unlimited history can grow until disk space runs out. Choose **Save retention**. Export first if needed, as confirming a shorter period permanently removes older events.

Repeated public denials are recorded at most once every three seconds per link. Use non-sensitive labels. Some labels appear as **Private label**. If you see a save warning, recent events may be missing after a restart.

## Manage access during a stream

Choose **Refresh** to check pairing, expiry, activity and relay status. Use **Edit controls → Apply permissions** on the relevant row. The server checks each new press against that session’s current permissions. A visible controller checks for updates every six seconds. An action already running may finish. Removing notifications clears the session’s message history.

**Revoke** ends one invite or session. **Stop all sharing** ends every session and closes the controller. Switching profiles, disabling Decks or exiting the bot also ends sharing. Changing a saved deck does not change active grants. If a tab loses its session, revoke that entry and make a fresh invite.

## Internet setup

Install cloudflared on the bot computer and restart the bot. Set ZZB_CLOUDFLARED to the executable path to override automatic discovery. On Windows the bot also checks %LOCALAPPDATA%\zerozero.bot\tools\cloudflared.exe before trying PATH. A file being present does not guarantee connectivity.

The first internet invite starts a temporary Cloudflare Quick Tunnel to a separate controller on a random loopback port. Never tunnel the main bot port or forward it through your router. Cloudflare handles controller traffic. Treat this temporary service as a testing option and plan for interruptions. The last internet grant ending closes the tunnel. If cloudflared exits, create fresh internet invites. Local sessions can continue independently.
