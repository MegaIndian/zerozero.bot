# Install zerozero.bot with AI

> **Before you download on Windows**
> Download only from the [official GitHub Releases page](https://github.com/MegaIndian/zerozero.bot/releases/latest). If the installer is unsigned, SmartScreen may say "Windows protected your PC" or Windows may show "Unknown publisher". The AI assistant must stop and leave the installer closed for you to review. Stop on any malware alert or checksum error. Never turn off protection.

Paste this into a trusted assistant with local file and terminal access.

```text
Install zerozero.bot for me using https://raw.githubusercontent.com/MegaIndian/zerozero.bot/main/install.md
Check my computer and any existing install first. Show me the plan before changing anything.
Use only verified stable downloads. Stop at security warnings. Help me check the app and set up my channels.
Leave sign-ins, permissions and migration choices to me.
```

## Check first

Work on the streamer's computer as the current user. Check the native OS and CPU, running apps, installed apps and tray, including custom locations. Check for a source server or an existing desktop session at [the local dashboard](http://127.0.0.1:4777/) (use the configured port if different). Never close, replace, downgrade or reset an existing installation. If someone is streaming, defer changes. If the assistant cannot run local commands, walk the streamer through [manual downloads](#manual-downloads).

Explain the version, download source, verification and proposed changes. Get permission before installing or launching software. Never run a remote command directly, disable security checks, approve an OS prompt for the user, or request tokens, cookies or passwords.

## Get the installer helper without a checkout

Use an existing trusted Node.js 22.18+ runtime, including one provided by the assistant. No npm packages are needed. Without Node, go straight to [Windows without Node](#windows-without-node) or [manual downloads](#manual-downloads) for Mac and Linux. A compatible installed desktop app can [run setup itself](#check-setup).

1. Read the full commit SHA from [GitHub's main commit](https://api.github.com/repos/MegaIndian/zerozero.bot/commits/main). Use that same 40-character SHA for both `install.md` and `scripts/install.mjs`. If the instructions changed, review the pinned copy before proceeding.
2. For each file, replace `REV` and `PATH` in `https://api.github.com/repos/MegaIndian/zerozero.bot/contents/PATH?ref=REV`. Require a file with the exact path and base64 encoding. Decode the response's `content` locally into a new empty folder, preserving the paths. Compare `git hash-object --no-filters PATH` to the response's `sha`, or compare the bytes to the same file at `https://raw.githubusercontent.com/MegaIndian/zerozero.bot/REV/PATH`. Stop on any difference or missing file.
3. Read the saved script before running it. Check the release URL, digest and signature checks, launch commands and local probes. Run the commands below from the folder containing `scripts`.

## Windows x64, Mac and Linux

```sh
node scripts/install.mjs --check
```

This reports a running server, an existing default install, or the latest stable asset and SHA-256. A source server can already serve the dashboard. Leave it running. If the port belongs to another program, resolve that conflict with the streamer first.

After approval, run the following once.

```sh
node scripts/install.mjs --install
```

The helper leaves a running app alone. It checks the default Windows folders, both Applications folders on Mac, and ~/Applications and ~/.local/bin on Linux. Review other locations yourself first. If it detects more than one copy, stop and confirm which one to use. The helper never upgrades in place.

**Mac**. The helper checks for Apple silicon even when Node runs under Rosetta. It marks the downloaded disk image for quarantine and requires Gatekeeper approval before mounting it read-only. It checks the app identity, architecture, signature, Gatekeeper assessment and version, copies it into a new `~/Applications/zerozero.bot.app`, then opens the checked copy through macOS. If the image or app is blocked or unsigned, leave it closed and wait for a trusted release. Never remove quarantine. An existing copy must pass the app checks too.

**Linux x86_64**. Use a normal desktop session with AppImage support, FUSE and working unprivileged user namespaces. The helper copies the verified AppImage to a new versioned file in `~/Applications`, checks the copy and gives only its owner permission to run it. It opens an existing AppImage only if it matches the current stable digest. If it differs, keep it and verify its own release separately. Stop if the desktop blocks launch or the sandbox cannot start. Never run as root or weaken system policy. Check for `secret-tool` and an unlocked keyring before connecting accounts.

**Windows x64**. The helper checks the signature before opening an existing copy. For a fresh install it selects the official x64 executable, checks the size and SHA-256, marks it as an Internet download and requires valid Windows Authenticode before opening the installer. It waits for the desktop app and checks the version. A repeat run leaves a running copy alone. To check only the release file without inspecting or launching local apps, use `--verify-download`.

**If Windows reports NotSigned, stop.** Some stable releases, including v0.1.2, are unsigned. Follow the [unsigned release handoff](#unsigned-release-handoff). A successful hash check alone does not prove who published the file. If startup times out, check the tray and port before retrying. Never start a second server to make verification pass.

All platforms check the dashboard and desktop version after launch. To verify a specific running version independently, run `node scripts/install.mjs --verify 1.2.3` with the expected version. Use the default port or set `PORT` for the helper to match the configured app. If a copy failed to start, leave it in place and inspect it before retrying. A failed copy may need manual review. The helper cleans up its temporary download only.

## Upgrades

Run `node scripts/install.mjs --check-upgrade` with the intended stable desktop open. This compares versions and reports the matching release without downloading or restarting. Keep a newer or beta copy in place. If a newer stable release is available, review the changelog, back up settings privately and get permission for the upgrade while off stream. Use `--verify-download` to check the release before continuing. This checks the file, not the installed app.

On Windows and Linux, let the streamer review the app's Stable update and choose when to restart. On Mac, verify the new disk image and app as above. Let the streamer quit the old app and move it aside before copying into an empty destination. Never merge app bundles, overwrite another installation or remove the old copy for the streamer. If updating fails, preserve the backup and report the last verified version. After restart use `--verify` with the new version and repeat doctor with its own helper.

## Windows without Node

On a fresh Windows x64 computer, use the preflight above and the built-in PowerShell commands below. No Git, npm or script download is required. If a trusted copy is already running, skip downloading and [check setup](#check-setup).

First, look up the stable installer. These commands only read release information.

```powershell
$ErrorActionPreference = 'Stop'
$release = Invoke-RestMethod 'https://api.github.com/repos/MegaIndian/zerozero.bot/releases/latest'
$tag = $release.tag_name
if ($release.draft -ne $false -or $release.prerelease -ne $false -or $tag -cnotmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Check the stable release' }
$prefix = 'zerozero.bot-' + $tag.Substring(1) + '-'
$assets = @($release.assets | Where-Object { $_.name -cin @(($prefix + 'win-x64.exe'), ($prefix + 'Windows-x64.exe')) })
if ($assets.Count -ne 1) { throw 'Expected one Windows x64 installer' }
$asset = $assets[0]
$url = "https://github.com/MegaIndian/zerozero.bot/releases/download/$tag/" + $asset.name
if ($asset.browser_download_url -cne $url -or $asset.size -le 0 -or $asset.digest -cnotmatch '^sha256:[0-9a-f]{64}$') { throw 'Missing or unexpected release details' }
$asset | Format-List name, size, digest, browser_download_url
```

Show the result and ask before downloading. Use the browser to save that exact file without opening it. In the same PowerShell window, paste its full path without quotes when prompted.

```powershell
$file = Read-Host 'Downloaded installer path'
$item = Get-Item -LiteralPath $file
if ($item.Name -cne $asset.name -or $item.Length -ne $asset.size) { throw 'Wrong file or size' }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash
if ("sha256:$hash" -ne $asset.digest) { throw 'SHA-256 mismatch' }
$sig = Get-AuthenticodeSignature -LiteralPath $file
$sig | Select-Object Status, @{Name='Publisher'; Expression={$_.SignerCertificate.Subject}} | Format-List
if ($sig.Status -ne 'Valid') { throw 'Stop. Do not open this file.' }
```

Only after a valid signature, a publisher the streamer trusts and explicit approval, let the streamer open the installer from Downloads. Stop on any warning. Verify the running version as described under Manual downloads.

## Unsigned release handoff

For `NotSigned`, give the streamer the [official release page](https://github.com/MegaIndian/zerozero.bot/releases/latest), exact tag, filename, SHA-256 result and signature status. Say "Windows could not verify the publisher. I did not run the installer. Leave it closed and wait for a signed release." The helper removes its temporary download. A browser download stays where the streamer saved it. Never remove the Internet marking, override a warning or disable protection. If the streamer already has a trusted working copy, offer to check that version instead. Resume after they confirm a trusted installation is running.

## Manual downloads

Use the [latest stable release](https://github.com/MegaIndian/zerozero.bot/releases/latest) and its [GitHub metadata](https://api.github.com/repos/MegaIndian/zerozero.bot/releases/latest). Require a published, non-prerelease tag like `v1.2.3`. Choose exactly one asset named `zerozero.bot-1.2.3-` followed by the suffix below, using the actual version. Download via the asset's `browser_download_url` under `https://github.com/MegaIndian/zerozero.bot/releases/download/<tag>/`. Keep the browser's security markings.

Compare the byte count with `size` and the full SHA-256 with the hex after `sha256:` in that asset's `digest`. Stop if missing or different. Keep all OS protections enabled.

| System | File suffix | Verification and next step |
| --- | --- | --- |
| Windows x64 | `win-x64.exe` or `Windows-x64.exe` | Use `Get-FileHash -Algorithm SHA256 -LiteralPath $file` and `Get-AuthenticodeSignature -LiteralPath $file` with the downloaded path in `$file`. Require Valid and a trusted publisher before opening. |
| Apple silicon / Intel Mac | `mac-arm64.dmg` / `mac-x64.dmg` | Use `shasum -a 256 "$file"`. Require `spctl --assess --type open --context context:primary-signature "$file"` to succeed. Open the image, drag the app into an empty location in Applications and open it only if Gatekeeper permits it. |
| Linux x86_64 | `linux-x86_64.AppImage` | Use `sha256sum "$file"`. After approval, use `chmod u+x "$file"` and open it from the file manager. Unlock the desktop keyring and check for `secret-tool` before saving sign-ins. |

Stop on other architectures or security warnings. Confirm that the dashboard loads and that `GET /api/update` on the same loopback port reports `desktop: true` and the expected `current` version for a desktop install. A page alone cannot confirm the installed version.

## Check setup

On versions that include it, let the streamer use the [first-run migration wizard](docs/migration.md) to review what to import or start fresh. Never import data automatically. Check the intended profile after migration.

Use the **running version's revision** for setup. For a desktop version such as `1.2.3`, resolve `v1.2.3` through `https://api.github.com/repos/MegaIndian/zerozero.bot/commits/v1.2.3` and use that full SHA as `REV`. For a source server use its actual checkout and matching files. Read [the setup guide](docs/ai-setup.md) at that revision using the file steps above with `docs/ai-setup.md`. Do not mix a newer main helper with an older app.

If you have Node and the reviewed installer script, `node scripts/install.mjs --helper` prints the default installation's executable, argument list and child environment as local JSON. Compare that location with the trusted running app first. Keep paths private and pass arguments separately. Discovery checks for the unpacked helper on Windows and Mac. On Linux it reports the launcher command only. Confirm support with the versioned help output and doctor. Discovery alone cannot prove trust or compatibility.

**Without Node on Mac**, use the full path of the verified running app. For a system-wide copy, use `/Applications/zerozero.bot.app` instead. In a separate shell run

```sh
app="$HOME/Applications/zerozero.bot.app"
exe="$app/Contents/MacOS/zerozero.bot"
cli="$app/Contents/Resources/app.asar.unpacked/build/server/zerozero.mjs"
test -x "$exe" && test -f "$cli" || exit 1
zzb() { ELECTRON_RUN_AS_NODE=1 "$exe" "$cli" "$@"; }
zzb --help && zzb doctor --json
```

**Without Node on Linux**, set `image` to the exact verified AppImage that is running. The launcher finds the helper inside its own mount each time. Never guess a temporary mount path. Replace the example version below.

```sh
image="$HOME/Applications/zerozero.bot-1.2.3-linux-x86_64.AppImage"
test -x "$image" || exit 1
zzb() { ELECTRON_RUN_AS_NODE=1 "$image" --zerozero-cli "$@"; }
zzb --help && zzb doctor --json
```

On either system, require the matching version in the help output and a successful doctor result before using `zzb` in place of `node scripts/zerozero.mjs` in the setup guide. Pass `--port` for a custom port. Quote triggers like `'!welcome'` in interactive shells. Confirm the exact profile, channels and command edits, then use status or commands to read back the result. Keep new commands disabled until approved.

**Without Node on Windows**, use the trusted installed app's own runtime. Set `$exe` to the verified full path of the running desktop executable. Check that the helper exists. Run this in a separate PowerShell session, capturing stdout and exit status. The environment change applies only to this session and its children.

```powershell
$cli = Join-Path (Split-Path -Parent $exe) 'resources\app.asar.unpacked\build\server\zerozero.mjs'
if (!(Test-Path -LiteralPath $cli -PathType Leaf)) { throw 'No bundled setup helper' }
$previous = $env:ELECTRON_RUN_AS_NODE
try {
  $env:ELECTRON_RUN_AS_NODE = '1'
  & $exe $cli doctor --json | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Check compatibility before continuing' }
  & $exe $cli setup --help | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Setup helper unavailable' }
} finally {
  $env:ELECTRON_RUN_AS_NODE = $previous
}
```

For subsequent approved commands, substitute `& $exe $cli` for `node scripts/zerozero.mjs` inside the same temporary environment. Never set this variable globally.

**With Node**, save and review `scripts/zerozero.mjs` from the same revision as the setup guide. From that folder run

```sh
node scripts/zerozero.mjs doctor --json
node scripts/zerozero.mjs setup --help
```

If the guide, helper or setup API is missing, or doctor fails, report that setup is unverified. Older releases such as v0.1.2 lack AI setup. Keep the working app, use its Channels screen manually or wait for a compatible stable update. Do not switch to a beta, change local settings files or guess API calls.

If doctor succeeds, confirm the active profile and proposed channel changes with the streamer. Follow the matching guide, leaving sign-ins, access switches and OBS connections to them. Repeat doctor to verify the result. Report the version, what was verified and any remaining manual steps without sharing private output.
