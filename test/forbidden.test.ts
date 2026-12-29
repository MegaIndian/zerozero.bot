import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach } from 'node:test';
import { forbiddenChallenge, type ForbiddenEvent } from '../src/forbidden.ts';
import type { VoiceLine } from '../src/voice.ts';

const sample = ['River stone', 'Rain cloud | LOSE_HP', 'Moon light | lose_hp', 'Green field | second-wind'];
const save = (list = sample, intervalSeconds = 60) => ({ action: 'save', list, intervalSeconds });
const start = { action: 'start' };
const skip = { action: 'skip' };
const stop = { action: 'stop' };
const scratch = new Set<string>();
afterEach(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  scratch.clear();
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'zzb-forbidden-'));
  scratch.add(dir);
  const events: ForbiddenEvent[] = [];
  const mic = { enabled: true };
  const open = () => forbiddenChallenge(dir, () => mic.enabled, event => events.push(event));
  return { dir, events, mic, open, game: open() };
}

test('blank by default and only the editable list and interval persist across restarts', () => {
  const { game, dir, open } = fixture();
  assert.deepEqual(game.status().list, []);
  assert.equal(game.status().intervalSeconds, 60);
  game.change(save([]));
  assert.throws(() => game.change(start));
  game.change(save(['solo']));
  assert.throws(() => game.change(start));
  const list = ['River stone', 'Rain cloud | lose_hp', 'Moon light | lose_hp', 'Green field | second-wind'];
  assert.deepEqual(game.change(save(sample, 3600)).list, list);
  const running = game.change(start);
  assert.deepEqual(Object.keys(running).sort(), ['count','endsAt','hits','intervalSeconds','revision','running','serverTime']);
  assert.deepEqual(Object.keys(game.overlay()).sort(), ['endsAt','hits','intervalSeconds','running','serverTime','trigger','word']);
  assert.throws(() => game.change(save([])));
  assert.throws(() => game.change(start));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'forbidden.json'), 'utf8')), { list, intervalSeconds: 3600 });
  assert.equal(open().status().running, false);
  assert.deepEqual(open().status().list, list);
  game.change(stop);
  assert.equal(game.overlay().word, '');
  assert.equal(game.overlay().trigger, '');
  assert.equal(game.overlay().endsAt, 0);
  assert.throws(() => game.change(skip));
});

test('reject duplicates, malformed routes, invalid ranges and excessive lists without echoing input', () => {
  const { game } = fixture();
  game.change(save(['keep', 'this'], 5));
  for (const list of [
    ['Café   noir | same', 'CAFE\u0301—noir | different'], ["we're", 'were'],
    ['red fox', 'RED, FOX!'], ['red fox |'], ['red fox || a'], ['red fox | a b'],
    ['red fox | -oops'], ['red fox | Á'], ['red fox | ' + 'a'.repeat(33)],
    ['red fox\nsecond'], ['!'], ['a'.repeat(121)],
  ]) assert.throws(() => game.change(save(list)), (e: Error) => !e.message.includes('red fox'));
  for (const interval of [0, 4, 5.1, 3601, Infinity]) assert.throws(() => game.change(save(sample, interval)));
  assert.equal(game.status().intervalSeconds, 5);
  assert.deepEqual(game.status().list, ['keep', 'this']);
  const many = Array.from({ length: 5000 }, (_, i) => 'Item ' + i);
  assert.equal(game.change(save(many)).count, 5000);
  assert.throws(() => game.change(save([...many, 'extra'])));
  game.change(start);
  const cycle = new Set([game.overlay().word]);
  for (let i = 1; i < 5000; i++) {
    game.change(skip);
    cycle.add(game.overlay().word);
  }
  assert.equal(cycle.size, 5000);
  game.change(stop);
});

test('the clock and skips draw without replacement and never repeat at a shuffle boundary', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const { game, events } = fixture();
  game.change(save(sample, 5));
  game.change(start);
  let previous = '';
  for (let lap = 0; lap < 20; lap++) {
    const cycle = new Set<string>();
    for (let i = 0; i < sample.length; i++) {
      const view = game.overlay();
      assert.notEqual(view.word, previous);
      assert.equal(view.endsAt, Date.now() + 5000);
      previous = view.word;
      cycle.add(previous);
      t.mock.timers.tick(4999);
      assert.equal(game.overlay().word, previous);
      if (i % 2) game.change(skip);
      else t.mock.timers.tick(1);
    }
    assert.equal(cycle.size, sample.length);
  }
  game.change(stop);
  t.mock.timers.tick(60000);
  assert.deepEqual(events, [{ type: 'forbidden-state', running: true }, { type: 'forbidden-state', running: false }]);
});

test('only a fresh, complete, non-TTS phrase scores once, then cooldown and the next word apply', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const { game, events, mic } = fixture();
  game.change(save());
  mic.enabled = false;
  assert.throws(() => game.change(start));
  mic.enabled = true;
  game.change(start);
  const { word, trigger } = game.overlay();
  let serial = 0;
  const say = (extra: Partial<VoiceLine> = {}) => {
    t.mock.timers.tick(1);
    game.hear({ stage: 'final', sentence: 'mic:' + ++serial, text: game.overlay().word, t: Date.now(), tts: false, ...extra });
  };
  t.mock.timers.tick(16_000);
  say({ t: 100001 }); // Over 15 seconds old.
  say({ t: Date.now() + 200 });
  say({ stage: 'talking' });
  say({ stage: 'pause' });
  say({ text: 'a' + word });
  say({ text: word + 's' });
  say({ tts: true, sentence: 'mic:tts' });
  say({ sentence: 'mic:tts' });
  say({ t: Date.now() - 100 });
  assert.equal(game.status().hits, 0);
  const phrase = word.toUpperCase().replace(' ', '...  ');
  say({ text: 'before ' + phrase + ', ' + word + ' after', sentence: 'mic:scored' });
  const first = Date.now();
  assert.deepEqual(events[1], { type: 'forbidden-hit', sentence: 'mic:scored', t: first, trigger });
  assert.notEqual(game.overlay().word, word);
  say({ t: first - 5 });
  say({ sentence: 'mic:cooldown' });
  t.mock.timers.tick(2500);
  say({ sentence: 'mic:scored' });
  say({ sentence: 'mic:cooldown' });
  say({ t: first + 1000 }); // Started in the cooldown but finished after it.
  assert.equal(game.status().hits, 1);
  say();
  assert.equal(game.status().hits, 2);
  t.mock.timers.tick(3000);
  const early = Date.now();
  game.change(skip);
  say({ t: early });
  assert.equal(game.status().hits, 2);
  mic.enabled = false;
  say();
  mic.enabled = true;
  assert.equal(game.status().running, false);
  assert.deepEqual(events.at(-1), { type: 'forbidden-state', running: false });
});

test('expired listener disarms without polling and a restarted listener can reuse its sentence counter', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const { game, mic, events } = fixture();
  game.change(save(['apple', 'pear'], 3600));
  game.change(start);
  const say = (at: number) => game.hear({ stage: 'final', sentence: 'mic:1', text: game.overlay().word, t: at, tts: false });
  t.mock.timers.tick(10);
  const old = Date.now();
  say(old);
  assert.deepEqual(events[1], { type: 'forbidden-hit', sentence: 'mic:1', t: old, trigger: 'forbidden' });
  mic.enabled = false;
  t.mock.timers.tick(3000);
  assert.deepEqual(events.at(-1), { type: 'forbidden-state', running: false });
  mic.enabled = true;
  assert.equal(game.status().running, false);
  game.change(start);
  t.mock.timers.tick(100);
  say(old);
  assert.equal(game.status().hits, 0);
  say(Date.now());
  assert.equal(game.status().hits, 1);
  game.stop();
});
