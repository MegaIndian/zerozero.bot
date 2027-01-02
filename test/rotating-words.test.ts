import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { rotatingWords } from '../src/rotating-words.ts';
import type { ForbiddenEvent } from '../src/forbidden.ts';

function fixture(t: TestContext, commands: string[] = []) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 100_000 });
  const dir = mkdtempSync(join(tmpdir(), 'zzb-rotation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const events: ForbiddenEvent[] = [];
  const mic = { on: true };
  const open = () => rotatingWords(dir, () => mic.on, e => events.push(e), () => commands);
  const game = open();
  let index = 0;
  const say = (text: string, extra = {}) => {
    t.mock.timers.tick(1);
    game.hear({ text, sentence: 'mic:' + ++index, t: Date.now(), stage: 'final', tts: false, ...extra });
  };
  return { mic, events, open, game, say };
}

test('rotates one oldest word per window, skipping the current list, TTS, duplicates and partials', t => {
  const { game, say, mic, events } = fixture(t);
  assert.equal(game.state().running, false);
  const initial = game.snapshot();
  assert.equal(initial.words.length, 10);
  assert.equal(initial.next, Date.now() + 300_000);
  say('storm storm storm', { stage: 'talking' });
  say('rain rain rain', { tts: true });
  say('shield river shield river boss boss boss');
  say('echo echo echo', { sentence: 'mic:3' });
  t.mock.timers.tick(initial.next - Date.now() - 1);
  assert.deepEqual(game.snapshot().words, initial.words);
  t.mock.timers.tick(1);
  const rotated = [...initial.words.slice(1), 'shield'];
  assert.deepEqual(game.snapshot().words, rotated);
  t.mock.timers.tick(300_000);
  assert.deepEqual(game.snapshot().words, rotated);
  mic.on = false;
  t.mock.timers.tick(1000);
  assert.equal(game.state().running, false);
  assert.deepEqual(events.at(-1), { type: 'forbidden-state', running: false });
  mic.on = true;
  assert.deepEqual(game.snapshot().words, rotated);
  assert.equal(game.state().running, true);
  game.stop();
});

test('a fresh final emits one paired death event and respects the cooldown', t => {
  const { game, say, events } = fixture(t);
  game.check();
  say('rolling bosses');
  say('heal', { t: Date.now() - 50 });
  say('roll', { tts: true });
  say('BOSS! Dodge.');
  assert.deepEqual(events, [
    { type: 'forbidden-state', running: true },
    { type: 'forbidden-hit', sentence: 'mic:4', t: Date.now(), trigger: 'death' },
  ]);
  assert.equal(game.snapshot().hit, 'boss');
  say('heal');
  t.mock.timers.tick(5000);
  assert.equal(game.snapshot().hit, '');
  say('boss', { sentence: 'mic:4' });
  assert.equal(events.length, 2);
  say('shield heal');
  assert.equal(events.length, 3);
  game.stop();
});

test('validates edits, rejects stale revisions, persists setup and keeps live counts on styling changes', t => {
  const { game, say, open, mic } = fixture(t);
  const first = { op: 'save', revision: game.snapshot().revision };
  for (const bad of [{ minutes: 0 }, { color: 'url()' }, { words: ['rain','Rain'] }, { words: [] }, { title: '' }])
    assert.throws(() => game.control({ ...first, ...bad }));
  assert.throws(() => game.control({ ...first, op: 'start' }));
  const s = game.control({ ...first, words: ['one', 'two'], minutes: 1 });
  assert.throws(() => game.control(first));
  say('moon');
  game.control({ op: 'save', revision: s.revision, title: 'Avoid', color: '#123456' });
  t.mock.timers.tick(60_000);
  assert.deepEqual(game.snapshot().words, ['two', 'moon']);
  game.stop();
  mic.on = false;
  const fresh = open().snapshot();
  assert.deepEqual(fresh.words, ['one', 'two']);
  assert.equal(fresh.color, '#123456');
  assert.equal(fresh.title, 'Avoid');
  assert.equal(fresh.next, 0);
});

test('voice controls are safe on startup, after rotation and when added mid-window', t => {
  const commands = ['forward', 'back', 'left', 'right', 'evade', 'drink', 'jump', 'lock on', 'interact', 'crouch', 'next potion', 'next spell'];
  const { game, say, events } = fixture(t, commands);
  const start = game.snapshot();
  assert.equal(start.words.length, 10);
  assert(!start.words.includes('jump'));
  say(commands.join(' ').toUpperCase());
  say('jump jump next next lock on');
  say('horse horse grace');
  commands.push('horse', 'boss');
  say('boss');
  t.mock.timers.tick(300_000);
  const end = game.snapshot();
  assert.equal(end.words.at(-1), 'grace');
  assert.equal(new Set(end.words).size, 10);
  assert(!end.words.some(w => commands.join(' ').split(' ').includes(w)));
  assert.equal(events.filter(e => e.type === 'forbidden-hit').length, 0);
  say('grace');
  assert.equal(game.snapshot().hit, 'grace');
  game.stop();
});
