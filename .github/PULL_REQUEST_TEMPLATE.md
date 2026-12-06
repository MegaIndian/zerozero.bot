> [!TIP]
> **Help us review and merge your PR faster.**
>
> - **Title:** start with a type: `feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `chore:` or `security:`. Example: `fix: YouTube timeouts fail after a reconnect`. The title becomes the line in the release notes.
> - **New feature?** It needs an issue a maintainer has approved first (label `approved`).
> - **Keep the boxes.** A check reads them; don't delete any, just tick the ones that apply.
> - Keep the description short and in your own words. Don't paste a raw AI summary.

## Description

**What problem does this solve?**
(1–2 sentences, in streamer words.)

**How did you do it?**
(The approach in brief.)

Linked issue: Closes #

<!-- Only part of the fix? Change "Closes" to "Part of". "Closes", "Fixes" and "Resolves" close the issue when this PR merges. -->

## How to test

1. `npm start` (or `cd desktop && npm start`)
2. Open...
3. Check that...

## PR type

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation

## Checklist

**All PRs:**

- [ ] **[MANDATORY - ALL] Integrity & License**: this is my own work, has no malicious code, and I agree it is released under the [GPL-3.0-or-later license](https://github.com/MegaIndian/zerozero.bot/blob/main/LICENSE).
- [ ] **[MANDATORY - ALL] Privacy guard**: I ran `npm run setup` before committing, so the privacy guard checked these commits.

**New features only:**

- [ ] **[MANDATORY for new feature] Alignment**: there is an issue for this and a maintainer approved it (label `approved`), and the feature is in `FEATURES` in `src/profiles.ts` as `new`.

**Anything you can see (app windows, overlays, the desktop app):**

- [ ] **[MANDATORY for UI changes] Validation proof**: I attached screenshots or a screen recording of it working (before and after for changes). Overlays: shown in OBS or at `/?overlay=1` / `/stage.html`.

## AI assistance

Pick **one**. It tells the maintainer how closely to review; it isn't a judgement on using AI. You're still responsible for what you send.

- [ ] **No AI**: I wrote this without AI tools.
- [ ] **AI, reviewed line by line**: AI wrote part of this. I read and edited every generated line.
- [ ] **AI, tested and partly understood**: AI wrote most of this. I tested it, but only partly understand the code.
- [ ] **AI, tested only**: AI wrote this and I didn't review the code. I tested the behaviour only.

## Validation proof

<details>
<summary>Screenshots or recording</summary>

Drag and drop them here. Changes with nothing to see can paste terminal output instead.

</details>

## Notes for the reviewer

> Optional: trade-offs, places you'd like a close look, open questions.
