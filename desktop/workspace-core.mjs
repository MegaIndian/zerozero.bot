import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export const workspace = (name) => ({ id: randomUUID(), name, items: [] });
export const label = (item) => item.file ? basename(item.file) : 'Chat pop-out';

const local = s => typeof s === 'string' && /^[a-z]:\\[^:\0\r\n]+\.exe$/i.test(s);

export function selectedFile(path) {
  if (!local(path)) throw Error('Choose a local .exe file.');
  const file = realpathSync.native(path);
  if (!local(file) || !statSync(file).isFile() || file.toLowerCase() === process.execPath.toLowerCase())
    throw Error('Choose another local application.');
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

// Fail closed before registering a saved key or passing a saved rectangle to Windows.
export function readWorkspaces(json) {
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
      if (item.file !== null && !local(item.file)) throw Error('Invalid application.');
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

function launch(file) {
  if (selectedFile(file) !== file) throw Error('Choose the app again.');
  return new Promise((resolve, reject) => {
    const child = spawn(file, [], { cwd: dirname(file), shell: false, stdio: 'ignore', detached: true });
    child.once('error', () => reject(Error('Could not start this app. Choose its .exe again.')));
    child.once('spawn', () => {
      child.unref();
      resolve(child);
    });
  });
}

const notes = {
  absent: 'Not running.',
  blocked: 'Cannot access the window. Check permissions or the current desktop.',
  background: 'Running without a window. Open it from the tray.',
  ambiguous: 'Several windows match. Leave just one open and retry.',
  changed: 'Window changed. Retry.',
};

export function appRunner(inspect = native, start = launch) {
  // Volatile provenance only. PID reuse, app restarts and launcher hand-offs
  // must never transfer the right to close a window.
  const started = new Map();
  function owned(item) {
    const child = started.get(item.id);
    return child && child.exitCode === null && child.signalCode === null ? child : null;
  }
  function closable(item) {
    return !!owned(item) && !/^obs(?:32|64)?\.exe$/i.test(label(item));
  }
  async function run(item, action, check) {
    let found = await inspect(item.file);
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
      item.layout = found.layout;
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
        } while (['absent', 'background'].includes(found.status) && Date.now() < until);
      } else return 'Started.';
    }
    check();
    if (found.status !== 'found') return notes[found.status];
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
