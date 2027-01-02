# Move chat replies to zerozero.bot

On the first visit to a profile with no channels, choose **Start fresh** to open Channels or **Import from another bot** to review an export. Start fresh keeps any saved settings. The desk remembers when you have seen setup in this browser and profile. To return, open **Channels → Setup & import**.

If imports are off, **Turn on imports** enables them for this profile. You can switch them off again under **Profile → Features → Import commands and automations**. Chat commands and Automations have their own switches.

## Bring an export

- In [Streamer.bot](https://docs.streamer.bot/guide/core/import-export), choose **Export**, include the actions and their commands together, then export to a file or copy the export code.
- In [SAMMI](https://sammi.solutions/docs/faq/commands), right-click a deck and choose **Copy Deck**, or right-click a button and choose **Export JSON**.

Choose the file or paste the copied text, then select **Preview import**. The desk reads up to 8 MB of input and 8 MB of unpacked data, with up to 500 entries including linked commands. Split larger projects into smaller exports.

The original app and files stay untouched. The desk reads the export locally and sends only selected conversions to your local bot. It never runs scripts, opens links or imports accounts. Keep exports private and check the preview for personal text or access links.

## Review what will change

| Source | Result |
| --- | --- |
| A single Twitch chat trigger such as `!rules` with one plain chat message | A disabled Twitch command for everyone. The default cooldown is five seconds. A supported Streamer.bot global cooldown carries over. |
| An action or button with no triggers and one plain chat message | A disabled manual automation. Running it prepares a draft for you to review and send. |
| A command or alias already in use, a duplicate in the export or a matching automation name | A conflict. The existing item stays unchanged. |
| A script, OBS control, timer, multi-step action, restricted trigger or unsupported variable | Skipped. Rebuild it manually if needed. |

Check each message, clear any items you want to leave out, then confirm the import. The bot checks the whole selection again and saves it together. If the profile changes or a new conflict appears, preview the export again.

## If an import stops

If a file cannot be saved, the bot restores the previous commands and automations. Check that the profile folder is writable and has free space. If the bot closed during import, restart it to finish recovery before trying again. Keep the profile files and `migration.pending.json` together until recovery finishes.

If you lost the connection, preview the same export in the same profile. A completed import shows up as conflicts. Check those entries before retrying. Renaming an automation or changing a trigger can make it eligible again.

Open **Commands** or **Automations** and review permissions, cooldowns and reply text before switching anything on. Stop the matching action in your old bot first to avoid double replies. You can remove imported entries individually in those same windows.

## Format coverage

This importer handles Streamer.bot SBAE gzip export codes and decoded action JSON, plus SAMMI JSON with a deck wrapper, a button list or a single button. It does not restore a complete profile or reproduce deck layouts. Export formats vary by version.

The [conversion tests](../test/migration.test.ts) use reduced examples with invented text. The field layouts were checked against [Streamer.bot exports](https://github.com/BlackyWhoElse/streamer.bot-actions), a [SAMMI example deck](https://github.com/prodzpod/SAMMI-Extensions/tree/main/Examples) and a [SAMMI deck with chat triggers](https://github.com/SuperRetroHeart/Superfuture-Technlolabs-SAMMI-Deck).
