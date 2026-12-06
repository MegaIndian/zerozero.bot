# The Google (YouTube) project, and why its keys are not in this repo

zerozero.bot reads YouTube chat and viewer counts **without** any Google sign-in.
Only things that change your channel need the official YouTube API and a Google sign-in:
changing the stream title and running polls (and later: sending chat, and so on).

## How it works for users

Like Streamer.bot and other bots, the app has **one** Google Cloud project. Users just
click **Connect YouTube** and sign in with Google. Nobody has to make their own project.

## The open-source catch

Google treats a desktop app's "client secret" as not really secret: anyone who has the
client ID and secret can make requests as the app. Every request, from anyone, counts
against **one shared YouTube quota** (10,000 units a day by default) for all users.
If the keys were in this public repo, anyone could copy them and use up everyone's quota,
or get the project flagged.

So the rules are:

1. **The project's Google client ID and secret are never committed.** Not in code, docs,
   tests, issues, screenshots or CI logs. The privacy guard blocks anything that looks like
   a Google OAuth client ID (`…apps.googleusercontent.com`) or secret (`GOCSPX-…`).
2. The app reads them at run time from, in order:
   - `ZZB_GOOGLE_CLIENT_ID` and `ZZB_GOOGLE_CLIENT_SECRET` environment variables, or
   - `google-client.json` in the app-data folder (outside the repo; the JSON file Google
     Cloud lets you download works as-is).
3. Official release builds get them added at build time from a private GitHub Actions
   secret. Anything shipped inside a downloadable app can still be dug out by a determined
   person, so this keeps the keys out of the repo and out of forks, not out of reach
   forever. If they leak or get abused: create a new client in Google Cloud, delete the
   old one, and update the CI secret.
4. **Forks and people running from source use their own Google project.** Without one,
   YouTube titles and polls show "not set up in this copy of the app"; everything else
   still works.

## Making your own Google project (forks, developers)

1. In Google Cloud, create a project and enable **YouTube Data API v3**.
2. Google Auth Platform → Branding: app name, support email. Audience: External,
   Testing, and add your own Google account as a test user.
3. Data Access: add the scope `https://www.googleapis.com/auth/youtube.force-ssl`.
4. Clients → Create client → **Desktop app**. Download the JSON.
5. Save it as `google-client.json` in the app-data folder:
   - Windows: `%APPDATA%\ZeroZeroBot\`
   - macOS: `~/Library/Application Support/ZeroZeroBot/`
   - Linux: `~/.config/ZeroZeroBot/`
6. Restart the app and use **Stream → Connect YouTube**.

While a project is in **Testing**, Google ends each sign-in after 7 days and only test
users can sign in. Going to **In production** needs Google's review of the scope (a
privacy policy, a homepage and a short demo video), and a bigger daily quota needs
YouTube's own compliance review.
