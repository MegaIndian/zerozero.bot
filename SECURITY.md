# Security

zerozero.bot handles Twitch and YouTube sign-ins and runs a local web server, so security reports matter.

## Reporting a problem

Please **don't open a public issue**. Use **Report a vulnerability** on the [Security tab](https://github.com/MegaIndian/zerozero.bot/security/advisories/new) instead, which only the maintainer can see. Say what you found, how to reproduce it, and which version (shown under **Check for updates** at the bottom of the sidebar, or the commit if you run from source).

You'll get a reply within a week. Once it's fixed, the release notes credit you unless you'd rather not be named.

## What counts

Anything that lets someone other than the streamer:

- reach the app's server or its Stream Deck links from another computer or from a web page,
- read sign-ins, keys or tokens,
- change settings, control OBS or post in chat through `!ask`, chat commands or the overlay,
- or run code on the streamer's computer.

## Supported versions

Only the latest release gets fixes. The app updates itself, so that's what almost everyone runs.
