// No npm dependencies. Only --install can launch anything.
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream, lstatSync, readdirSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { homedir, machine, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const repo = 'MegaIndian/zerozero.bot';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';

export function selectAsset(release, platform, arch) {
  const tag = release.tag_name;
  if (release.draft !== false || release.prerelease !== false || !/^v\d+\.\d+\.\d+$/.test(tag))
    throw Error('No stable release found. Check GitHub Releases.');
  const suffixes = {
    'win32-x64': ['win-x64.exe', 'Windows-x64.exe'],
    'darwin-arm64': ['mac-arm64.dmg', 'macOS-arm64.dmg'],
    'darwin-x64': ['mac-x64.dmg', 'macOS-x64.dmg'],
    'linux-x64': ['linux-x86_64.AppImage', 'Linux-x86_64.AppImage'],
  }[platform + '-' + arch];
  if (!suffixes) throw Error('No supported build for ' + platform + ' ' + arch);
  const names = suffixes.map(s => 'zerozero.bot-' + tag.slice(1) + '-' + s);
  const matches = release.assets.filter(a => names.includes(a.name));
  if (matches.length !== 1) throw Error('Expected exactly one matching stable installer.');
  const { name, browser_download_url: url, digest, size } = matches[0];
  if (url !== 'https://github.com/' + repo + '/releases/download/' + tag + '/' + name ||
      !/^sha256:[a-f0-9]{64}$/.test(digest) || !Number.isSafeInteger(size) || size <= 0)
    throw Error('Missing or invalid GitHub URL, size or SHA-256. Stop here.');
  return { tag, name, url, digest, size };
}

export async function download(asset, dir, request = fetch) {
  const res = await request(asset.url, { signal: AbortSignal.timeout(300000) });
  if (!res.ok || !res.body) throw Error('Download failed (HTTP ' + res.status + ').');
  const file = join(dir, asset.name);
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(res.body, async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length;
      if (bytes > asset.size) throw Error('Installer exceeds advertised size.');
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
  if (bytes !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest)
    throw Error('Installer size or SHA-256 mismatch. Nothing was launched.');
  return file;
}

// Pass paths as data, never as PowerShell syntax. Use ShellExecute so Windows
// can enforce its normal security checks. Never remove the Internet zone.
function windows(command, file = '') {
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new(); " + command],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ZZB_TARGET: file } }).trim();
}

function installed() {
  return windows(String.raw`
    $paths = @('zerozero-bot-desktop','zerozero.bot') | ForEach-Object {
      Join-Path $env:LOCALAPPDATA "Programs\$_\zerozero.bot.exe"
    }
    $found = @($paths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
    if ($found.Count -gt 1) { throw 'Multiple installations. Open the intended copy manually.' }
    if ($found.Count) { return $found[0] }
    $keys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    if ((Get-Process -Name zerozero.bot -ErrorAction SilentlyContinue) -or
        (Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'zerozero.bot*' })) {
      throw 'Existing installation outside the default folder. Open it manually.'
    }
  `);
}

function signature(file) {
  const status = windows('(Get-AuthenticodeSignature -LiteralPath $env:ZZB_TARGET).Status.ToString()', file);
  if (status !== 'Valid') throw Error('Windows signature: ' + status + '. Stop and wait for a signed build.');
}

function launch(file, installer) {
  if (installer) {
    windows(String.raw`
      $p = Start-Process -FilePath $env:ZZB_TARGET -PassThru
      if (!$p.WaitForExit(180000) -or $p.ExitCode -ne 0) { throw 'Installation did not complete. Check Windows.' }
    `, file);
  } else {
    windows(String.raw`
      if ((Get-Item -LiteralPath $env:ZZB_TARGET).VersionInfo.ProductName -ne 'zerozero.bot') {
        throw 'Unexpected application. Open the app manually.'
      }
      Start-Process -FilePath $env:ZZB_TARGET
    `, file);
  }
}

export function nativeArch(platform, cpu, exec = execFileSync) {
  // An x64 Node under Rosetta reports x86_64 even on Apple silicon.
  if (platform === 'darwin' && ['x86_64', 'x64'].includes(cpu)) {
    const arm = exec('/usr/sbin/sysctl', ['-in', 'hw.optional.arm64'], { encoding: 'utf8' }).trim();
    if (arm === '1') return 'arm64';
  }
  return ({ x86_64: 'x64', aarch64: 'arm64' })[cpu] ?? cpu;
}

export function findInstall(platform, home, system = '/Applications') {
  const user = join(home, 'Applications');
  const found = [];
  for (const dir of platform === 'darwin' ? [user, system] : [user, join(home, '.local', 'bin')]) {
    let entries;
    try { entries = readdirSync(dir); }
    catch (err) { if (err.code === 'ENOENT') continue; throw err; }
    for (const name of entries) {
      if (!(platform === 'darwin' ? /^zerozero\.bot.*\.app$/i : /^zerozero\.bot.*\.AppImage$/i).test(name)) continue;
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (!(platform === 'darwin' ? stat.isDirectory() : stat.isFile()))
        throw Error('Unexpected file or link. Review the installation manually.');
      found.push(path);
    }
  }
  if (found.length > 1) throw Error('Multiple installations. Open the intended copy manually.');
  return found[0];
}

function native(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', timeout: 120000 }).trim();
}

export function verifyMac(app, arch, exec = native) {
  const info = join(app, 'Contents', 'Info.plist');
  const read = key => exec('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, info]);
  if (read('CFBundleIdentifier') !== 'bot.zerozero.desktop' || read('CFBundleExecutable') !== 'zerozero.bot')
    throw Error('Unexpected application. Stop and check the Mac bundle.');
  exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  exec('/usr/sbin/spctl', ['--assess', '--type', 'execute', app]);
  exec('/usr/bin/lipo', [join(app, 'Contents', 'MacOS', 'zerozero.bot'), '-verify_arch', arch === 'x64' ? 'x86_64' : arch]);
  const version = read('CFBundleShortVersionString');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a stable Mac application.');
  return version;
}

async function installMac(file, dir, asset, io) {
  const mount = await mkdtemp(join(tmpdir(), 'zzb-volume-'));
  const dest = join(dir, 'zerozero.bot.app');
  // Keep the mount outside the download tree. Never recursively remove a volume.
  try {
    native('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, file]);
    try {
      const app = join(mount, 'zerozero.bot.app');
      if (!lstatSync(app).isDirectory() || verifyMac(app, io.arch) !== asset.tag.slice(1))
        throw Error('Unexpected application in the disk image.');
      await mkdir(dest, { mode: 0o700 });
      native('/usr/bin/ditto', ['--qtn', app, dest]);
      quarantine(dest);
    } finally {
      native('/usr/bin/hdiutil', ['detach', mount]);
    }
  } finally {
    await rmdir(mount).catch(err => { if (err.code !== 'ENOENT') throw err; });
  }
  return dest;
}

function quarantine(file) {
  if (native('/usr/bin/xattr', [file]).split('\n').includes('com.apple.quarantine')) return;
  const stamp = Math.floor(Date.now() / 1000).toString(16);
  native('/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0001;' + stamp + ';zerozero.bot;', file]);
}

export async function verifyImage(file, asset) {
  const hash = createHash('sha256');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size !== asset.size) throw Error('Unexpected AppImage or size.');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if ('sha256:' + hash.digest('hex') !== asset.digest)
    throw Error('AppImage differs from the stable release. Check the version manually.');
}

export async function installImage(file, dir, asset) {
  const dest = join(dir, asset.name);
  await copyFile(file, dest, constants.COPYFILE_EXCL);
  await verifyImage(dest, asset);
  await chmod(dest, 0o700);
  return dest;
}

async function launchNative(file, io, asset) {
  let expected;
  if (io.platform === 'darwin') {
    expected = verifyMac(file, io.arch);
    if (asset && expected !== asset.tag.slice(1)) throw Error('Unexpected Mac version.');
    if (await io.probe()) throw Error('App appeared before launch. Check again.');
    native('/usr/bin/open', [file]);
  } else {
    asset ??= selectAsset(await io.release(), io.platform, io.arch);
    await verifyImage(file, asset);
    expected = asset.tag.slice(1);
    // Older AppImage launchers relax sandboxing when user namespaces are unavailable.
    native('/usr/bin/unshare', ['-Ur', '/usr/bin/true']);
    if (await io.probe()) throw Error('App appeared before launch. Check again.');
    const child = spawn(file, [], { detached: true, stdio: 'ignore' });
    await once(child, 'spawn');
    child.unref();
  }
  return expected;
}

export async function probe(port) {
  const base = 'http://127.0.0.1:' + port;
  const get = path => fetch(base + path, { redirect: 'error', signal: AbortSignal.timeout(2500) });
  let page;
  try {
    page = await get('/');
    if (page.ok && /<title>zerozero\.bot\b/i.test(await page.text())) {
      const res = await get('/api/update');
      if (res.ok) {
        const status = await res.json();
        if (status.desktop === false) return 'source';
        if (status.desktop === true && /^\d+\.\d+\.\d+[-.\w]*$/.test(status.current)) return status.current;
      }
    }
  } catch (err) {
    if (!page && err.cause?.code === 'ECONNREFUSED') return null;
  }
  throw Error('Cannot verify zerozero.bot on port ' + port + '. Check the app and port before retrying.');
}

// Print arguments as data. Discovery neither executes the helper nor trusts a
// path supplied by the dashboard. AppImages resolve their own temporary mount.
export function helperCommand(platform, file) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  if (!file) throw Error('No default installation. Locate the trusted running copy first.');
  if (platform === 'linux') return { executable: file, args: ['--zerozero-cli'], env };
  const mac = platform === 'darwin';
  const executable = mac ? join(file, 'Contents', 'MacOS', 'zerozero.bot') : file;
  const resources = mac ? join(file, 'Contents', 'Resources') : join(dirname(file), 'resources');
  const helper = join(resources, 'app.asar.unpacked', 'build', 'server', 'zerozero.mjs');
  if (![executable, helper].every(path => lstatSync(path, { throwIfNoEntry: false })?.isFile()))
    throw Error('No bundled setup helper. Check the installed version.');
  return { executable, args: [helper], env };
}

export async function run(args, io) {
  const mode = args[0] ?? '--check';
  if (mode === '--helper' && args.length === 1) {
    if (!['win32', 'darwin', 'linux'].includes(io.platform)) throw Error('Unsupported platform.');
    return io.log(JSON.stringify(helperCommand(io.platform, io.installed())));
  }
  if (mode === '--verify' && args.length === 2 && /^\d+\.\d+\.\d+$/.test(args[1])) {
    if (await io.probe() !== args[1]) throw Error('Expected desktop version ' + args[1] + '. Check the app and port.');
    return io.log('Desktop verified: ' + args[1]);
  }
  if (args.length > 1 || !['--check', '--check-upgrade', '--verify-download', '--install'].includes(mode))
    throw Error('Use --check, --helper, --check-upgrade, --verify VERSION, --verify-download or --install.');
  const { platform, arch, log } = io;
  log(platform + ' ' + arch);
  if (mode !== '--verify-download') {
    const running = await io.probe();
    if (mode === '--check-upgrade') {
      if (!/^\d+\.\d+\.\d+$/.test(running)) throw Error('Open the intended stable desktop app first.');
      const asset = selectAsset(await io.release(), platform, arch);
      const current = running.split('.').map(BigInt);
      const delta = asset.tag.slice(1).split('.').map((n, i) => BigInt(n) - current[i]).find(n => n !== 0n) ?? 0n;
      log('Running ' + running + '. Stable ' + asset.tag + '.');
      if (delta <= 0n) return log('No newer stable version. Keep the running copy.');
      return log(asset.url + '\n' + asset.digest + '\nReview the update with the streamer. Follow install.md before upgrading.');
    }
    if (running) return log(running === 'source' ? 'Source server running. Leave it in place.' : 'Desktop running: ' + running);
  }
  const supported = platform === 'darwin' ? ['arm64', 'x64'].includes(arch)
    : ['win32', 'linux'].includes(platform) && arch === 'x64';
  if (!supported) throw Error('No supported build for ' + platform + ' ' + arch);
  if (mode !== '--verify-download') {
    const existing = io.installed();
    if (existing) {
      log('Existing installation. No download or replacement.');
      if (mode === '--check') return;
      if (platform !== 'win32') return waitForDesktop(io, await io.launchNative(existing, io));
      io.signature(existing);
      io.launch(existing, false);
      return waitForDesktop(io);
    }
  }
  const asset = selectAsset(await io.release(), platform, arch);
  log(asset.url + '\n' + asset.digest);
  if (mode === '--check') return log('No install attempted. Use --install after approval.');
  const dir = await mkdtemp(join(tmpdir(), 'zzb-install-'));
  try {
    const file = await download(asset, dir, io.request);
    log('Size and SHA-256 verified.');
    if (platform !== 'linux') await io.mark(file);
    if (mode === '--install' && (await io.probe() || io.installed()))
      throw Error('App appeared during download. Check again.');
    if (platform !== 'win32') {
      if (platform === 'darwin') io.assess(file);
      if (mode === '--verify-download') return log('Download verified. Nothing launched.');
      const apps = join(io.home, 'Applications');
      await mkdir(apps, { recursive: true, mode: 0o700 });
      if (!lstatSync(apps).isDirectory()) throw Error('Check the Applications folder.');
      const target = await io.installNative(file, apps, asset, io);
      if (await io.probe() || io.installed() !== target) throw Error('Installation changed. Check again.');
      await io.launchNative(target, io, asset);
      return await waitForDesktop(io, asset.tag.slice(1));
    }
    io.signature(file);
    if (mode === '--verify-download') return log('Valid Windows signature. Nothing launched.');
    io.launch(file, true);
    // One-click NSIS normally opens the app. Allow time before trying a shortcut.
    await io.delay(4000);
    if (!await io.probe()) {
      const exe = io.installed();
      if (exe) {
        io.signature(exe);
        io.launch(exe, false);
      }
    }
    return await waitForDesktop(io, asset.tag.slice(1));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function waitForDesktop(io, expected) {
  for (let i = 0; i < 30; i++) {
    const version = await io.probe();
    if (version) {
      if (version === 'source' || (expected && expected !== version))
        throw Error('Unexpected server or version. Check the desktop app.');
      return io.log('Desktop verified: ' + version);
    }
    await io.delay(1000);
  }
  throw Error('Desktop did not respond. Check the tray and open zerozero.bot manually.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4777);
  try {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT.');
    if (process.getuid?.() === 0 && process.argv.includes('--install'))
      throw Error('Run as your desktop user without elevated privileges.');
    await run(process.argv.slice(2), {
      platform: process.platform,
      arch: nativeArch(process.platform, machine()),
      home: homedir(), launchNative,
      installNative: process.platform === 'darwin' ? installMac : installImage,
      assess: file => native('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', file]),
      log: console.log, probe: () => probe(port),
      installed: process.platform === 'win32' ? installed : () => findInstall(process.platform, homedir()),
      launch, signature, delay,
      mark: process.platform === 'darwin' ? quarantine : file => writeFile(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n'),
      async release() {
        const res = await fetch(latest, { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw Error('GitHub release lookup failed (HTTP ' + res.status + ').');
        return res.json();
      },
    });
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
