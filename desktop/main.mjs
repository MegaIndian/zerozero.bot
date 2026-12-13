// zerozero.bot desktop app.
// Runs the same local server as `npm start` (so OBS docks and overlays at
// http://127.0.0.1:4777 keep working) and shows the chat screen in its own
// window instead of a browser tab. Closing the window keeps the bot running in
// the tray / menu bar; Quit from there stops it.
import { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4777;
const BASE = `http://${HOST}:${PORT}`;
const ICONS = fileURLToPath(new URL('./build/icons/', import.meta.url));
const PRELOAD = fileURLToPath(new URL('./preload.cjs', import.meta.url));

let win = null;
let tray = null;
let quitting = false;
let outsideBot = false; // the bot was already running when the app opened

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(start);
}

// What is on the port? 'ours' (zerozero.bot, e.g. `npm start` is running),
// 'other' (some other program) or 'free'.
function probePort() {
  return new Promise((resolve) => {
    const req = request({ host: HOST, port: PORT, path: '/', timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 4096) body += d; });
      res.on('end', () => resolve(/<title>zerozero\.bot/i.test(body) ? 'ours' : 'other'));
    });
    req.on('error', () => resolve('free'));
    req.on('timeout', () => { req.destroy(); resolve('other'); });
    req.end();
  });
}

function waitForServer(ms = 15000) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if ((await probePort()) === 'ours') return resolve();
      if (Date.now() > until) return reject(new Error(`The bot did not start on ${BASE}.`));
      setTimeout(tick, 200);
    };
    tick();
  });
}

async function start() {
  if (process.platform === 'darwin') app.dock?.setIcon(nativeImage.createFromPath(ICONS + 'icon.png'));

  const port = await probePort();
  if (port === 'other') {
    dialog.showErrorBox(
      'zerozero.bot can\'t start',
      `Another program is using port ${PORT}, which zerozero.bot and your OBS links need.\n\n` +
        'Close that program and open zerozero.bot again.',
    );
    app.exit(1);
    return;
  }
  outsideBot = port === 'ours';
  if (port === 'free') {
    // AI apps start this file themselves, so it must sit outside the app archive.
    process.env.ZZB_MCP_SCRIPT = fileURLToPath(new URL('./build/server/mcp-stdio.mjs', import.meta.url)).replace(
      'app.asar',
      'app.asar.unpacked',
    );
    process.argv.push('--no-open'); // the app has its own window; don't open a browser tab
    // The chat screen's Update button talks to this through the server (/api/update).
    globalThis.__zzbUpdate = updateHook;
    await import('./build/server/server.mjs');
  }
  // The same thing straight from the window, for when the bot was already
  // running and its server has no hook. Only our own pages may ask.
  ipcMain.handle('zzb-update', async (event, action) => {
    if (!isOurs(event.senderFrame?.url)) throw new Error('Not allowed.');
    if (action === 'check') await updateHook.check();
    else if (action === 'install') updateHook.install();
    return updateHook.status();
  });
  await waitForServer();

  makeTray();
  startUpdateChecks();
  // Started with the computer: stay in the tray until clicked.
  const atLogin = process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden;
  if (!atLogin) showWindow();
  app.on('activate', showWindow); // macOS: click the dock icon
}

function isOurs(link) {
  try {
    const u = new URL(link);
    return u.origin === BASE;
  } catch {
    return false;
  }
}

function showWindow() {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 420,
    minHeight: 480,
    title: 'zerozero.bot',
    backgroundColor: '#111116',
    autoHideMenuBar: true,
    icon: ICONS + 'icon.png',
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });

  // Links to Twitch, YouTube etc. open in the normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: 'allow' };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isOurs(url)) return;
    event.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  });

  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault(); // keep the bot (and OBS overlays) running
    win.hide();
  });
  win.on('closed', () => { win = null; });

  win.loadURL(BASE);

  // Smoke test (CI and local checks): ZZ_SNAPSHOT=out.png saves the window, then quits.
  if (process.env.ZZ_SNAPSHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(process.env.ZZ_SNAPSHOT, (await win.webContents.capturePage()).toPNG());
      quitting = true;
      app.quit();
    }, 2500));
  }
}

function makeTray() {
  const image =
    process.platform === 'darwin'
      ? nativeImage.createFromPath(ICONS + 'trayTemplate.png')
      : nativeImage.createFromPath(ICONS + 'tray.png');
  if (process.platform === 'darwin') image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip('zerozero.bot');

  const copy = (path) => () => clipboard.writeText(BASE + path);
  const loginItem = () => app.getLoginItemSettings().openAtLogin;
  const build = () =>
    Menu.buildFromTemplate([
      { label: 'Open zerozero.bot', click: showWindow },
      { type: 'separator' },
      { label: 'Copy OBS dock link', click: copy('/') },
      { label: 'Copy OBS overlay link', click: copy('/?overlay=1') },
      { label: 'Copy overlay link with viewer counts', click: copy('/?overlay=1&viewers=1') },
      { type: 'separator' },
      {
        label: 'Start when the computer starts',
        type: 'checkbox',
        checked: loginItem(),
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true, args: ['--hidden'] });
          tray.setContextMenu(build());
        },
      },
      { type: 'separator' },
      ...updateMenuItems(),
      { label: 'Quit zerozero.bot', click: () => { quitting = true; app.quit(); } },
    ]);
  rebuildTray = () => tray.setContextMenu(build());
  tray.setContextMenu(build());
  if (process.platform !== 'darwin') tray.on('click', showWindow);
}

// --- Updates -----------------------------------------------------------------
// Windows and Linux: new versions download in the background from GitHub
// Releases and install when the app quits (never in the middle of a stream);
// the tray offers "Restart to update" once one is ready.
// Mac: the app isn't signed, so macOS won't let it replace itself; the tray
// offers "Download" instead, which opens the release page.
// The only thing sent is the request for the latest release; nothing about the
// user, their channels or their computer.
const RELEASES = 'https://github.com/MegaIndian/zerozero.bot/releases/latest';
const SIX_HOURS = 6 * 60 * 60 * 1000;
let rebuildTray = () => {};
let update = { state: 'idle' }; // idle | checking | none | available | ready | error

// What the chat screen's Update button can see and do.
const updateHook = {
  status: () => ({
    current: app.getVersion(),
    state: app.isPackaged ? update.state : 'unpackaged',
    version: update.version,
    percent: update.percent,
    detail: update.detail,
    platform: process.platform,
    outside: outsideBot,
  }),
  check: () => checkForUpdates(),
  install: installUpdate,
};

function setUpdate(next) {
  update = next;
  rebuildTray();
}

function newer(a, b) {
  const pa = a.replace(/^v/, '').split(/[.-]/).map(Number);
  const pb = b.replace(/^v/, '').split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

// electron-updater throws these when GitHub has no published release yet, e.g.
// while the newest release is still a draft (its files aren't public, so
// latest.yml is a 404). There's nothing newer, so say so rather than an error.
const NO_RELEASE_CODES = new Set(['ERR_UPDATER_NO_PUBLISHED_VERSIONS', 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND']);
function setUpdateError(err) {
  if (NO_RELEASE_CODES.has(err?.code)) setUpdate({ state: 'none' });
  else setUpdate({ state: 'error', detail: err?.message });
}

let updater = null;
async function checkForUpdates(manual = false) {
  if (!app.isPackaged || process.env.ZZ_SNAPSHOT) return;
  if (['checking', 'downloading', 'ready'].includes(update.state)) return; // already on it
  setUpdate({ state: 'checking' });
  try {
    if (process.platform === 'darwin') {
      const res = await fetch('https://api.github.com/repos/MegaIndian/zerozero.bot/releases/latest', {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'zerozero.bot-updater' },
      });
      if (res.status === 404) return setUpdate({ state: 'none' });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const { tag_name: tag, html_url: url, assets = [] } = await res.json();
      // The .dmg for this Mac's chip, so Update downloads it straight away.
      const dmg = assets.find((a) => a.name?.endsWith(`-mac-${process.arch}.dmg`))?.browser_download_url;
      if (tag && newer(tag, app.getVersion())) setUpdate({ state: 'available', version: tag.replace(/^v/, ''), url: dmg || url });
      else setUpdate({ state: 'none' });
    } else {
      if (!updater) {
        ({ autoUpdater: updater } = (await import('electron-updater')).default);
        updater.autoDownload = true;
        updater.autoInstallOnAppQuit = true;
        updater.allowPrerelease = false; // stable releases only
        // Testing only: point at a local folder of release files instead of GitHub.
        if (process.env.ZZB_UPDATE_FEED) updater.setFeedURL({ provider: 'generic', url: process.env.ZZB_UPDATE_FEED });
        updater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }));
        updater.on('download-progress', (p) => {
          const percent = Math.floor(p.percent);
          if (percent !== update.percent) setUpdate({ state: 'downloading', version: update.version, percent });
        });
        updater.on('update-not-available', () => setUpdate({ state: 'none' }));
        updater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }));
        updater.on('error', setUpdateError);
      }
      const result = await updater.checkForUpdates();
      // The background download reports failure through the 'error' event;
      // catch its promise too so it isn't logged as unhandled.
      result?.downloadPromise?.catch(() => {});
    }
  } catch (err) {
    setUpdateError(err);
  }
  if (!manual) return;
  if (update.state === 'none') {
    dialog.showMessageBox({ message: `zerozero.bot ${app.getVersion()} is the newest version.`, buttons: ['OK'] });
  } else if (update.state === 'error') {
    dialog.showMessageBox({
      message: 'Couldn\'t check for updates.',
      detail: `${update.detail || 'No answer from GitHub.'}\n\nYou can always get the newest version from ${RELEASES}`,
      buttons: ['OK'],
    });
  }
}

// The Update button: restart into a downloaded update (Windows, Linux), open
// the new .dmg (Mac), or check now if nothing is waiting.
function installUpdate() {
  if (update.state === 'ready' && updater) {
    quitting = true;
    setImmediate(() => updater.quitAndInstall(false, true)); // silent install, reopen after
  } else if (update.state === 'available') {
    shell.openExternal(update.url || RELEASES);
  } else {
    checkForUpdates();
  }
}

function startUpdateChecks() {
  setTimeout(() => checkForUpdates(), 15000);
  setInterval(() => checkForUpdates(), SIX_HOURS);
}

function updateMenuItems() {
  if (!app.isPackaged) return [];
  const items = [];
  if (update.state === 'ready') {
    items.push({
      label: `Restart to update to ${update.version}`,
      click: installUpdate,
    });
  } else if (update.state === 'available') {
    items.push({ label: `Download zerozero.bot ${update.version}`, click: installUpdate });
  } else if (update.state === 'downloading') {
    items.push({ label: `Downloading update ${update.version}… ${update.percent ?? 0}%`, enabled: false });
  } else if (update.state === 'checking') {
    items.push({ label: 'Checking for updates…', enabled: false });
  } else {
    items.push({ label: 'Check for updates', click: () => checkForUpdates(true) });
  }
  items.push({ label: `Version ${app.getVersion()}`, enabled: false }, { type: 'separator' });
  return items;
}

app.on('before-quit', () => { quitting = true; });
// Closing the window never quits: the tray keeps the bot running.
app.on('window-all-closed', () => {});
