// Finding and installing new versions of the desktop app. main.mjs owns the
// window and tray; this file has no Electron in it, so test/updates.test.ts can run it.
//
// Windows and Linux AppImages: new versions download in the background from GitHub
// Releases and install when the app quits (never in the middle of a stream).
// Mac: the app isn't signed, so macOS won't let it replace itself; installing
// opens the .dmg download instead. Other Linux builds offer the AppImage.
//
// Two channels, picked at the bottom of the sidebar:
//   stable  the newest normal release. Coming from a beta, that can be an older
//           version; it goes back to it.
//   beta    the newest release of any kind, so a beta tester also gets the
//           finished version once it is out.
// The only thing sent is the request for the list of releases; nothing about the
// user, their channels or their computer.
const OWNER = 'MegaIndian';
const REPO = 'zerozero.bot';
export const RELEASES = `https://github.com/${OWNER}/${REPO}/releases/latest`;
const API = `https://api.github.com/repos/${OWNER}/${REPO}/releases`;

// 1.2.3 or 1.2.3-beta.4, with or without a v. Anything else isn't one of our versions.
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export const isBeta = (version) => Boolean(VERSION.exec(version)?.[4]);

/** Above 0 when a is newer than b, below 0 when older. 0.2.0-beta.2 < 0.2.0-beta.10 < 0.2.0. */
export function compareVersions(a, b) {
  const [pa, pb] = [VERSION.exec(a), VERSION.exec(b)];
  if (!pa || !pb) throw new Error(`Not a version: ${pa ? b : a}`);
  for (let i = 1; i <= 3; i++) if (pa[i] !== pb[i]) return Number(pa[i]) - Number(pb[i]);
  if (!pa[4] || !pb[4]) return (pa[4] ? 0 : 1) - (pb[4] ? 0 : 1); // the finished version beats its betas
  const [xs, ys] = [pa[4].split('.'), pb[4].split('.')];
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    if (xs[i] === ys[i]) continue;
    if (xs[i] === undefined) return -1;
    if (ys[i] === undefined) return 1;
    const [nx, ny] = [/^\d+$/.test(xs[i]), /^\d+$/.test(ys[i])];
    if (nx && ny) return Number(xs[i]) - Number(ys[i]);
    if (nx !== ny) return nx ? -1 : 1;
    return xs[i] < ys[i] ? -1 : 1;
  }
  return 0;
}

/** The newest release (betas included) that has the file this computer needs. */
export function newestRelease(releases, hasFile) {
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    if (r?.draft || !VERSION.test(r?.tag_name ?? '')) continue;
    if (!(r.assets ?? []).some((a) => hasFile(a.name ?? ''))) continue;
    if (!best || compareVersions(r.tag_name, best.tag_name) > 0) best = r;
  }
  return best;
}

// electron-updater throws these when GitHub has no published release yet, e.g.
// while the newest release is still a draft (its files aren't public, so
// latest.yml is a 404). There's nothing newer, so say so rather than an error.
const NO_RELEASE_CODES = new Set(['ERR_UPDATER_NO_PUBLISHED_VERSIONS', 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND']);

/**
 * current       this app's version
 * packaged      false when run with `npm start` in desktop/: never looks for updates
 * savedChannel  what was picked before, if anything
 * saveChannel   keeps the pick for next time
 * loadUpdater   gives electron-updater's autoUpdater (Windows and Linux)
 * testFeed      testing only: a folder of release files to use instead of GitHub
 * onChange      called whenever status() would say something new
 */
export function createUpdates({
  current, packaged, savedChannel, saveChannel, loadUpdater, openLink, testFeed,
  platform = process.platform, arch = process.arch, appImage = process.env.APPIMAGE, fetch = globalThis.fetch, onChange = () => {},
}) {
  let channel = savedChannel;
  if (!['stable', 'beta'].includes(channel)) {
    // Someone who installed a beta by hand wants the next beta too. Saved, so they
    // are still on Beta after it updates to a finished version.
    channel = isBeta(current) ? 'beta' : 'stable';
    if (channel === 'beta') {
      try { saveChannel(channel); } catch { /* decided again next time */ }
    }
  }
  let update = { state: 'idle' }; // idle | checking | none | downloading | available | ready | error
  let updater = null;
  let checking = null; // the check under way
  let download = null; // the background download under way: { cancel, done }

  function set(next) {
    update = next;
    onChange();
  }
  function setError(err) {
    if (NO_RELEASE_CODES.has(err?.code)) set({ state: 'none' });
    else set({ state: 'error', detail: err?.message });
  }

  async function github(path) {
    const res = await fetch(API + path, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'zerozero.bot-updater' },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  }
  const newestBeta = async (hasFile) => newestRelease(await github('?per_page=50'), hasFile);

  // Should this computer move to that version? On stable: never to a beta (even one
  // published as a normal release by mistake), and back from a beta to the release.
  function wanted(version) {
    if (channel === 'stable' && isBeta(version)) return false;
    const diff = compareVersions(version, current);
    return diff > 0 || (diff < 0 && channel === 'stable' && isBeta(current));
  }

  async function checkDownload() {
    const suffix = platform === 'darwin' ? '-mac-' + arch + '.dmg' : '-linux-' + arch + '.AppImage';
    const matches = name => name.endsWith(suffix) ||
      (platform === 'linux' && arch === 'x64' && name.endsWith('-linux-x86_64.AppImage'));
    const release = channel === 'beta' ? await newestBeta(matches) : await github('/latest');
    const asset = release?.assets?.find(a => matches(a.name ?? ''));
    if (!asset || !VERSION.test(release.tag_name) || !wanted(release.tag_name)) return set({ state: 'none' });
    set({ state: 'available', version: release.tag_name.replace(/^v/, ''), url: asset.browser_download_url || release.html_url });
  }

  async function prepareUpdater() {
    updater = await loadUpdater();
    updater.autoDownload = true;
    updater.allowPrerelease = false; // betas are picked by newestBeta(), not by the updater
    const supported = updater.isUpdateSupported;
    updater.isUpdateSupported = (info) => wanted(info.version) && supported(info);
    updater.on('update-available', (i) => set({ state: 'downloading', version: i.version, percent: 0 }));
    updater.on('download-progress', (p) => {
      const percent = Math.floor(p.percent);
      if (update.state === 'downloading' && percent !== update.percent) set({ ...update, percent });
    });
    updater.on('update-not-available', () => set({ state: 'none' }));
    updater.on('update-downloaded', (i) => {
      updater.autoInstallOnAppQuit = true;
      set({ state: 'ready', version: i.version });
    });
    updater.on('error', setError);
  }

  async function checkUpdater() {
    if (!updater) await prepareUpdater();
    updater.allowDowngrade = channel === 'stable' && isBeta(current);
    if (testFeed) {
      updater.setFeedURL({ provider: 'generic', url: testFeed });
    } else if (channel === 'beta') {
      const suffix = arch === 'x64' ? '' : '-' + arch;
      const file = platform === 'linux' ? 'latest-linux' + suffix + '.yml' : 'latest.yml';
      const release = await newestBeta((name) => name === file);
      if (!release) return set({ state: 'none' });
      // GitHub's file store doesn't do several ranges in one request.
      updater.setFeedURL({
        provider: 'generic',
        url: `https://github.com/${OWNER}/${REPO}/releases/download/${release.tag_name}/`,
        useMultipleRangeRequest: false,
      });
    } else {
      updater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO });
    }
    const result = await updater.checkForUpdates();
    // Nothing at all: this copy can't update itself (on Linux, not run as the AppImage).
    if (!result) throw new Error('This copy of the app can\'t update itself.');
    if (!result?.downloadPromise) return;
    const mine = { cancel: () => result.cancellationToken?.cancel() };
    // A failed download is reported by the 'error' event; a cancelled one is ours.
    mine.done = result.downloadPromise.catch(() => {}).then(() => { if (download === mine) download = null; });
    download = mine;
  }

  async function check() {
    if (!packaged) return;
    if (checking) return checking;
    if (['downloading', 'ready'].includes(update.state)) return; // already on it
    set({ state: 'checking' });
    const manual = platform === 'darwin' || (platform === 'linux' && !appImage && !testFeed);
    checking = (manual ? checkDownload() : checkUpdater()).catch(setError);
    try {
      await checking;
    } finally {
      checking = null;
    }
  }

  // Drops whatever the other channel had found or downloaded, then looks again.
  // Nothing restarts. Picks are handled one at a time, so quick clicks can't overlap.
  let switching = Promise.resolve();
  function setChannel(next) {
    if (!['stable', 'beta'].includes(next)) return Promise.reject(new Error('Pick stable or beta.'));
    const turn = switching.then(async () => {
      if (next === channel) return;
      await saveChannel(next);
      channel = next;
      await checking;
      download?.cancel();
      await download?.done;
      // A version already downloaded for the other channel must not install on quit.
      if (updater) updater.autoInstallOnAppQuit = false;
      set({ state: 'idle' });
      await check();
    });
    switching = turn.catch(() => {});
    return turn;
  }

  // Restart into a downloaded version (Windows, Linux), open the new .dmg (Mac),
  // or check now if nothing is waiting. True when the app is about to quit.
  function install() {
    if (update.state === 'ready' && updater) {
      setImmediate(() => updater.quitAndInstall(false, true)); // silent install, reopen after
      return true;
    }
    if (update.state === 'available') openLink(update.url || RELEASES);
    else check();
    return false;
  }

  return {
    check,
    install,
    setChannel,
    status: () => ({
      current,
      channel,
      state: packaged ? update.state : 'unpackaged',
      version: update.version,
      older: Boolean(update.version) && compareVersions(update.version, current) < 0,
      percent: update.percent,
      detail: update.detail,
      platform,
    }),
  };
}
