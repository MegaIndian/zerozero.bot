// Hotkey combos: reading what people type ("ctrl + alt+f12"), showing it back,
// and turning it into what Windows, Electron and OBS each expect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, comboText, electronKey, fromObs, parseCombo, sameCombo, windowsKey } from '../src/keys.ts';

// ---------- reading combos ----------
test('reads a combo in any order, with spaces and capitals', () => {
  assert.deepEqual(parseCombo('ctrl + alt+f12'), { ctrl: true, alt: true, shift: false, win: false, key: 'F12' });
  assert.deepEqual(parseCombo('F12+ALT+Ctrl'), { ctrl: true, alt: true, shift: false, win: false, key: 'F12' });
  assert.deepEqual(parseCombo('  Ctrl + Shift + num1 '), { ctrl: true, alt: false, shift: true, win: false, key: 'Num1' });
  assert.deepEqual(parseCombo('SHIFT+CTRL+o'), { ctrl: true, alt: false, shift: true, win: false, key: 'O' });
  assert.deepEqual(parseCombo('ctrl+pageup'), { ctrl: true, alt: false, shift: false, win: false, key: 'PageUp' });
  assert.deepEqual(parseCombo('alt+space'), { ctrl: false, alt: true, shift: false, win: false, key: 'Space' });
  assert.deepEqual(parseCombo('ctrl+ctrl+f12'), { ctrl: true, alt: false, shift: false, win: false, key: 'F12' });
});

test('modifier names people use for the same key mean the same thing', () => {
  const win = { ctrl: false, alt: false, shift: false, win: true, key: 'A' };
  for (const m of ['win', 'cmd', 'command', 'super', 'meta']) assert.deepEqual(parseCombo(`${m}+a`), win, m);
  assert.deepEqual(parseCombo('control+a'), { ctrl: true, alt: false, shift: false, win: false, key: 'A' });
  assert.deepEqual(parseCombo('option+a'), { ctrl: false, alt: true, shift: false, win: false, key: 'A' });
});

test('refuses a bare key, two keys, an unknown key and nothing at all', () => {
  for (const bare of ['a', 'A', '1', 'space', 'num1', 'F1', 'F12', 'shift+a', 'shift+1']) {
    assert.throws(() => parseCombo(bare), /Add Ctrl, Alt or Win to the key/, bare);
  }
  for (const two of ['ctrl+a+b', 'a+b', 'ctrl+f12+num1']) {
    assert.throws(() => parseCombo(two), /one key plus Ctrl, Alt, Shift or Win/, two);
  }
  for (const unknown of ['ctrl+foo', 'ctrl+F25', 'ctrl+spacebar']) {
    assert.throws(() => parseCombo(unknown), /isn't a key hotkeys can use/, unknown);
  }
  for (const none of ['', '   ', 'ctrl+', 'ctrl+alt', 'shift', null, undefined]) {
    assert.throws(() => parseCombo(none), /Press the hotkey/, String(none));
  }
});

test('F13 to F24 can be used alone, F1 to F12 cannot', () => {
  for (let i = 13; i <= 24; i++) {
    const combo = { ctrl: false, alt: false, shift: false, win: false, key: `F${i}` };
    assert.deepEqual(parseCombo(`F${i}`), combo);
    assert.deepEqual(parseCombo(`f${i}`), combo);
  }
  for (let i = 1; i <= 12; i++) assert.throws(() => parseCombo(`F${i}`), /Add Ctrl, Alt or Win to the key/, `F${i}`);
  assert.deepEqual(parseCombo('shift+F1'), { ctrl: false, alt: false, shift: true, win: false, key: 'F1' });
  assert.deepEqual(parseCombo('shift+F24'), { ctrl: false, alt: false, shift: true, win: false, key: 'F24' });
});

// ---------- writing combos ----------
test('comboText always writes modifiers in the same order', () => {
  assert.equal(comboText(parseCombo('ctrl+alt+f12')), 'Ctrl+Alt+F12');
  assert.equal(comboText(parseCombo('f12+shift+alt+ctrl')), 'Ctrl+Alt+Shift+F12');
  assert.equal(comboText(parseCombo('cmd+shift+a')), 'Shift+Win+A');
  assert.equal(comboText(parseCombo('win+alt+ctrl+F13')), 'Ctrl+Alt+Win+F13');
  assert.equal(comboText(parseCombo('F13')), 'F13');
  assert.equal(comboText(parseCombo('ctrl+num1')), 'Ctrl+Num1');
});

test('comboText and parseCombo round-trip', () => {
  for (const text of ['Ctrl+Alt+F12', 'Ctrl+Shift+Num1', 'Alt+Space', 'Win+A', 'F13', 'Ctrl+Alt+Shift+Win+Delete']) {
    const c = parseCombo(text);
    assert.equal(comboText(c), text);
    assert.ok(sameCombo(parseCombo(comboText(c)), c), text);
  }
});

test('sameCombo compares the key and every modifier', () => {
  assert.equal(sameCombo(parseCombo('ctrl+shift+a'), parseCombo('shift+ctrl+a')), true);
  assert.equal(sameCombo(parseCombo('cmd+a'), parseCombo('win+a')), true);
  assert.equal(sameCombo(parseCombo('ctrl+a'), parseCombo('ctrl+b')), false);
  assert.equal(sameCombo(parseCombo('ctrl+a'), parseCombo('alt+a')), false);
  assert.equal(sameCombo(parseCombo('ctrl+a'), parseCombo('ctrl+shift+a')), false);
  assert.equal(sameCombo(parseCombo('F13'), parseCombo('F14')), false);
});

// ---------- Windows ----------
test('windowsKey sets the modifier flags and the virtual-key code', () => {
  assert.deepEqual(windowsKey(parseCombo('ctrl+alt+f12')), { mods: 3, vk: 0x7b });
  assert.deepEqual(windowsKey(parseCombo('alt+a')), { mods: 1, vk: 0x41 });
  assert.deepEqual(windowsKey(parseCombo('ctrl+a')), { mods: 2, vk: 0x41 });
  assert.deepEqual(windowsKey(parseCombo('shift+F1')), { mods: 4, vk: 0x70 });
  assert.deepEqual(windowsKey(parseCombo('win+a')), { mods: 8, vk: 0x41 });
  assert.deepEqual(windowsKey(parseCombo('ctrl+alt+shift+win+a')), { mods: 15, vk: 0x41 });
  assert.deepEqual(windowsKey(parseCombo('ctrl+shift+num0')), { mods: 6, vk: 0x60 });
  assert.deepEqual(windowsKey(parseCombo('F13')), { mods: 0, vk: 0x7c });
});

test('every key has the right virtual-key code', () => {
  for (let i = 0; i < 26; i++) assert.equal(windowsKey(parseCombo(`ctrl+${String.fromCharCode(65 + i)}`)).vk, 0x41 + i);
  for (let i = 0; i <= 9; i++) {
    assert.equal(windowsKey(parseCombo(`ctrl+${i}`)).vk, 0x30 + i, `digit ${i}`);
    assert.equal(windowsKey(parseCombo(`ctrl+num${i}`)).vk, 0x60 + i, `Num${i}`);
  }
  for (let i = 1; i <= 24; i++) assert.equal(windowsKey(parseCombo(`ctrl+F${i}`)).vk, 0x6f + i, `F${i}`);
  const named: Record<string, number> = {
    Space: 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24, Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28, Insert: 0x2d, Delete: 0x2e,
  };
  for (const [key, code] of Object.entries(named)) assert.equal(windowsKey(parseCombo(`ctrl+${key}`)).vk, code, key);
  const expected = [
    ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
    ...Array.from({ length: 10 }, (_, i) => String(i)),
    ...Array.from({ length: 10 }, (_, i) => `Num${i}`),
    ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
    ...Object.keys(named),
  ];
  assert.deepEqual(Object.keys(KEYS).sort(), expected.sort());
});

// ---------- Electron ----------
test('electronKey writes the names Electron expects', () => {
  assert.equal(electronKey(parseCombo('ctrl+alt+f12')), 'Control+Alt+F12');
  assert.equal(electronKey(parseCombo('shift+ctrl+o')), 'Control+Shift+O');
  assert.equal(electronKey(parseCombo('cmd+shift+a')), 'Shift+Super+A');
  assert.equal(electronKey(parseCombo('ctrl+alt+shift+win+num1')), 'Control+Alt+Shift+Super+num1');
  assert.equal(electronKey(parseCombo('F13')), 'F13');
  assert.equal(electronKey(parseCombo('alt+space')), 'Alt+Space');
  assert.equal(electronKey(parseCombo('ctrl+pageup')), 'Control+PageUp');
  assert.equal(electronKey(parseCombo('ctrl+down')), 'Control+Down');
  assert.equal(electronKey(parseCombo('ctrl+1')), 'Control+1');
  assert.equal(electronKey(parseCombo('ctrl+num0')), 'Control+num0');
});

// ---------- OBS ----------
test('fromObs reads OBS bindings and keeps the modifiers', () => {
  assert.deepEqual(fromObs({ control: true, key: 'OBS_KEY_F12' }), { ctrl: true, alt: false, shift: false, win: false, key: 'F12' });
  assert.deepEqual(fromObs({ control: true, alt: true, shift: true, command: true, key: 'OBS_KEY_A' }), { ctrl: true, alt: true, shift: true, win: true, key: 'A' });
  assert.deepEqual(fromObs({ key: 'OBS_KEY_NUM1' }), { ctrl: false, alt: false, shift: false, win: false, key: 'Num1' });
  assert.deepEqual(fromObs({ command: true, key: 'OBS_KEY_SPACE' }), { ctrl: false, alt: false, shift: false, win: true, key: 'Space' });
  assert.deepEqual(fromObs({ control: true, key: 'OBS_KEY_PAGEDOWN' }), { ctrl: true, alt: false, shift: false, win: false, key: 'PageDown' });
});

test('fromObs returns null for keys it does not know', () => {
  const unknown = [null, undefined, {}, { key: '' }, { key: 'OBS_KEY_NOPE' }, { key: 'OBS_KEY_F25' }, { key: 'A' }, { key: 1 }, { control: true, key: 'OBS_KEY_UNKNOWN' }];
  for (const b of unknown) assert.equal(fromObs(b), null, JSON.stringify(b));
});

test('every key in the table has its own OBS and Electron name', () => {
  const obsNames = new Set<string>();
  const electronNames = new Set<string>();
  for (const [name, info] of Object.entries(KEYS)) {
    assert.equal(obsNames.has(info.obs), false, `duplicate OBS name for ${name}`);
    obsNames.add(info.obs);
    assert.equal(electronNames.has(info.electron), false, `duplicate Electron name for ${name}`);
    electronNames.add(info.electron);
    const combo = fromObs({ control: true, key: info.obs });
    assert.deepEqual(combo, { ctrl: true, alt: false, shift: false, win: false, key: name });
    assert.equal(comboText(combo!), `Ctrl+${name}`);
    assert.equal(electronKey(combo!), `Control+${info.electron}`);
    assert.equal(windowsKey(combo!).vk, info.vk);
  }
});
