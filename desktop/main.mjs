// zerozero.bot desktop app.
// Runs the same local server as `npm start` (so OBS docks and overlays at
// http://127.0.0.1:4777 keep working) and shows the chat screen in its own
// window instead of a browser tab. Closing the window keeps the bot running in
// the tray / menu bar; Quit from there stops it.
import { app, BrowserWindow, Menu, Tray, clipboard, dialog, globalShortcut, ipcMain, nativeImage, screen, session, shell } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASES, createUpdates } from './updates.mjs';
import { installWorkspaces } from './workspaces.mjs';
import { externalLinks, installPermissions, loginSettings } from './security.mjs';

const linux = process.platform === 'linux';
const wayland = linux && (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland');
if (wayland) app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4777;
const BASE = `http://${HOST}:${PORT}`;
const ICONS = fileURLToPath(new URL('./build/icons/', import.meta.url));
const PRELOAD = fileURLToPath(new URL('./preload.cjs', import.meta.url));
const WEB_PREFS = { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false };

let win = null;
let workspaceDirectory, workspaceKeys = () => [];
let tray = null;
let quitting = false;
let outsideBot = false; // the bot was already running when the app opened

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('zerozero.bot could not start', 'Check the app files and profile folder, then reopen the app.');
    app.exit(1);
  });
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
  loadPopoutState();
  // Every window, also the ones a page opens: links stay out of the app, and only the app's own
  // pages can use the microphone and the like.
  app.on('web-contents-created', (_event, contents) => guardLinks(contents));
  installPermissions(session.defaultSession, BASE, () => win?.webContents);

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
    process.env.ZZB_MCP_SCRIPT = join(app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') :
      app.getAppPath(), 'build', 'server', 'mcp-stdio.mjs');
    process.argv.push('--no-open'); // the app has its own window; don't open a browser tab
    // The chat screen's Update button talks to this through the server (/api/update).
    globalThis.__zzbUpdate = updateHook;
    globalThis.__zzbLoginBrowser = url => shell.openExternal(url);
    // Beta testers also get the features still marked new (featureOn in src/settings.ts).
    // Read once: switching channels never turns something on in the middle of a stream.
    if (updates.status().channel === 'beta') process.env.ZZB_BETA = '1';
    else delete process.env.ZZB_BETA;
    // OBS hotkeys that work while a game has focus, on Windows, Mac and Linux (src/hotkeys.ts).
    globalThis.zzbGlobalShortcut = globalShortcut;
    // Keys the app keeps for itself, so an OBS hotkey can't take them (and the other way round).
    // Only while it holds one, or you picked one: never used, the key is yours for OBS.
    globalThis.zzbReservedHotkeys = () => [
      ...workspaceKeys(),
      ...(overlayKey.accel || popoutState.overlayHotkey
        ? [{ id: 'game-overlay', combo: overlayCombo(), what: 'Game overlay on and off (Chat pop-out)' }]
        : []),
    ];
    ({ workspaceDirectory } = await import('./build/server/server.mjs'));
  }
  // The same thing straight from the window, for when the bot was already
  // running and its server has no hook. Only our own pages may ask.
  ipcMain.handle('zzb-update', async (event, action, channel) => {
    if (event.sender !== win?.webContents || event.senderFrame !== event.sender.mainFrame ||
        !isOurs(event.senderFrame?.url)) throw new Error('Not allowed.');
    if (action === 'check') await updateHook.check();
    else if (action === 'install') updateHook.install();
    else if (action === 'channel') await updateHook.setChannel(channel);
    return updateHook.status();
  });
  await waitForServer();

  const login = loginSettings(app);
  makeTray(login);
  startUpdateChecks();
  setUpPopouts();
  if (workspaceDirectory) {
    workspaceKeys = installWorkspaces({
      scope: workspaceDirectory, main: () => win, home: BASE + '/', toAccelerator,
      chat: { get: () => popouts.get('chat'), open: opts => openPopout('chat', opts) },
    });
  }
  // Started with the computer: stay in the tray until clicked.
  const atLogin = process.argv.includes('--hidden') || login.hidden;
  if (!atLogin) {
    showWindow();
    reopenPopouts(); // the pop-outs that were open when the app last quit
  }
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

// Only the main window can own the microphone. Let Chromium idle hidden
// windows unless this one is capturing or starting speech recognition.
function watchVoice(contents) {
  contents.ipc.handle('desk:gpu', async event => {
    if (event.senderFrame !== contents.mainFrame || !isOurs(event.senderFrame?.url)) return null;
    const { sampleGpu } = await import('./gpu-metrics.mjs');
    return sampleGpu();
  });
  contents.ipc.handle('desk:metrics', event => {
    if (event.senderFrame !== contents.mainFrame || !isOurs(event.senderFrame?.url)) return null;
    return app.getAppMetrics().map(({ type, cpu, memory }) => ({
      type, cpu: cpu.percentCPUUsage, memory: memory.workingSetSize,
    }));
  });
  let listening = false;
  function setListening(active) {
    if (listening === active) return;
    listening = active;
    contents.setBackgroundThrottling(!active);
  }
  contents.ipc.on('voice:active', (event, active) => {
    if (event.senderFrame !== contents.mainFrame || !isOurs(event.senderFrame?.url) || typeof active !== 'boolean') return;
    setListening(active);
  });
  // Reloading (including profile switches) disposes the old microphone owner.
  contents.on('did-navigate', () => setListening(false));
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
    autoHideMenuBar: !linux,
    icon: ICONS + 'icon.png',
    webPreferences: { ...WEB_PREFS,
      additionalArguments: workspaceDirectory ? ['--zzb-workspaces'] : [] },
  });

  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault(); // keep the bot (and OBS overlays) running
    if (linux) win.minimize();
    else win.hide();
  });
  win.on('closed', () => { win = null; });

  watchVoice(win.webContents);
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

// Links to Twitch, YouTube etc. open in the normal browser, not inside the app.
// Pop out (/?popout=chat) opens a pop-out window of the app's own instead.
const openExternal = externalLinks({
  releases: RELEASES,
  prompt: async options => (await dialog.showMessageBox(options)).response === 1,
  launch: url => shell.openExternal(url),
});
function guardLinks(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (!isOurs(contents.getURL())) return { action: 'deny' };
    const panel = popoutPanel(url);
    if (panel) {
      openPopout(panel);
      return { action: 'deny' };
    }
    if (isOurs(url)) return { action: 'allow', overrideBrowserWindowOptions: {
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    } };
    void openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, legacyUrl) => {
    const url = event.url ?? legacyUrl;
    if (isOurs(url)) return;
    event.preventDefault();
    if (isOurs(contents.getURL())) void openExternal(url);
  });
  contents.on('will-redirect', (event, legacyUrl) => {
    if (!isOurs(event.url ?? legacyUrl)) event.preventDefault();
  });
}

// --- Pop-outs ----------------------------------------------------------------
// Chat and Activity can each open in a window of their own (public/popout.js).
// These are top-level windows with no parent, so minimizing the main window or
// closing it to the tray leaves them where they are. Each remembers its spot,
// size, monitor and "Always on top" in popouts.json, and opens there again;
// the ones open when the app quits come back when it next opens.
const POPOUTS = { chat: { title: 'Chat', width: 420, height: 720 }, activity: { title: 'Activity', width: 900, height: 720 } };
const popouts = new Map(); // panel -> BrowserWindow
// panel -> { bounds, displayId, onTop, open, overlay, opacity }, and overlayHotkey: "Ctrl+Shift+O"
let popoutState = {};
const popoutFile = () => join(app.getPath('userData'), 'popouts.json');

function loadPopoutState() {
  try { popoutState = JSON.parse(readFileSync(popoutFile(), 'utf8')) || {}; } catch { popoutState = {}; }
}

function popoutPanel(link) {
  try {
    const u = new URL(link);
    const panel = u.searchParams.get('popout');
    return u.origin === BASE && Object.hasOwn(POPOUTS, panel) ? panel : null;
  } catch {
    return null;
  }
}

let saveTimer = null;
function savePopoutState(now = false) {
  clearTimeout(saveTimer);
  const write = () => {
    try { writeFileSync(popoutFile(), JSON.stringify(popoutState, null, 2)); } catch { /* next change tries again */ }
  };
  if (now) write();
  else saveTimer = setTimeout(write, 400);
}

function setUpPopouts() {
  const sender = (event) => [...popouts.entries()].find(([, w]) => w.webContents === event.sender);
  const fromUs = (event) => event.sender === win?.webContents || Boolean(sender(event));
  ipcMain.on('popout:close', (event, panel) => { if (fromUs(event)) popouts.get(panel)?.close(); });
  ipcMain.handle('popout:get-on-top', (event) => {
    const found = sender(event);
    return found ? Boolean(popoutState[found[0]]?.onTop) : false;
  });
  ipcMain.on('popout:set-on-top', (event, on) => {
    const found = sender(event);
    if (!found) return;
    const [panel, w] = found;
    popoutState[panel] = { ...popoutState[panel], onTop: Boolean(on) };
    if (!isOverlay(panel)) w.setAlwaysOnTop(Boolean(on));
    savePopoutState();
  });

  // Game overlay (Chat only, see OVERLAY_PANELS).
  ipcMain.handle('popout:get-overlay', (event) => {
    const panel = sender(event)?.[0];
    return {
      available: OVERLAY_PANELS.has(panel),
      on: isOverlay(panel),
      opacity: overlayOpacity(panel),
      hotkey: overlayCombo(),
      hotkeyOk: hotkeyInfo().ok,
      hotkeyNote: overlayKey.note,
    };
  });
  ipcMain.on('popout:set-overlay', (event, on) => {
    const panel = sender(event)?.[0];
    if (OVERLAY_PANELS.has(panel)) setOverlay(panel, Boolean(on));
  });
  ipcMain.on('popout:set-opacity', (event, value) => {
    const panel = sender(event)?.[0];
    if (!OVERLAY_PANELS.has(panel)) return;
    popoutState[panel] = { ...popoutState[panel], opacity: cleanOpacity(value) };
    savePopoutState();
  });
  // Where the overlay's corner control is in the page (CSS px), so overlayHover knows.
  ipcMain.on('popout:control-rect', (event, rect) => {
    const found = sender(event);
    if (!found || !isOverlay(found[0])) return;
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    found[1].zzbControl = { x: n(rect?.x), y: n(rect?.y), width: n(rect?.width), height: n(rect?.height) };
  });
  ipcMain.handle('overlay:get-hotkey', (event) => (fromUs(event) ? hotkeyInfo() : null));
  ipcMain.handle('overlay:set-hotkey', (event, combo) => (fromUs(event) ? setOverlayHotkey(String(combo ?? '')) : null));

  if (overlayUsed()) registerOverlayKey(overlayCombo());
}

function reopenPopouts() {
  for (const panel of Object.keys(POPOUTS)) if (popoutState[panel]?.open) openPopout(panel);
}

// Where to put a pop-out: where it was, on the monitor it was on. A monitor that's
// gone (or smaller now) gets the window moved fully onto the nearest one.
function popoutBounds(panel) {
  const saved = popoutState[panel];
  const def = POPOUTS[panel];
  if (!saved?.bounds) {
    const near = win && !win.isDestroyed() ? win.getBounds() : null;
    const area = (near ? screen.getDisplayMatching(near) : screen.getPrimaryDisplay()).workArea;
    const width = Math.min(def.width, area.width);
    const height = Math.min(def.height, area.height);
    return {
      width,
      height,
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
    };
  }
  const b = saved.bounds;
  const display = screen.getAllDisplays().find((d) => d.id === saved.displayId) ?? screen.getDisplayMatching(b);
  const area = display.workArea;
  const width = Math.min(b.width, area.width);
  const height = Math.min(b.height, area.height);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  return {
    width,
    height,
    x: clamp(b.x, area.x, area.x + area.width - width),
    y: clamp(b.y, area.y, area.y + area.height - height),
  };
}

// opts.bounds: where to put it (else where it was); opts.content: keep the page area there
// instead (a frame added or taken away); opts.inactive: don't take focus from the game.
function openPopout(panel, opts = {}) {
  const open = popouts.get(panel);
  if (open) {
    if (open.isMinimized()) open.restore();
    if (isOverlay(panel) && !wayland) open.showInactive(); // never take the focus away from the game
    else {
      open.show();
      open.focus();
    }
    return;
  }
  const onTop = Boolean(popoutState[panel]?.onTop);
  const overlay = isOverlay(panel);
  const w = new BrowserWindow({
    ...(opts.bounds ?? popoutBounds(panel)),
    minWidth: overlay ? 160 : 280,
    minHeight: overlay ? 120 : 240,
    title: `zerozero.bot · ${POPOUTS[panel].title}`,
    backgroundColor: overlay ? '#00000000' : '#111116',
    autoHideMenuBar: true,
    icon: ICONS + 'icon.png',
    alwaysOnTop: overlay || onTop,
    show: false,
    webPreferences: WEB_PREFS,
    // Game overlay: see-through, no frame or title bar, never takes focus from the game
    // (on Windows that also keeps it off the taskbar; the tray menu and the hotkey reach it).
    ...(overlay ? { transparent: true, frame: false, hasShadow: false, focusable: false, resizable: false } : {}),
  });
  if (opts.content) w.setContentBounds(opts.content);
  if (overlay) {
    // Above full-screen (borderless) games and windows too, and clicks go through to them;
    // forward: the page still sees the mouse move, to know when it's over the corner control.
    if (process.platform === 'darwin') w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setIgnoreMouseEvents(true, linux ? {} : { forward: true });
    // A game that is itself "on top" comes above other on-top windows when it's clicked
    // (Windows has no higher level), so keep going back on top while the overlay is up.
    const keepOnTop = wayland ? null : setInterval(() => {
      if (w.isDestroyed() || !w.isVisible()) return;
      w.moveTop();
    }, 1000);
    // The corner control takes the mouse while the cursor is over it. Watched from here, by
    // where the cursor is: the page's own mouseenter/mouseleave misfire on Windows each time
    // the window starts or stops letting clicks through, and the control flickers.
    const hover = wayland ? null : setInterval(() => overlayHover(w), 60);
    w.on('closed', () => {
      clearInterval(keepOnTop);
      clearInterval(hover);
    });
  }
  popouts.set(panel, w);
  w.once('ready-to-show', () => ((overlay || opts.inactive) && !wayland ? w.showInactive() : w.show()));

  const remember = () => {
    if (w.isDestroyed() || w.isMinimized() || w.isMaximized() || w.isFullScreen()) return;
    const bounds = w.getBounds();
    popoutState[panel] = {
      ...popoutState[panel],
      bounds,
      displayId: screen.getDisplayMatching(bounds).id,
      open: true,
    };
    savePopoutState();
  };
  // 'move' and 'resize' (not 'moved'/'resized'): those only come at the end of a drag on
  // Windows, and never when the window is snapped or moved by another program.
  w.on('move', remember);
  w.on('resize', remember);
  w.on('close', remember);
  w.on('closed', () => {
    if (w.zzbReplaced) return; // Game overlay switched: a new window took its place
    popouts.delete(panel);
    // Closed by hand (or by its own Bring back): the panel goes back to the main window.
    // Closed by Quit: it comes back when the app next opens.
    popoutState[panel] = { ...popoutState[panel], open: quitting };
    savePopoutState(true);
  });
  w.on('closed', () => rebuildTray());
  popoutState[panel] = { ...popoutState[panel], open: true };
  savePopoutState();
  w.loadURL(`${BASE}/?popout=${panel}${overlay ? `&game=1&opacity=${overlayOpacity(panel)}` : ''}`);
  rebuildTray();
  return w;
}

// --- Game overlay ----------------------------------------------------------------
// The Chat pop-out over a game: see-through (the page fades only its background, by the
// opacity slider), no frame, always on top, and clicks go through to the game. Electron
// can't make an open window see-through, so switching closes the window and opens a new one
// in the same place, on the same live feed. Ways back while clicks go through: the global
// hotkey (default Ctrl+Shift+O, set in Channels), the tray menu, and the corner control,
// which takes the mouse while it's hovered. On/off and the opacity are saved per pop-out.
// Activity has no overlay: it's a table you filter and scroll, which click-through would
// leave unusable, and its events are rarely urgent mid-game.
const OVERLAY_PANELS = new Set(['chat']);
const DEFAULT_OVERLAY_KEY = 'Ctrl+Shift+O';
const DEFAULT_OPACITY = 40;
let overlayKey = { combo: '', accel: null, ok: false, note: '' };

const isOverlay = (panel) => OVERLAY_PANELS.has(panel) && Boolean(popoutState[panel]?.overlay);
const cleanOpacity = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : DEFAULT_OPACITY;
};
const overlayOpacity = (panel) => (popoutState[panel]?.opacity == null ? DEFAULT_OPACITY : cleanOpacity(popoutState[panel].opacity));
const overlayCombo = () => (typeof popoutState.overlayHotkey === 'string' && popoutState.overlayHotkey) || DEFAULT_OVERLAY_KEY;

// A global key is taken from every other program, so it is only claimed once the streamer
// has switched Game overlay on or picked a key for it.
const overlayUsed = () => Boolean(popoutState.overlayHotkey) || popoutState.chat?.overlay !== undefined;

function setOverlay(panel, on) {
  if (!OVERLAY_PANELS.has(panel)) return;
  if (!overlayKey.combo) registerOverlayKey(overlayCombo());
  const old = popouts.get(panel);
  const was = isOverlay(panel);
  popoutState[panel] = { ...popoutState[panel], overlay: on };
  savePopoutState(true);
  if (!old || old.isDestroyed()) {
    if (on) openPopout(panel, { inactive: true }); // the hotkey with Chat not popped out
    else rebuildTray();
    return;
  }
  if (was === on) return;
  // Keep the chat itself exactly where it was: the frameless overlay goes where the
  // framed window's page area was, and the framed window's page area where the overlay was.
  const usable = !old.isMinimized() && !old.isMaximized() && !old.isFullScreen();
  const content = usable ? old.getContentBounds() : null;
  old.zzbReplaced = true;
  popouts.delete(panel);
  old.destroy();
  openPopout(panel, on ? { bounds: content ?? undefined, inactive: true } : { content: content ?? undefined, inactive: true });
}

// Cursor over the corner control: the window takes the mouse, and the page opens the control.
// Anywhere else: clicks go through (forward: the page still sees the mouse move).
function overlayHover(w) {
  if (w.isDestroyed() || !w.isVisible() || !w.zzbControl) return;
  const p = screen.getCursorScreenPoint();
  const b = w.getContentBounds();
  const zoom = w.webContents.getZoomFactor() || 1;
  const r = w.zzbControl;
  const x = (p.x - b.x) / zoom;
  const y = (p.y - b.y) / zoom;
  const over = x >= r.x - 2 && x <= r.x + r.width + 2 && y >= r.y - 2 && y <= r.y + r.height + 2;
  if (over === Boolean(w.zzbOver)) return;
  w.zzbOver = over;
  if (over) w.setIgnoreMouseEvents(false);
  else w.setIgnoreMouseEvents(true, linux ? {} : { forward: true });
  w.webContents.send('popout:hover', over);
}

function toggleOverlay(panel = 'chat') {
  setOverlay(panel, popouts.has(panel) ? !isOverlay(panel) : true);
}

// "Ctrl+Shift+Num1" (src/keys.ts) as an Electron accelerator, "Control+Shift+num1".
function toAccelerator(combo) {
  return combo
    .split('+')
    .map((p) => (p === 'Ctrl' ? 'Control' : p === 'Win' ? 'Super' : /^Num\d$/.test(p) ? `num${p.slice(3)}` : p))
    .join('+');
}

function registerOverlayKey(combo) {
  const accel = toAccelerator(combo);
  let ok = false;
  try { ok = globalShortcut.register(accel, () => toggleOverlay('chat')); } catch { ok = false; }
  overlayKey = {
    combo,
    accel: ok ? accel : null,
    ok,
    note: ok ? '' : `${combo} is already used by another program (or another hotkey), so it can't turn Game overlay on and off. Pick another key in Channels.`,
  };
  if (!ok) console.error(`Game overlay hotkey ${combo} not set: taken.`);
  rebuildTray();
  return ok;
}

const hotkeyInfo = () => ({ combo: overlayKey.combo || overlayCombo(), ok: overlayKey.ok || !overlayKey.combo, note: overlayKey.note, default: DEFAULT_OVERLAY_KEY });

// From Channels: the page has checked it against OBS's and zerozero.bot's hotkeys first.
function setOverlayHotkey(combo) {
  if (!/^((Ctrl|Alt|Shift|Win)\+)*[A-Za-z0-9]+$/.test(combo)) return { ...hotkeyInfo(), ok: false, error: 'That isn\'t a key combo.' };
  const before = overlayKey;
  if (before.accel) globalShortcut.unregister(before.accel);
  if (!registerOverlayKey(combo)) {
    const error = `${combo} is already used by another program. Pick another key.`;
    if (before.combo) registerOverlayKey(before.combo); // keep the one that worked
    return { ...hotkeyInfo(), ok: false, error };
  }
  popoutState.overlayHotkey = combo;
  savePopoutState(true);
  globalThis.zzbApplyHotkeys?.(); // an OBS hotkey on the old combo can have it now
  return hotkeyInfo();
}

function makeTray(login) {
  const image =
    process.platform === 'darwin'
      ? nativeImage.createFromPath(ICONS + 'trayTemplate.png')
      : nativeImage.createFromPath(ICONS + 'tray.png');
  if (process.platform === 'darwin') image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip('zerozero.bot');

  const copy = (path) => () => clipboard.writeText(BASE + path);
  const build = () =>
    Menu.buildFromTemplate([
      { label: 'Open zerozero.bot', click: showWindow },
      {
        label: overlayKey.ok ? `Chat Game overlay (${overlayKey.combo})` : 'Chat Game overlay',
        type: 'checkbox',
        checked: popouts.has('chat') && isOverlay('chat'),
        click: () => toggleOverlay('chat'),
      },
      { type: 'separator' },
      { label: 'Copy OBS dock link', click: copy('/') },
      { label: 'Copy OBS overlay link', click: copy('/?overlay=1') },
      { label: 'Copy overlay link with viewer counts', click: copy('/?overlay=1&viewers=1') },
      { type: 'separator' },
      {
        label: 'Start when the computer starts',
        type: 'checkbox',
        enabled: app.isPackaged,
        checked: login.enabled(),
        click: (item) => {
          try { login.set(item.checked); }
          catch (error) {
            dialog.showErrorBox('Could not change startup settings', error.code
              ? 'Check startup permissions and any existing login entry.' : error.message);
          }
          rebuildTray();
        },
      },
      { type: 'separator' },
      ...updateMenuItems(),
      { label: 'Quit zerozero.bot', click: () => { quitting = true; app.quit(); } },
    ]);
  rebuildTray = () => {
    tray.setContextMenu(build());
    // Some Linux desktops have no tray host. Keep Quit and startup settings reachable.
    if (linux) Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'zerozero.bot', submenu: build() }, { role: 'editMenu' }, { role: 'viewMenu' },
    ]));
  };
  rebuildTray();
  if (process.platform !== 'darwin') tray.on('click', showWindow);
}

// --- Updates -----------------------------------------------------------------
// The work is in updates.mjs; this connects it to the tray and the chat screen.
const SIX_HOURS = 6 * 60 * 60 * 1000;
let rebuildTray = () => {};

// Stable or Beta, picked at the bottom of the sidebar. It belongs to the app, not
// to a profile, so it sits in the app's own folder.
const channelFile = () => join(app.getPath('userData'), 'update-channel.json');
function savedChannel() {
  try {
    return JSON.parse(readFileSync(channelFile(), 'utf8')).channel;
  } catch {
    return undefined; // never picked
  }
}

const updates = createUpdates({
  current: app.getVersion(),
  packaged: app.isPackaged && !process.env.ZZ_SNAPSHOT,
  savedChannel: savedChannel(),
  saveChannel(channel) {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(channelFile(), JSON.stringify({ channel }), 'utf8');
  },
  loadUpdater: async () => (await import('electron-updater')).default.autoUpdater,
  openLink: (url) => openExternal(url, true),
  testFeed: process.env.ZZB_UPDATE_FEED,
  onChange: () => rebuildTray(),
});

// What the chat screen's Update button can see and do.
const updateHook = {
  status: () => ({ ...updates.status(), outside: outsideBot }),
  check: updates.check,
  setChannel: updates.setChannel,
  install: installUpdate,
};

function installUpdate() {
  if (updates.install()) quitting = true;
}

async function checkFromTray() {
  await updates.check();
  const { state, current, detail } = updates.status();
  if (state === 'none') {
    dialog.showMessageBox({ message: `zerozero.bot ${current} is the newest version.`, buttons: ['OK'] });
  } else if (state === 'error') {
    dialog.showMessageBox({
      message: 'Couldn\'t check for updates.',
      detail: `${detail || 'No answer from GitHub.'}\n\nYou can always get the newest version from ${RELEASES}`,
      buttons: ['OK'],
    });
  }
}

function startUpdateChecks() {
  setTimeout(updates.check, 15000);
  setInterval(updates.check, SIX_HOURS);
}

function updateMenuItems() {
  if (!app.isPackaged) return [];
  const items = [];
  const update = updates.status();
  if (update.state === 'ready') {
    items.push({
      label: `Restart to ${update.older ? 'go back' : 'update'} to ${update.version}`,
      click: installUpdate,
    });
  } else if (update.state === 'available') {
    items.push({ label: `Download zerozero.bot ${update.version}`, click: installUpdate });
  } else if (update.state === 'downloading') {
    items.push({ label: `Downloading update ${update.version}… ${update.percent ?? 0}%`, enabled: false });
  } else if (update.state === 'checking') {
    items.push({ label: 'Checking for updates…', enabled: false });
  } else {
    items.push({ label: 'Check for updates', click: checkFromTray });
  }
  items.push({ label: `Version ${app.getVersion()}`, enabled: false }, { type: 'separator' });
  return items;
}

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
// Closing the window never quits: the tray keeps the bot running.
app.on('window-all-closed', () => {});
