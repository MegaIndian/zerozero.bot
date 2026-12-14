// Keys the desktop app keeps for itself (the Game overlay key) and OBS hotkeys can't take each other's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCombo } from '../src/hotkeys.ts';

test('a key the app keeps is taken for everyone but itself', async () => {
  assert.equal((await checkCombo('Ctrl+Shift+O')).taken, null);
  (globalThis as any).zzbReservedHotkeys = () => [{ id: 'game-overlay', combo: 'Ctrl+Shift+O', what: 'Game overlay on and off' }];
  assert.match((await checkCombo('Shift+Ctrl+O')).taken ?? '', /Game overlay/);
  assert.equal((await checkCombo('Ctrl+Shift+O', 'game-overlay')).taken, null);
  assert.equal((await checkCombo('Ctrl+Shift+P')).taken, null);
  (globalThis as any).zzbReservedHotkeys = () => { throw new Error('no app'); };
  assert.equal((await checkCombo('Ctrl+Shift+O')).taken, null);
});
