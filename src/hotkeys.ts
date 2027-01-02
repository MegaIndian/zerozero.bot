// Hotkeys for OBS: a key combo that switches to one of your scenes or toggles mute on one
// of your audio sources, and works while a game has focus. Saved per profile, like
// commands (hotkeys.json in the profile's folder).
//
// How the keys reach the app, whatever has focus:
//   Desktop app (Windows, Mac, Linux): Electron's globalShortcut (desktop/main.mjs hands it over).
//   npm start on Windows: a small helper, PowerShell with a few lines of C#, that registers the
//     keys with Windows (RegisterHotKey) and prints which one was pressed. No npm packages.
//   npm start on Mac or Linux: not available; global hotkeys need the desktop app there.
// Mute is always one key that flips it, never separate mute and unmute keys.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { profileDataDir } from './settings.ts';
import { comboText, electronKey, parseCombo, sameCombo, windowsKey, type Combo } from './keys.ts';
import { conflictsWith, obsInUseFromFiles, readObsBindings } from './obs-bindings.ts';
import { obsState, setMute, switchScene } from './obs.ts';
import type { Emit } from './types.ts';

export type HotkeyAction = 'scene' | 'mute';

export interface Hotkey {
  id: string;
  /** "Ctrl+Alt+Shift+F12" */
  combo: string;
  action: HotkeyAction;
  /** The scene's or audio source's name in OBS. */
  target: string;
}

export const HOTKEY_LIMIT = 50;

export interface HotkeyStatus {
  /** How keys are caught: 'desktop' (Electron), 'windows' (the helper), or 'none'. */
  method: 'desktop' | 'windows' | 'none';
  /** Plain-words state, e.g. "Hotkeys work in any program." */
  note: string;
  /** Hotkeys that couldn't be registered, and why. */
  failed: { id: string; combo: string; reason: string }[];
  /** The last one pressed, to show it worked. */
  last: { combo: string; result: string; ok: boolean; time: number } | null;
}

let hotkeys: Hotkey[] = [];
let emit: Emit = () => {};
let allowed: () => boolean = () => true;
const file = () => join(profileDataDir(), 'hotkeys.json');

const status: HotkeyStatus = { method: 'none', note: '', failed: [], last: null };

export const listHotkeys = () => hotkeys;
export const hotkeyStatus = (): HotkeyStatus => ({ ...status, failed: [...status.failed] });
const publish = () => emit({ type: 'obs-hotkeys', hotkeys, status: hotkeyStatus() });

// ---------- saving ----------

function clean(raw: any): Hotkey | null {
  try {
    const action = raw?.action === 'mute' ? 'mute' : raw?.action === 'scene' ? 'scene' : null;
    const target = String(raw?.target ?? '').trim().slice(0, 200);
    if (!action || !target) return null;
    return { id: String(raw?.id || randomUUID()), combo: comboText(parseCombo(raw?.combo)), action, target };
  } catch {
    return null;
  }
}

async function load() {
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    hotkeys = (Array.isArray(raw?.hotkeys) ? raw.hotkeys : []).map(clean).filter((h: Hotkey | null): h is Hotkey => h !== null);
  } catch {
    hotkeys = [];
  }
}

async function save() {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify({ version: 1, hotkeys }, null, 2), 'utf8');
  applySoon();
  publish();
}

// ---------- keys the desktop app keeps for itself ----------
// The desktop app (desktop/main.mjs) registers a few keys of its own, like the Game overlay
// on/off key, and lists them here so a hotkey can't take one of them, and the other way round.
interface ReservedKey {
  id: string;
  combo: string;
  what: string;
}
const reservedKeys = (): ReservedKey[] => {
  try {
    return (globalThis as { zzbReservedHotkeys?: () => ReservedKey[] }).zzbReservedHotkeys?.() ?? [];
  } catch {
    return [];
  }
};
const sameText = (a: string, combo: Combo) => {
  try {
    return sameCombo(parseCombo(a), combo);
  } catch {
    return false;
  }
};

/**
 * What else uses this combo: another hotkey here or a key the app keeps (not allowed) and
 * OBS's own keys (warned). `exceptId` is the hotkey being changed, or a reserved key's id.
 */
export async function checkCombo(text: unknown, exceptId?: string): Promise<{ combo: string; taken: string | null; obs: string[]; note: string }> {
  const combo = parseCombo(text);
  const mine = hotkeys.find((h) => h.id !== exceptId && sameCombo(parseCombo(h.combo), combo));
  const kept = reservedKeys().find((r) => r.id !== exceptId && sameText(r.combo, combo));
  const s = obsState();
  let note = '';
  let obs: string[] = [];
  if (s.status === 'connected' && !s.local) {
    note = "OBS runs on another computer, so its own hotkeys can't be checked from here.";
  } else {
    const inUse = s.status === 'connected' ? { collection: s.collection, profile: s.profile } : await obsInUseFromFiles();
    const r = await readObsBindings(inUse.collection, inUse.profile);
    obs = conflictsWith(r.bindings, combo);
    note = r.note || (s.status === 'connected' ? '' : "OBS isn't connected: checked against OBS's hotkeys as it last saved them.");
  }
  const taken = mine ? `Already used here for: ${describe(mine)}.` : kept ? `Already used here for: ${kept.what}.` : null;
  return { combo: comboText(combo), taken, obs, note };
}

export function describe(h: Hotkey): string {
  return h.action === 'scene' ? `Switch to scene "${h.target}"` : `Mute or unmute "${h.target}"`;
}

/**
 * Adds or changes a hotkey. When OBS already uses the combo the save stops with
 * `conflicts`, until it's sent again with `useAnyway: true`.
 */
export async function upsertHotkey(raw: any): Promise<{ hotkey?: Hotkey; conflicts?: string[]; note?: string }> {
  const existing = raw?.id ? hotkeys.find((h) => h.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That hotkey was deleted.');
  if (!existing && hotkeys.length >= HOTKEY_LIMIT) throw new Error(`That's the most hotkeys (${HOTKEY_LIMIT}).`);
  if (raw?.action !== 'mute' && raw?.action !== 'scene') throw new Error('Pick what the hotkey does: switch scene or mute/unmute.');
  const action: HotkeyAction = raw.action;
  const s = obsState();
  const names = action === 'scene' ? s.scenes.map((x) => x.name) : s.audio.map((x) => x.name);
  const target = String(raw?.target ?? '');
  if (s.status === 'connected' && !names.includes(target)) {
    throw new Error(action === 'scene' ? `OBS has no scene called "${target}".` : `OBS has no audio source called "${target}".`);
  }
  if (!target.trim()) throw new Error(action === 'scene' ? 'Pick the scene.' : 'Pick the audio source.');
  const check = await checkCombo(raw?.combo, existing?.id);
  if (check.taken) throw new Error(check.taken);
  if (check.obs.length && raw?.useAnyway !== true) return { conflicts: check.obs, note: check.note };
  const h: Hotkey = { id: existing?.id ?? randomUUID(), combo: check.combo, action, target };
  hotkeys = existing ? hotkeys.map((x) => (x.id === h.id ? h : x)) : [...hotkeys, h];
  await save();
  return { hotkey: h };
}

export async function deleteHotkey(id: string): Promise<void> {
  hotkeys = hotkeys.filter((h) => h.id !== id);
  await save();
}

// ---------- pressing a hotkey ----------

async function fire(h: Hotkey) {
  let result: string;
  let ok = true;
  try {
    if (h.action === 'scene') result = `Switched to ${await switchScene(h.target)}`;
    else {
      const r = await setMute(h.target);
      result = `${r.input} ${r.muted ? 'muted' : 'unmuted'}`;
    }
  } catch (err) {
    ok = false;
    result = (err as Error).message;
    console.error(`Hotkey ${h.combo}: ${result}`);
  }
  status.last = { combo: h.combo, result, ok, time: Date.now() };
  publish();
}

// ---------- catching keys in any program ----------

interface ElectronShortcuts {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}
/** Set by the desktop app (desktop/main.mjs) before it starts the server. */
const electron = () => (globalThis as { zzbGlobalShortcut?: ElectronShortcuts }).zzbGlobalShortcut;

let electronKeys: string[] = [];
let helper: ChildProcess | null = null;
let helperGen = 0;
let helperFailures = 0;
let applyTimer: ReturnType<typeof setTimeout> | null = null;

function stopHelper() {
  helperGen++;
  const h = helper;
  helper = null;
  if (h && h.exitCode === null) h.kill();
}

/** C#, compiled by PowerShell once per start: registers the keys and prints "hotkey <n>" when one is pressed. */
const HELPER_CS = `
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class ZzbHotkeys {
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);
  public static void Run(string specs) {
    foreach (string spec in specs.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) {
      string[] p = spec.Split(',');
      int id = int.Parse(p[0]);
      // 0x4000 = MOD_NOREPEAT: holding the keys down fires once.
      if (RegisterHotKey(IntPtr.Zero, id, uint.Parse(p[1]) | 0x4000, uint.Parse(p[2]))) Console.WriteLine("ok " + id);
      else Console.WriteLine("fail " + id + " " + Marshal.GetLastWin32Error());
    }
    Console.WriteLine("ready");
    // When the app stops, stdin closes: stop too.
    Thread watch = new Thread(delegate () { try { while (Console.In.ReadLine() != null) { } } catch { } Environment.Exit(0); });
    watch.IsBackground = true;
    watch.Start();
    MSG m;
    while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) {
      if (m.message == 0x0312) Console.WriteLine("hotkey " + m.wParam.ToUInt32());
    }
  }
}`;

function startHelper(list: Hotkey[]) {
  stopHelper();
  const gen = helperGen;
  const specs = list.map((h, i) => {
    const { mods, vk } = windowsKey(parseCombo(h.combo));
    return `${i + 1},${mods},${vk}`;
  });
  const script = `$ErrorActionPreference = 'Stop'\nAdd-Type -TypeDefinition @'\n${HELPER_CS}\n'@\n[ZzbHotkeys]::Run('${specs.join(';')}')`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  helper = child;
  status.method = 'windows';
  status.note = 'Starting the hotkey helper…';
  status.failed = [];
  let stderr = '';
  child.stderr!.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
  createInterface({ input: child.stdout! }).on('line', (line) => {
    if (gen !== helperGen) return;
    const [word, n, code] = line.trim().split(' ');
    const h = list[Number(n) - 1];
    if (word === 'hotkey' && h) void fire(h);
    else if (word === 'fail' && h) {
      // 1409: ERROR_HOTKEY_ALREADY_REGISTERED
      const reason = code === '1409' ? 'Another program already uses this key combo.' : `Windows refused it (error ${code}).`;
      status.failed.push({ id: h.id, combo: h.combo, reason });
      console.error(`Hotkey ${h.combo} not set: ${reason}`);
    } else if (word === 'ready') {
      helperFailures = 0;
      const ok = list.length - status.failed.length;
      status.note = `${ok} hotkey${ok === 1 ? '' : 's'} on: they work in any program, games included.`;
      publish();
    }
  });
  child.on('error', (err) => {
    if (gen !== helperGen) return;
    status.note = `The hotkey helper couldn't start: ${err.message}`;
    publish();
  });
  child.on('exit', (code) => {
    if (gen !== helperGen) return;
    helper = null;
    helperFailures++;
    status.note = `The hotkey helper stopped (code ${code}).${stderr.trim() ? ` ${stderr.trim().split(/\r?\n/)[0]}` : ''}`;
    console.error(status.note);
    publish();
    // Try again a few times, then wait for a change to the hotkeys.
    if (helperFailures <= 3) setTimeout(() => gen === helperGen && applyHotkeys(), 5_000 * helperFailures).unref();
  });
}

/** Registers the profile's hotkeys again (after a change, a profile switch or the feature switch). */
export function applyHotkeys() {
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = null;
  const on = allowed();
  const list = on ? hotkeys : [];
  const sc = electron();
  if (sc) {
    for (const k of electronKeys) sc.unregister(k);
    electronKeys = [];
    status.method = 'desktop';
    status.failed = [];
    for (const h of list) {
      const kept = reservedKeys().find((r) => sameText(r.combo, parseCombo(h.combo)));
      if (kept) {
        status.failed.push({ id: h.id, combo: h.combo, reason: `zerozero.bot already uses this key combo for: ${kept.what}.` });
        continue;
      }
      const accel = electronKey(parseCombo(h.combo));
      let ok = false;
      try {
        ok = sc.register(accel, () => void fire(h));
      } catch {
        ok = false;
      }
      if (ok) electronKeys.push(accel);
      else status.failed.push({ id: h.id, combo: h.combo, reason: 'The desktop could not register this shortcut. Check your system shortcuts and try another combination.' });
    }
    const n = electronKeys.length;
    status.note = on ? `${n} hotkey${n === 1 ? '' : 's'} on: they work in any program, games included.` : 'OBS is switched off in this profile.';
  } else if (process.platform === 'win32') {
    if (list.length) startHelper(list);
    else {
      stopHelper();
      status.method = 'windows';
      status.failed = [];
      status.note = on ? 'No hotkeys yet.' : 'OBS is switched off in this profile.';
    }
  } else {
    status.method = 'none';
    status.failed = [];
    status.note =
      'Global hotkeys need the desktop app on macOS and Linux. Your shortcuts are saved.';
  }
  publish();
}

function applySoon() {
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = setTimeout(applyHotkeys, 300);
}

/** Loads the profile in use's hotkeys (after a profile switch) and registers them. */
export async function reloadHotkeys() {
  await load();
  applyHotkeys();
}

export async function initHotkeys(e: Emit, featureAllowed: () => boolean) {
  emit = e;
  allowed = featureAllowed;
  // The desktop app calls this after it changes a key of its own (reservedKeys).
  (globalThis as { zzbApplyHotkeys?: () => void }).zzbApplyHotkeys = applySoon;
  await reloadHotkeys();
  // Let go of the keys when the app stops, so Windows frees them straight away.
  process.on('exit', stopHelper);
}

export type { Combo };
