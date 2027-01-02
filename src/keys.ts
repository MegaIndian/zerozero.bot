// Key combos for hotkeys, written the way people read them: "Ctrl+Alt+Shift+F12".
// One list of keys, with each key's name in Windows (RegisterHotKey), Electron
// (globalShortcut) and OBS's own hotkey settings, so all three can be compared.

export interface Combo {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** The Windows key (Cmd on a Mac). */
  win: boolean;
  /** A name from KEYS, e.g. "F12", "A", "1", "Num1". */
  key: string;
}

interface KeyInfo {
  vk: number;
  obs: string;
  electron: string;
}

export const KEYS: Record<string, KeyInfo> = {};
for (let i = 0; i < 26; i++) {
  const c = String.fromCharCode(65 + i);
  KEYS[c] = { vk: 0x41 + i, obs: `OBS_KEY_${c}`, electron: c };
}
for (let i = 0; i <= 9; i++) {
  KEYS[String(i)] = { vk: 0x30 + i, obs: `OBS_KEY_${i}`, electron: String(i) };
  KEYS[`Num${i}`] = { vk: 0x60 + i, obs: `OBS_KEY_NUM${i}`, electron: `num${i}` };
}
for (let i = 1; i <= 24; i++) KEYS[`F${i}`] = { vk: 0x6f + i, obs: `OBS_KEY_F${i}`, electron: `F${i}` };
const NAMED: [string, number, string][] = [
  ['Space', 0x20, 'SPACE'],
  ['PageUp', 0x21, 'PAGEUP'],
  ['PageDown', 0x22, 'PAGEDOWN'],
  ['End', 0x23, 'END'],
  ['Home', 0x24, 'HOME'],
  ['Left', 0x25, 'LEFT'],
  ['Up', 0x26, 'UP'],
  ['Right', 0x27, 'RIGHT'],
  ['Down', 0x28, 'DOWN'],
  ['Insert', 0x2d, 'INSERT'],
  ['Delete', 0x2e, 'DELETE'],
];
for (const [name, vk, obs] of NAMED) KEYS[name] = { vk, obs: `OBS_KEY_${obs}`, electron: name };

const OBS_TO_KEY = new Map(Object.entries(KEYS).map(([name, k]) => [k.obs, name]));

/** "Ctrl+Alt+F12" (modifiers always in this order). */
export function comboText(c: Combo): string {
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.win && 'Win', c.key].filter(Boolean).join('+');
}

/** Reads "ctrl+alt+f12", "Ctrl + Shift + num1" and the like. Throws with a plain reason. */
export function parseCombo(text: unknown): Combo {
  const parts = String(text ?? '').split('+').map((p) => p.trim()).filter(Boolean);
  const c: Combo = { ctrl: false, alt: false, shift: false, win: false, key: '' };
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control') c.ctrl = true;
    else if (l === 'alt' || l === 'option') c.alt = true;
    else if (l === 'shift') c.shift = true;
    else if (l === 'win' || l === 'cmd' || l === 'command' || l === 'super' || l === 'meta') c.win = true;
    else {
      const name = Object.keys(KEYS).find((k) => k.toLowerCase() === l);
      if (!name) throw new Error(`"${p}" isn't a key hotkeys can use. Use letters, numbers, F1–F24, the number pad, arrows, Home, End, Page Up/Down, Insert, Delete or Space.`);
      if (c.key) throw new Error('A hotkey has one key plus Ctrl, Alt, Shift or Win.');
      c.key = name;
    }
  }
  if (!c.key) throw new Error('Press the hotkey: Ctrl, Alt, Shift or Win plus one key.');
  // A bare key would fire while you type in a game or chat. F13–F24 (no keyboard has them; Stream Decks send them) are fine alone.
  const bareOk = /^F(1[3-9]|2[0-4])$/.test(c.key);
  if (!c.ctrl && !c.alt && !c.win && !bareOk && !(c.shift && /^F\d+$/.test(c.key))) {
    throw new Error('Add Ctrl, Alt or Win to the key, so it never fires while you type.');
  }
  return c;
}

export const sameCombo = (a: Combo, b: Combo) =>
  a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.win === b.win;

/** Windows RegisterHotKey: modifier flags and virtual-key code. */
export function windowsKey(c: Combo): { mods: number; vk: number } {
  return { mods: (c.alt ? 1 : 0) | (c.ctrl ? 2 : 0) | (c.shift ? 4 : 0) | (c.win ? 8 : 0), vk: KEYS[c.key].vk };
}

/** Electron accelerator, e.g. "Control+Alt+F12". */
export function electronKey(c: Combo, platform = process.platform): string {
  return [c.ctrl && 'Control', c.alt && 'Alt', c.shift && 'Shift', c.win && (platform === 'darwin' ? 'Command' : 'Super'), KEYS[c.key].electron].filter(Boolean).join('+');
}

/** A binding from OBS's settings ({"control":true,"key":"OBS_KEY_1"}), or null for keys we don't use. */
export function fromObs(b: any): Combo | null {
  const key = OBS_TO_KEY.get(String(b?.key ?? ''));
  if (!key) return null;
  return { ctrl: Boolean(b.control), alt: Boolean(b.alt), shift: Boolean(b.shift), win: Boolean(b.command), key };
}
