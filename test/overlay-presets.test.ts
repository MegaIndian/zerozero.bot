import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, changePreset, current, linkFor, loadPresets } from '../public/overlay-presets.js';

const origin = 'http://127.0.0.1:54873';

test('the old look becomes Main once and fresh overlays start with defaults', () => {
  const state = loadPresets(null, { size: 26, chat: 'group-1' });
  const main = current(state);
  assert.deepEqual(main.look, { ...DEFAULTS, size: 26, chat: 'group-1' });
  changePreset(state, 'new', '  Break  ');
  assert.equal(current(state).name, 'Break');
  assert.deepEqual(current(state).look, DEFAULTS);
  const restored = loadPresets(JSON.stringify(state), { size: 17 });
  assert.deepEqual(restored, state);
  restored.active = main.id;
  assert.deepEqual(current(restored), main);
});

test('copies, edits, resets and removal keep unrelated looks and OBS snapshots intact', () => {
  const state = loadPresets(null, { bg: 'custom', bgColor: '#112233', viewers: true,
    text: '#123456', shadow: false, size: 24, chat: 'group & friends' });
  const main = current(state);
  const link = () => linkFor(current(state).look, state.active, origin);
  const first = link();
  changePreset(state, 'duplicate', 'Second');
  assert.deepEqual(current(state).look, main.look);
  assert.notEqual(link(), first);
  const copy = link();
  changePreset(state, 'rename', 'Private label');
  assert.equal(link(), copy);
  Object.assign(current(state).look, DEFAULTS);
  assert.notEqual(link(), copy);
  changePreset(state, 'remove');
  assert.equal(link(), first);
  const query = new URL(first).searchParams;
  assert.deepEqual(Object.fromEntries(query), { overlay: '1', preset: main.id,
    chat: 'group & friends', viewers: '1', bg: '112233', text: '123456', size: '24', shadow: '0' });
  assert.equal(linkFor(DEFAULTS, undefined, origin), origin + '/?overlay=1');
});

test('rejects blank, excessive and duplicate names, last removal and broken storage', () => {
  const state = loadPresets(null, {});
  assert.throws(() => changePreset(state, 'remove'));
  for (const name of [' ', 'a'.repeat(49), ' main ']) {
    assert.throws(() => changePreset(state, 'duplicate', name));
  }
  changePreset(state, 'new', 'Break');
  assert.throws(() => changePreset(state, 'rename', 'MAIN'));
  assert.equal(current(state).name, 'Break');
  assert.throws(() => loadPresets('{', {}));
  assert.throws(() => loadPresets('{"items":[]}', {}));
});
