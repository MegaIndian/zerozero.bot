import { BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { accelerator, appRunner, fit, hasX11, linuxInspector, macInspector, label, readWorkspaces, selectedFile, workspace } from './workspace-core.mjs';

const page = new URL('./workspace.html', import.meta.url).href;
const preload = fileURLToPath(new URL('./workspace-preload.cjs', import.meta.url));

const platform = process.platform;
const launchOnly = platform === 'linux' && !hasX11();
const hint = platform === 'darwin'
  ? 'Choose a trusted .app. Moving windows needs Accessibility and Automation access. Choose Launch only to skip window control.'
  : platform === 'linux' ? (launchOnly
    ? 'Choose a trusted Linux binary or AppImage. This desktop controls window placement. Apps will launch without moving.'
    : 'Choose a trusted Linux binary or AppImage. X11 layouts use wmctrl, xrandr, xprop and xdotool. Keep one window open per app.')
  : '';

function desktopApps() {
  if (platform === 'darwin') return appRunner(macInspector(() => screen.getAllDisplays().map(d => ({
    ...d.workArea, id: d.id, primary: d.id === screen.getPrimaryDisplay().id,
  }))), undefined, false);
  if (platform === 'linux') return appRunner(linuxInspector(), undefined, false);
  return appRunner();
}

function chatWindow(item, action, chat) {
  let w = chat.get();
  if (!w && action !== 'prepare') return 'Chat is closed.';
  if (action === 'capture') {
    const bounds = w.getNormalBounds();
    const display = screen.getDisplayMatching(bounds);
    item.layout = { ...bounds, area: { ...display.workArea, id: display.id },
      state: w.isMinimized() ? 'minimized' : w.isMaximized() ? 'maximized' : 'normal' };
    return 'Layout saved.';
  }
  const displays = screen.getAllDisplays().map(d => ({
    ...d.workArea, id: d.id, primary: d.id === screen.getPrimaryDisplay().id,
  }));
  const saved = item.mode !== 'launch' && item.layout && fit(item.layout, displays);
  const bounds = saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : undefined;
  const apply = () => {
    if (w.isDestroyed() || item.mode === 'launch') return;
    if (bounds) {
      if (w.isMinimized()) w.restore();
      if (w.isMaximized()) w.unmaximize();
      if (launchOnly) w.setSize(bounds.width, bounds.height);
      else w.setBounds(bounds);
    }
    if (item.mode === 'minimize' || saved?.state === 'minimized') w.minimize();
    else if (saved?.state === 'maximized') w.maximize();
  };
  if (w) apply();
  else {
    w = chat.open({ bounds, inactive: true });
    w.once('ready-to-show', apply);
  }
  return launchOnly && bounds ? 'Chat ready. The desktop controls its position.' : 'Chat ready.';
}

export function installWorkspaces({ scope, main, home, chat, toAccelerator }) {
  let apps;
  let panel, dir, data, key, keyNote = '', busy = false, note = '', results = {};
  const current = () => data.spaces.find(s => s.id === data.active);
  const file = () => join(dir, 'stream-workspaces.json');
  const save = () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file() + '.tmp', JSON.stringify(data, null, 2));
    renameSync(file() + '.tmp', file());
  };
  function publish() {
    if (!panel || !data) return;
    panel.webContents.send('workspace:state', {
      busy, note, results, keyNote, hint, launchOnly, cleanup: platform === 'win32', shortcut: data.shortcut, active: data.active,
      spaces: data.spaces.map(({ id, name }) => ({ id, name })),
      items: current().items.map(i => ({
        id: i.id, name: label(i), mode: i.mode, delay: i.delay, state: i.layout?.state,
        chat: !i.file, owned: apps.closable(i),
      })),
    });
  }
  function bind(combo) {
    if (key) globalShortcut.unregister(toAccelerator(key));
    key = null;
    keyNote = '';
    if (!combo) return;
    const accel = toAccelerator(accelerator(combo));
    try {
      if (!globalShortcut.isRegistered(accel) && globalShortcut.register(accel, () => {
        if (dir && scope() === dir && !busy) void command('prepare');
      })) key = combo;
    } catch { /* unavailable on this desktop */ }
    if (!key) keyNote = 'Hotkey unavailable. Choose a different combination.';
  }
  function sync() {
    const next = scope();
    if (next === dir) return;
    panel?.destroy();
    bind('');
    dir = next;
    // Duplicated profiles can have identical item IDs. Never inherit ownership.
    apps = desktopApps();
    data = null;
    note = '';
    results = {};
    if (!dir) return;
    try {
      try { data = readWorkspaces(readFileSync(file(), 'utf8')); }
      catch (e) {
        if (e.code !== 'ENOENT') throw e;
        const first = workspace('My stream');
        data = { spaces: [first], active: first.id, shortcut: '' };
      }
      bind(data.shortcut);
    } catch {
      data = null;
    }
  }
  sync();
  setInterval(sync, 1000).unref();

  // Only the primary bundled server page may open the editor. All commands
  // live on a separate local document with no network or remote scripts.
  ipcMain.handle('workspace:available', event => fromHome(event));
  function fromHome(event) {
    return main()?.webContents === event.sender && event.senderFrame === event.sender.mainFrame &&
      event.senderFrame.url === home;
  }
  ipcMain.on('workspace:open', event => {
    if (!fromHome(event)) return;
    sync();
    if (!dir) return;
    if (!data) return dialog.showErrorBox('Stream Workspaces', 'Cannot read stream-workspaces.json. Check the profile folder.');
    if (panel) {
      if (panel.isMinimized()) panel.restore();
      return panel.show();
    }
    panel = new BrowserWindow({ width: 790, height: 680, minWidth: 535, minHeight: 450,
      autoHideMenuBar: true, backgroundColor: '#101114',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload } });
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.webContents.on('will-navigate', e => e.preventDefault());
    panel.webContents.on('did-finish-load', publish);
    panel.on('closed', () => { panel = null; });
    panel.loadURL(page);
  });
  ipcMain.on('workspace:command', (event, action, value) => {
    if (!panel || event.sender !== panel.webContents || event.senderFrame !== event.sender.mainFrame ||
        event.senderFrame.url !== page || !dir || scope() !== dir || busy) return;
    void command(action, value);
  });

  async function command(action, value) {
    const original = data;
    const before = structuredClone(data);
    const space = current();
    const check = () => {
      if (data !== original || scope() !== dir) throw Error('Profile changed.');
    };
    busy = true;
    note = '';
    try {
      if (['prepare', 'restore', 'capture', 'cleanup'].includes(action)) {
        const items = space.items.filter(i => action !== 'cleanup' || apps.closable(i));
        if (!items.length) throw Error(action === 'cleanup' ? 'No eligible apps to close.' : 'Add an app or Chat first.');
        if (action === 'cleanup') {
          const answer = await dialog.showMessageBox(panel, {
            type: 'warning', buttons: ['Cancel', 'Request close'], defaultId: 0, cancelId: 0,
            message: 'Ask these apps to close?', detail: items.map(label).join('\n') +
              '\n\nOnly continue after streaming and recording have ended. Save your work first.',
          });
          if (answer.response !== 1) return;
        }
        results = {};
        for (const item of items) {
          check();
          note = label(item) + '…';
          publish();
          if (action === 'prepare' && item.delay) {
            for (let remaining = item.delay; remaining > 0; remaining--) {
              check();
              note = label(item) + ' in ' + remaining + 's…';
              publish();
              await wait(1000);
            }
          }
          check();
          try {
            const target = launchOnly && item.file ? { ...item, mode: 'launch' } : item;
            results[item.id] = item.file ? await apps.run(target, action, check) : chatWindow(item, action, chat);
          } catch (e) {
            results[item.id] = e.code ? 'Cannot find this app. Choose it again.' : e.message;
          }
          check();
        }
        note = 'Finished. Check each result below.';
        if (action === 'capture') save();
        return;
      }
      const item = space.items.find(i => i.id === value?.id);
      if (action === 'create' || action === 'rename') {
        const name = typeof value === 'string' && value.trim().slice(0, 50);
        if (!name || data.spaces.some(s => s.name.toLowerCase() === name.toLowerCase()))
          throw Error('Enter a unique workspace name.');
        if (action === 'rename') space.name = name;
        else {
          const added = workspace(name);
          data.spaces.push(added);
          data.active = added.id;
        }
      } else if (action === 'select' && data.spaces.some(s => s.id === value)) data.active = value;
      else if (action === 'delete' && data.spaces.length > 1) {
        data.spaces = data.spaces.filter(s => s !== space);
        data.active = data.spaces[0].id;
      } else if (action === 'pick' || action === 'chat') {
        let file = null;
        if (action === 'pick') {
          const picked = await dialog.showOpenDialog(panel, { title: 'Choose a trusted app',
            properties: ['openFile'], filters: platform === 'linux' ? [] :
              [{ name: 'Applications', extensions: [platform === 'darwin' ? 'app' : 'exe'] }] });
          check();
          if (picked.canceled) return;
          file = selectedFile(picked.filePaths[0]);
        }
        const keyFor = path => platform === 'win32' ? path?.toLowerCase() : path;
        if (space.items.some(i => keyFor(i.file) === keyFor(file))) throw Error('Already added.');
        space.items.push({ id: randomUUID(), file, mode: file && launchOnly ? 'launch' : 'layout', delay: 0 });
      } else if (action === 'remove' && item) space.items = space.items.filter(i => i !== item);
      else if (action === 'mode' && item && ['layout', 'launch', 'minimize'].includes(value.mode)) item.mode = value.mode;
      else if (action === 'delay' && item && Number.isInteger(value.delay) && value.delay >= 0 && value.delay <= 60)
        item.delay = value.delay;
      else if (action === 'shortcut') {
        data.shortcut = accelerator(value);
        bind(data.shortcut);
        if (keyNote) throw Error(keyNote);
      } else throw Error('Check your selection. Delays must be 0–60 whole seconds.');
      results = {};
      save();
      note = 'Saved on this computer.';
    } catch (e) {
      if (data === original) {
        data = before;
        if (action === 'shortcut') bind(data.shortcut);
        note = e.code ? 'Could not save. Check the app and profile folder.' : e.message;
      }
    } finally {
      busy = false;
      publish();
    }
  }
  return () => key ? [{ id: 'workspaces', combo: key, what: 'Get Ready to Stream' }] : [];
}
