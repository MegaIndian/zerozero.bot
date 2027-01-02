import { promisify } from 'node:util';
import { readdir, readlink } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, closeSync, constants, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export const workspace = (name) => ({ id: randomUUID(), name, items: [] });
export const label = (item) => item.file ? basename(item.file) : 'Chat pop-out';

const windowsFile = s => typeof s === 'string' && /^[a-z]:\\[^:\0\r\n]+\.exe$/i.test(s);

export function local(path, platform = process.platform) {
  if (platform === 'win32') return windowsFile(path);
  if (typeof path !== 'string' || !/^\/[^/]/.test(path) || /[\x00-\x1f\x7f]/.test(path) ||
      posix.normalize(path) !== path || path.endsWith('/')) return false;
  if (platform === 'darwin') return /\.app$/i.test(path);
  return platform === 'linux' && !/\.(desktop|sh|command)$/i.test(path) && !/^\/(proc|sys|dev)\//.test(path);
}

export function selectedFile(path, platform = process.platform) {
  if (!local(path, platform)) throw Error('Choose a local application.');
  const file = realpathSync.native(path);
  const invalid = Error('Choose another local application.');
  if (!local(file, platform)) throw invalid;
  const info = statSync(file);
  if (platform === 'darwin') {
    if (!info.isDirectory() || !statSync(join(file, 'Contents', 'Info.plist')).isFile() ||
        process.execPath.startsWith(file + '/')) throw invalid;
  } else {
    if (!info.isFile() || file.toLowerCase() === process.execPath.toLowerCase()) throw invalid;
    if (platform === 'linux') {
      if (file === process.env.APPIMAGE || (info.mode & 0o6000)) throw invalid;
      accessSync(file, constants.X_OK);
      // Only native ELF executables (including AppImages). Never interpret a desktop entry or script.
      const fd = openSync(file, 'r');
      try {
        const magic = Buffer.alloc(4);
        readSync(fd, magic, 0, 4, 0);
        if (magic.readUInt32BE() !== 0x7f454c46) throw Error('Choose an executable Linux binary or AppImage.');
      } finally { closeSync(fd); }
    }
  }
  return file;
}

export function accelerator(input) {
  if (input === '') return '';
  const modifiers = ['Ctrl', 'Alt', 'Shift', 'Win'];
  const parts = String(input).split('+').map(p => p.trim().toLowerCase());
  const key = parts.pop().toUpperCase();
  const chosen = modifiers.filter(m => parts.includes(m.toLowerCase()));
  if (!/^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4]))$/.test(key) ||
      !parts.length || parts.length !== chosen.length) throw Error('Use modifiers and a letter, digit or F1–F24.');
  return [...chosen, key].join('+');
}

// Fail closed before registering a saved key or passing a saved rectangle to the desktop.
export function readWorkspaces(json, platform = process.platform) {
  const data = JSON.parse(json);
  const ids = new Set();
  function unique(id) {
    if (typeof id !== 'string' || !id || ids.has(id)) throw Error('Invalid workspace ID.');
    ids.add(id);
  }
  function rect(r) {
    return r && [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) && r.width > 0 && r.height > 0;
  }
  for (const space of data.spaces) {
    unique(space.id);
    if (typeof space.name !== 'string' || !Array.isArray(space.items)) throw Error('Invalid workspace.');
    for (const item of space.items) {
      unique(item.id);
      if (item.file !== null && !local(item.file, platform)) throw Error('Invalid application.');
      if (!['layout', 'launch', 'minimize'].includes(item.mode) ||
          !Number.isInteger(item.delay) || item.delay < 0 || item.delay > 60) throw Error('Invalid launch options.');
      const r = item.layout;
      if (r && (!rect(r) || !rect(r.area) || !['normal', 'minimized', 'maximized'].includes(r.state)))
        throw Error('Invalid layout.');
    }
  }
  if (!data.spaces.some(s => s.id === data.active)) throw Error('Unknown workspace.');
  data.shortcut = accelerator(data.shortcut);
  return data;
}

// Native windows use physical pixels. Electron pop-outs use DIP. Both are
// stored relative to their own monitor's usable area, excluding the taskbar.
export function fit(layout, displays) {
  const old = layout.area;
  const target = displays.find(d => d.id === old.id) || displays.find(d => d.primary) || displays[0];
  const sx = target.width / old.width, sy = target.height / old.height;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));
  const width = clamp(layout.width * sx, 160, target.width);
  const height = clamp(layout.height * sy, 120, target.height);
  const x = target.x + clamp((layout.x - old.x) * sx, 0, target.width - width);
  const y = target.y + clamp((layout.y - old.y) * sy, 0, target.height - height);
  return { x, y, width, height, display: target.id, state: layout.state };
}

let script;
export function native(file, action = 'inspect', token, bounds) {
  // Read inside ASAR. Only static source becomes a command; even file names
  // containing quotes, dollars or ampersands travel as data on stdin.
  script ??= Buffer.from(readFileSync(new URL('./workspace-windows.ps1', import.meta.url), 'utf8')
    .replace(/^\uFEFF/, ''), 'utf16le').toString('base64');
  const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', script],
      { windowsHide: true, timeout: 12000 }, (err, stdout) => {
        try {
          if (!err) return resolve(JSON.parse(stdout));
        } catch { /* helper unavailable */ }
        reject(Error('Windows could not inspect this app. Check PowerShell and app permissions.'));
      });
    child.stdin.on('error', () => {}); // execFile reports startup failure
    child.stdin.end(JSON.stringify({ file, action, token, bounds }) + '\n');
  });
}

export function launchCommand(file, platform = process.platform) {
  if (!local(file, platform)) throw Error('Choose a local application.');
  return platform === 'darwin' ? ['/usr/bin/open', ['-g', file]] : [file, []];
}

// Don't pass our AppImage mount, bundled libraries or bot configuration to another app.
export function launchEnvironment(env = process.env) {
  const out = { ...env };
  for (const key of Object.keys(out)) {
    if (/^(ZZB_|ZEROZERO_BOT_|ELECTRON_RUN_AS_NODE$)/i.test(key)) delete out[key];
  }
  if (env.APPIMAGE && env.APPDIR) {
    for (const key of ['LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'PATH']) {
      if (!out[key]) continue;
      out[key] = out[key].split(':').filter(p => p && !p.startsWith(env.APPDIR + '/')).join(':');
      if (!out[key]) delete out[key];
    }
    delete out.APPDIR;
    delete out.APPIMAGE;
    delete out.ARGV0;
    delete out.OWD;
  }
  return out;
}

function launch(file) {
  if (selectedFile(file) !== file) throw Error('Choose the app again.');
  return new Promise((resolve, reject) => {
    const [program, args] = launchCommand(file);
    const child = spawn(program, args, { cwd: dirname(file), env: launchEnvironment(), shell: false, stdio: 'ignore', detached: true });
    child.once('error', () => reject(Error('Could not start this app. Choose it again.')));
    child.once('spawn', () => {
      child.unref();
      resolve(child);
    });
  });
}

const notes = {
  absent: 'Not running.',
  unsupported: 'Window controls unavailable. Use Launch only.',
  permission: 'Allow Accessibility and Automation for window control in System Settings.',
  running: 'Already running.',
  blocked: 'Cannot access the window. Check permissions or the current desktop.',
  background: 'Running without a window. Open it from the tray.',
  noBounds: 'Running, but Windows has no usable restore position. Open the window and retry.',
  noCenter: 'Chrome is running. Select the TikTok LIVE Center tab in its window and retry.',
  ambiguous: 'Several windows match. Leave just one open and retry.',
  changed: 'Window changed. Retry.',
};

export function appRunner(inspect = native, start = launch, canClose = true) {
  // Volatile provenance only. PID reuse, app restarts and launcher hand-offs
  // must never transfer the right to close a window.
  const started = new Map();
  function owned(item) {
    const child = started.get(item.id);
    return child && child.exitCode === null && child.signalCode === null ? child : null;
  }
  function closable(item) {
    return canClose && !!owned(item) && !/^obs(?:32|64)?\.exe$/i.test(label(item));
  }
  async function run(item, action, check) {
    const launchOnly = (item.mode === 'launch' || (item.mode === 'layout' && !item.layout)) &&
      action !== 'capture' && action !== 'cleanup';
    let found = launchOnly && !canClose ? await inspect(item.file, 'running') : await inspect(item.file);
    check();
    if (action === 'cleanup') {
      const child = owned(item);
      if (!closable(item) || found.status !== 'found' || found.pid !== child.pid)
        return 'Skipped. No single window owned by this launch.';
      const result = await inspect(item.file, 'close', found.token);
      return result.status === 'ok' ? 'Close requested.' : notes[result.status];
    }
    if (action === 'capture') {
      if (found.status !== 'found') return notes[found.status];
      const r = found.layout;
      if (!r || ![r, r.area].every(b => b && [b.x, b.y, b.width, b.height].every(Number.isSafeInteger) &&
          b.width > 0 && b.height > 0) || (r.x === -32000 && r.y === -32000) ||
          !['normal', 'maximized', 'minimized'].includes(r.state)) return notes.noBounds;
      item.layout = r;
      if (r.state === 'minimized') return 'Layout saved (minimized).';
      return 'Layout saved.';
    }
    let launched = false;
    if (found.status === 'absent' && action === 'prepare' && !owned(item)) {
      const child = await start(item.file);
      started.set(item.id, child);
      child.once('exit', () => {
        if (started.get(item.id) === child) started.delete(item.id);
      });
      launched = true;
      if (item.mode !== 'launch' && (item.layout || item.mode === 'minimize')) {
        const until = Date.now() + 12000;
        do {
          await wait(400);
          check();
          found = await inspect(item.file);
        } while (['absent', 'background', 'noCenter'].includes(found.status) && Date.now() < until);
      } else return 'Started.';
    }
    check();
    if (found.status !== 'found') return (launched ? 'Started. ' : '') + notes[found.status];
    const prefix = launched ? 'Started. ' : 'Already open. ';
    if (item.mode === 'launch') return prefix + 'Launch only.';
    if (!item.layout && item.mode !== 'minimize') return prefix + 'Capture a layout to move it.';
    const bounds = item.layout ? fit(item.layout, found.displays) : { state: 'minimized' };
    if (item.mode === 'minimize') bounds.state = 'minimized';
    const result = await inspect(item.file, item.layout ? 'move' : 'minimize', found.token, bounds);
    if (result.status !== 'ok') return notes[result.status];
    const fallback = item.layout && bounds.display !== item.layout.area.id;
    return prefix + (bounds.state === 'minimized' ? 'Minimized.' : 'Layout restored.') +
      (fallback ? ' Saved screen missing. Used primary display.' : '');
  }
  return { run, closable };
}

const execute = promisify(execFile);
async function tool(program, args) {
  const result = await execute(program, args, { timeout: 12000, shell: false, env: launchEnvironment() });
  return result.stdout;
}

// Keep application names out of the script. Match the bundle URL before asking
// System Events for a window, including on every move. Never automate Quit.
const macScript = String.raw`
ObjC.import('AppKit');
function run(argv) {
  const request = JSON.parse(argv[0]);
  const apps = $.NSWorkspace.sharedWorkspace.runningApplications;
  const matches = [];
  for (let i = 0; i < apps.count; i++) {
    const app = apps.objectAtIndex(i);
    if (ObjC.unwrap(app.bundleURL) && ObjC.unwrap(app.bundleURL.path) === request.file)
      matches.push(app);
  }
  if (!matches.length) return 'absent';
  if (request.action === 'running') return 'running';
  if (matches.length !== 1) return 'ambiguous';
  const pid = matches[0].processIdentifier;
  const processes = Application('System Events').applicationProcesses.whose({unixId: pid})();
  if (processes.length !== 1) return 'background';
  const windows = processes[0].windows();
  if (windows.length !== 1) return windows.length ? 'ambiguous' : 'background';
  const w = windows[0];
  const minimized = w.attributes.byName('AXMinimized');
  // A window title may include private content. Keep it out of process arguments.
  const token = JSON.stringify([pid, matches[0].launchDate.timeIntervalSince1970, w.subrole()]);
  if (request.action === 'inspect') {
    const pos = w.position(), size = w.size();
    return JSON.stringify({pid, token, x: pos[0], y: pos[1], width: size[0], height: size[1],
      state: minimized.value() ? 'minimized' : 'normal'});
  }
  if (token !== request.token) return 'changed';
  if (request.action === 'move') {
    minimized.value = false;
    w.position = [request.bounds.x, request.bounds.y];
    w.size = [request.bounds.width, request.bounds.height];
  }
  if (request.bounds.state === 'minimized') minimized.value = true;
  return 'ok';
}
`;

function found(rect, displays) {
  const { pid, token, x, y, width, height, state } = rect;
  if (![x, y, width, height].every(Number.isSafeInteger) || width <= 0 || height <= 0 || !displays.length)
    return { status: 'blocked' };
  const overlap = d => Math.max(0, Math.min(x + width, d.x + d.width) - Math.max(x, d.x)) *
    Math.max(0, Math.min(y + height, d.y + d.height) - Math.max(y, d.y));
  const area = displays.reduce((a, b) => overlap(b) > overlap(a) ? b : a);
  return { status: 'found', pid, token, displays, layout: { x, y, width, height, state, area } };
}

export function macInspector(displays, run = tool) {
  return async (file, action = 'inspect', token, bounds) => {
    try {
      const raw = (await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macScript,
        JSON.stringify({ file, action, token, bounds })])).trim();
      if (raw.startsWith('{')) return found(JSON.parse(raw), displays());
      if (['absent', 'running', 'background', 'ambiguous', 'changed', 'ok'].includes(raw)) return { status: raw };
    } catch { /* Automation or Accessibility denied */ }
    return { status: 'permission' };
  };
}

async function linuxPids(file) {
  const pids = new Set();
  const entries = (await readdir('/proc')).filter(name => /^\d+$/.test(name));
  await Promise.all(entries.map(async pid => {
    try {
      if (await readlink('/proc/' + pid + '/exe') === file) pids.add(Number(pid));
    } catch { /* process exited or belongs to another user */ }
  }));
  return pids;
}

export function hasX11(env = process.env) {
  return Boolean(env.DISPLAY && !env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'wayland');
}

// wmctrl and xrandr both use physical X11 coordinates. Never identify an app
// by its title or use X11's client-supplied PID as authority to close it.
export function linuxInspector(run = tool, processes = linuxPids, env = process.env) {
  return async (file, action = 'inspect', token, bounds) => {
    const pids = await processes(file);
    if (!pids.size) return { status: 'absent' };
    if (action === 'running') return { status: 'running' };
    if (!hasX11(env)) return { status: 'unsupported' };
    try {
      const wm = (...args) => run('/usr/bin/wmctrl', args);
      const rows = (await wm('-lpG')).split('\n').map(line => line.trim().split(/\s+/, 7))
        .filter(([id, , pid]) => /^0x[\da-f]+$/i.test(id) && pids.has(Number(pid)));
      if (rows.length !== 1) return { status: rows.length ? 'ambiguous' : 'background' };
      const [id, , pid, x, y, width, height] = rows[0];
      const identity = pid + ':' + id;
      // A window title can include line breaks. Independently confirm the parsed row.
      const props = await run('/usr/bin/xprop', ['-id', id, '_NET_WM_PID', '_NET_WM_STATE']);
      if (Number(/^_NET_WM_PID\(CARDINAL\) = (\d+)$/m.exec(props)?.[1]) !== Number(pid))
        return { status: 'changed' };
      if (action === 'inspect') {
        const monitors = await run('/usr/bin/xrandr', ['--listactivemonitors']);
        const displays = Array.from(monitors.matchAll(/^\s*\d+:\s+(\S+)\s+(\d+)(?:\/\d+)?x(\d+)(?:\/\d+)?([+-]\d+)([+-]\d+)/gm),
          ([, name, w, h, left, top]) => ({ id: name.replace(/^[+*]+/, ''), primary: name.includes('*'),
            x: Number(left), y: Number(top), width: Number(w), height: Number(h) }));
        const state = props.includes('_NET_WM_STATE_HIDDEN') ? 'minimized' :
          props.includes('MAXIMIZED_VERT') && props.includes('MAXIMIZED_HORZ') ? 'maximized' : 'normal';
        return found({ pid: Number(pid), token: identity, x: Number(x), y: Number(y),
          width: Number(width), height: Number(height), state }, displays);
      }
      if (identity !== token) return { status: 'changed' };
      const change = (...args) => wm('-i', '-r', id, ...args);
      if (action === 'move') {
        const { x, y, width, height, state } = bounds;
        // Check the selected window before changing its state or position.
        await run('/usr/bin/xdotool', ['getwindowgeometry', id]);
        if (state !== 'minimized') await run('/usr/bin/xdotool', ['windowmap', id]);
        await change('-b', 'remove,maximized_vert,maximized_horz');
        await change('-e', [0, x, y, width, height].join(','));
        if (state === 'maximized') await change('-b', 'add,maximized_vert,maximized_horz');
      }
      if (bounds.state === 'minimized') await run('/usr/bin/xdotool', ['windowminimize', id]);
      return { status: 'ok' };
    } catch { return { status: 'unsupported' }; }
  };
}
