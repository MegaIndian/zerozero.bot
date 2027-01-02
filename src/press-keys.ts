// Presses a key, or types a Minecraft command, for voice actions ("when I say X, press X").
//   Windows: a small helper, PowerShell with a few lines of C# (like hotkeys.ts), kept
//            running so a press takes milliseconds. It sends scan codes, which games read.
//   Mac:     System Events; macOS asks once for permission under Accessibility.
//   Linux:   xdotool (X11), if it is installed.
// A press can be tied to one window: it is skipped unless that window is in front. Keys are
// never sent to zerozero.bot itself.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { KEYS, type Combo } from './keys.ts';

// ---------- keys ----------

interface PressKey {
  vk: number;
  mac?: number;
  x11: string;
}
const MAC: Record<string, number> = {
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, 9: 25, 7: 26, 8: 28, 0: 29, O: 31, U: 32, I: 34, P: 35, L: 37, J: 38, K: 40, N: 45, M: 46,
  Space: 49, Home: 115, PageUp: 116, Delete: 117, End: 119, PageDown: 121, Left: 123, Right: 124, Down: 125, Up: 126, Insert: 114,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111, F13: 105, F14: 107, F15: 113,
  F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
  Num0: 82, Num1: 83, Num2: 84, Num3: 85, Num4: 86, Num5: 87, Num6: 88, Num7: 89, Num8: 91, Num9: 92,
};
const X11: Record<string, string> = { Space: 'space', PageUp: 'Prior', PageDown: 'Next' };
export const PRESS_KEYS: Record<string, PressKey> = {};
for (const [name, k] of Object.entries(KEYS)) {
  PRESS_KEYS[name] = { vk: k.vk, mac: MAC[name], x11: X11[name] ?? (/^[A-Z]$/.test(name) ? name.toLowerCase() : name.replace(/^Num(\d)$/, 'KP_$1')) };
}
Object.assign(PRESS_KEYS, {
  Enter: { vk: 0x0d, mac: 36, x11: 'Return' },
  Escape: { vk: 0x1b, mac: 53, x11: 'Escape' },
  Tab: { vk: 0x09, mac: 48, x11: 'Tab' },
  Backspace: { vk: 0x08, mac: 51, x11: 'BackSpace' },
});

/** Reads "X", "Shift+E" or "ctrl+alt+f12". Unlike a hotkey, one key on its own is fine. */
export function parsePress(text: unknown): Combo {
  const c: Combo = { ctrl: false, alt: false, shift: false, win: false, key: '' };
  for (const p of String(text ?? '').split('+').map((x) => x.trim()).filter(Boolean)) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control') c.ctrl = true;
    else if (l === 'alt' || l === 'option') c.alt = true;
    else if (l === 'shift') c.shift = true;
    else {
      const name = Object.keys(PRESS_KEYS).find((k) => k.toLowerCase() === l || (l === 'esc' && k === 'Escape') || (l === 'return' && k === 'Enter'));
      if (!name) throw new Error(`"${p}" isn't a key it can press. Use letters, numbers, F1 to F24, arrows, Space, Enter, Escape, Tab and the like.`);
      if (c.key) throw new Error('Pick one key, with Ctrl, Alt or Shift if you need them.');
      c.key = name;
    }
  }
  if (!c.key) throw new Error('Pick the key to press.');
  return c;
}

// ---------- Windows ----------

const HELPER_CS = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class ZzbKeys {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  static string Un(string b) { return Encoding.UTF8.GetString(Convert.FromBase64String(b)); }
  static string B64(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
  static void Send(ushort vk, ushort scan, uint flags) {
    INPUT[] i = new INPUT[1];
    i[0].type = 1; i[0].u.ki.vk = vk; i[0].u.ki.scan = scan; i[0].u.ki.flags = flags;
    if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) != 1) throw new Exception("Windows blocked the key press. A game run as administrator only takes keys from a program that also is.");
  }
  // Scan codes (0x0008), because many games don't look at virtual keys. 0x0001: the extended keys.
  static void Key(int vk, bool up) {
    bool ext = vk >= 0x21 && vk <= 0x28 || vk == 0x2d || vk == 0x2e;
    Send(0, (ushort)MapVirtualKey((uint)vk, 0), 0x0008u | (ext ? 1u : 0u) | (up ? 2u : 0u));
  }
  static string Front(out string title) {
    IntPtr h = GetForegroundWindow();
    StringBuilder s = new StringBuilder(512);
    GetWindowText(h, s, 512);
    title = s.ToString();
    uint pid; GetWindowThreadProcessId(h, out pid);
    try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
  }
  static void Check(string want) {
    string title; string proc = Front(out title);
    if ((proc + " " + title).IndexOf("zerozero.bot", StringComparison.OrdinalIgnoreCase) >= 0) throw new Exception("zerozero.bot is the window in front, so no key was pressed.");
    if (want != "" && title.IndexOf(want, StringComparison.OrdinalIgnoreCase) < 0 && proc.IndexOf(want, StringComparison.OrdinalIgnoreCase) < 0)
      throw new Exception("\\"" + want + "\\" isn't the window in front (" + (title == "" ? proc : title) + " is), so no key was pressed.");
  }
  // The game itself, not a web page or a chat about it: a command typed there would be posted.
  static void CheckMinecraft() {
    Check("");
    string title; string proc = Front(out title).ToLowerInvariant();
    if (proc == "javaw" || proc == "java" || proc.StartsWith("minecraft")) return;
    string[] others = new string[] { "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "discord", "explorer", "slack", "obs64", "notepad", "code" };
    if (!title.StartsWith("Minecraft", StringComparison.OrdinalIgnoreCase) || Array.IndexOf(others, proc) >= 0)
      throw new Exception("Minecraft isn't the window in front (" + (title == "" ? proc : title) + " is), so nothing was typed.");
  }
  static volatile bool stopping;
  static void Guard(string target) {
    if (stopping) throw new Exception("Cancelled.");
    if (target == null) return;
    string title;
    string proc = Front(out title);
    if (String.IsNullOrEmpty(target) || !String.Equals(proc, target, StringComparison.OrdinalIgnoreCase)
        || (proc + " " + title).IndexOf("zerozero.bot", StringComparison.OrdinalIgnoreCase) >= 0)
      throw new Exception("The selected process is not in front.");
  }
  static void Press(int mods, int vk, int hold, string target = null) {
    int[] m = new int[] { 0x11, 0x12, 0x10 };
    List<int> held = new List<int>();
    try {
      for (int i = 0; i < 3; i++) if ((mods & (1 << i)) != 0) {
        Guard(target); Key(m[i], false); held.Add(m[i]);
      }
      Guard(target); Key(vk, false); held.Add(vk);
      for (int left = hold; left > 0; left -= 20) {
        Thread.Sleep(Math.Min(left, 20));
        Guard(target);
      }
    } finally {
      bool failed = false;
      for (int i = held.Count - 1; i >= 0; i--) try { Key(held[i], true); } catch { failed = true; }
      if (failed) throw new Exception("Windows blocked key release.");
    }
  }
  public static void Run() {
    Console.WriteLine("ready");
    // Closing stdin interrupts a hold without killing the process before key-up.
    var input = new System.Collections.Concurrent.BlockingCollection<string>();
    Thread reader = new Thread(() => {
      try {
        string value;
        while ((value = Console.In.ReadLine()) != null) input.Add(value);
      } finally { stopping = true; input.CompleteAdding(); }
    });
    reader.IsBackground = true;
    reader.Start();
    foreach (string line in input.GetConsumingEnumerable()) {
      if (stopping) break;
      string[] p = line.Split(' ');
      if (p.Length < 2) continue;
      try {
        string answer = "";
        if (p[0] == "key") { Check(Un(p[5])); Press(int.Parse(p[2]), int.Parse(p[3]), int.Parse(p[4])); }
        else if (p[0] == "focus") Guard(Un(p[2]));
        else if (p[0] == "target") Press(int.Parse(p[2]), int.Parse(p[3]), int.Parse(p[4]), Un(p[5]));
        else if (p[0] == "chat") {
          CheckMinecraft();
          Press(0, 0x54, 40); Thread.Sleep(180);
          CheckMinecraft();
          foreach (char c in Un(p[2])) { Guard(null); CheckMinecraft(); Send(0, c, 4); Send(0, c, 6); }
          Thread.Sleep(60);
          CheckMinecraft();
          Press(0, 0x0d, 40);
        }
        else if (p[0] == "windows") {
          List<string> names = new List<string>();
          foreach (Process x in Process.GetProcesses()) try { if (x.MainWindowTitle != "") names.Add(x.MainWindowTitle); } catch { }
          answer = string.Join("\\n", names.ToArray());
        }
        Console.WriteLine("ok " + p[1] + " " + B64(answer));
      } catch (Exception e) { Console.WriteLine("fail " + p[1] + " " + B64(e.Message)); }
    }
  }
}`;

/** The whole helper script; exported so it can be tried on Windows by itself. */
export const helperScript = () => `$ErrorActionPreference = 'Stop'\nAdd-Type -TypeDefinition @'\n${HELPER_CS}\n'@\n[ZzbKeys]::Run()`;

let helper: ChildProcess | null = null;
let nextId = 1;
const waiting = new Map<number, { child: ChildProcess; resolve: (s: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/** Nobody waits for this helper any more. */
function giveUp(child: ChildProcess, why: string) {
  for (const [id, w] of waiting) if (w.child === child) { clearTimeout(w.timer); waiting.delete(id); w.reject(new Error(why)); }
}

function startHelper(): ChildProcess {
  if (helper && helper.exitCode === null) return helper;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(helperScript(), 'utf16le').toString('base64')], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  helper = child;
  const stopped = (why: string) => {
    if (helper === child) helper = null;
    giveUp(child, why);
  };
  child.on('error', (err) => stopped(`The key helper couldn't start: ${err.message}`));
  child.on('exit', () => stopped('The key helper stopped. Try again.'));
  child.stdin!.on('error', () => {});
  createInterface({ input: child.stdout! }).on('line', (line) => {
    const [word, id, body = ''] = line.trim().split(' ');
    const w = waiting.get(Number(id));
    if (!w) return;
    waiting.delete(Number(id));
    clearTimeout(w.timer);
    const text = Buffer.from(body, 'base64').toString('utf8');
    if (word === 'ok') w.resolve(text);
    else w.reject(new Error(text || 'The key press failed.'));
  });
  return child;
}

function ask(word: string, args: (string | number)[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    // The first one waits for PowerShell to start and compile. A late press is worse than none.
    const child = startHelper();
    const timer = setTimeout(() => { waiting.delete(id); stopHelper(child); reject(new Error("The key helper didn't answer.")); }, 10_000);
    waiting.set(id, { child, resolve, reject, timer });
    child.stdin!.write(`${[word, id, ...args].join(' ')}\n`);
  });
}

/** Starts the Windows helper ahead of the first press, so that one is quick too. */
export function warmUp(): void {
  if (process.platform === 'win32') startHelper();
}
/** Lets it finish the key it is holding (killing it would leave the key down), then it ends by itself. */
function stopHelper(child: ChildProcess): void {
  if (helper === child) helper = null;
  child.stdin!.end();
  // Resolve pending presses only after the helper releases the keys and exits.
  setTimeout(() => { if (child.exitCode === null) child.kill(); }, 7000).unref();
}
export function stopPressing(): void {
  if (helper) stopHelper(helper);
}
// When the app quits, the helper's input closes and it ends the same way.

// ---------- Mac and Linux ----------

const exec = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) => execFile(cmd, args, { timeout: 8000 }, (err, out, stderr) => (err ? reject(Object.assign(err, { stderr: String(stderr) })) : resolve(String(out).trim()))));

const MAC_FRONT = `tell application "System Events"
set p to first application process whose frontmost is true
set t to ""
try
set t to name of front window of p
end try
return (name of p) & linefeed & t
end tell`;

async function osascript(script: string, args: string[] = []): Promise<string> {
  try {
    return await exec('osascript', ['-e', script, ...args]);
  } catch (err) {
    const why = (err as { stderr?: string }).stderr ?? '';
    if (/-1719|-25211|1002|not allowed/i.test(why)) throw new Error('Let zerozero.bot press keys: System Settings → Privacy & Security → Accessibility, switch on zerozero.bot, then try again.');
    throw new Error(`The key press failed: ${why.trim().slice(0, 200) || (err as Error).message}`);
  }
}

async function xdotool(args: string[]): Promise<string> {
  if (process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY) {
    throw new Error('The key press failed. On Linux it works with X11, not Wayland.');
  }
  try {
    return await exec('xdotool', args);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Pressing keys on Linux needs xdotool. Install it, then try again.');
    throw new Error('The key press failed. On Linux it works with X11, not Wayland.');
  }
}

/** Throws unless the wanted window is in front, and never allows this app's own window. */
async function checkFront(window: string, game = false): Promise<void> {
  const front = process.platform === 'darwin' ? await osascript(MAC_FRONT) : await xdotool(['getactivewindow', 'getwindowname']);
  if (/zerozero\.bot/i.test(front)) throw new Error('zerozero.bot is the window in front, so no key was pressed.');
  // Minecraft's own window, not a web page or a chat about it: a command typed there would be posted.
  if (game && (!/(^|\n)(minecraft|java)/i.test(front) || /chrome|firefox|safari|edge|brave|opera|vivaldi|discord|slack/i.test(front))) throw new Error("Minecraft isn't the window in front, so nothing was typed.");
  if (!game && window && !front.toLowerCase().includes(window.toLowerCase())) throw new Error(`"${window}" isn't the window in front, so no key was pressed.`);
}

// ---------- what voice actions use ----------

export async function checkTarget(processName: string): Promise<void> {
  if (process.platform !== 'win32' || !processName) throw new Error('Targeted macros need a Windows process.');
  await ask('focus', [b64(processName)]);
}

/** Holds the key for `holdMs` (games often miss anything shorter than a frame or two). A Mac always taps it. */
export async function pressKey(combo: Combo, holdMs: number, window: string, strict = false): Promise<void> {
  if (strict && (process.platform !== 'win32' || !window)) throw new Error('Targeted macros need a Windows process.');
  const k = PRESS_KEYS[combo.key];
  const hold = Math.min(Math.max(Math.round(holdMs) || 60, 40), 5000);
  if (process.platform === 'win32') {
    const mods = (combo.ctrl ? 1 : 0) | (combo.alt ? 2 : 0) | (combo.shift ? 4 : 0);
    await ask(strict ? 'target' : 'key', [mods, k.vk, hold, b64(window)]);
    return;
  }
  await checkFront(window);
  if (process.platform === 'darwin') {
    if (k.mac === undefined) throw new Error(`A Mac has no ${combo.key} key.`);
    const mods = [combo.ctrl && 'control down', combo.alt && 'option down', combo.shift && 'shift down'].filter(Boolean);
    await osascript(`tell application "System Events" to key code ${k.mac}${mods.length ? ` using {${mods.join(', ')}}` : ''}`);
    return;
  }
  const name = [combo.ctrl && 'ctrl', combo.alt && 'alt', combo.shift && 'shift', k.x11].filter(Boolean).join('+');
  await xdotool(['keydown', name, 'sleep', String(hold / 1000), 'keyup', name]);
}

/** Opens Minecraft's chat (T), types the command and presses Enter. Only while the game is in front. */
export async function typeInMinecraft(command: string): Promise<void> {
  if (process.platform === 'win32') {
    await ask('chat', [b64(command)]);
    return;
  }
  await checkFront('Minecraft', true);
  if (process.platform === 'darwin') {
    await osascript(`on run argv
tell application "System Events"
key code 17
delay 0.2
keystroke (item 1 of argv)
delay 0.1
key code 36
end tell
end run`, [command]);
    return;
  }
  await xdotool(['key', 't', 'sleep', '0.2', 'type', '--delay', '5', command]);
  await xdotool(['key', 'Return']);
}

// List app names on macOS without prompting for Accessibility access.
export function windowChoices(raw: string): string[] {
  return [...new Set(raw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/zerozero\.bot/i.test(s)))].sort();
}

export const macWindowScript = String.raw`ObjC.import('AppKit');
  $.NSWorkspace.sharedWorkspace.runningApplications.js
    .filter(app => Number(app.activationPolicy) === 0)
    .map(app => ObjC.unwrap(app.localizedName)).join('\n')`;

export async function openWindows(): Promise<string[]> {
  if (process.platform === 'win32') return windowChoices(await ask('windows', []));
  if (process.platform === 'darwin') {
    return windowChoices(await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macWindowScript]));
  }
  return windowChoices(await xdotool(['search', '--onlyvisible', '--name', '.', 'getwindowname', '%@']));
}
