import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Listener } from '../src/voice-triggers.ts';
import { actionsState, cleanPlan, controlTriggers, hearForActions, initVoiceActions, reloadVoiceActions, setActionsOn,
  setVoiceTestDeps, triggerState, viewerState } from '../src/voice-actions.ts';
import { heard, initVoice, onVoice, saveVoice, voiceState, type VoiceLine } from '../src/voice.ts';
import { setActive } from '../src/profiles.ts';

function line(sentence: string, text: string, stage: VoiceLine['stage'] = 'final', tts = false): VoiceLine {
  return { sentence, text, stage, tts, t: 0 };
}
const trigger = { id: 'hit', name: 'Strike', group: 'penalty', enabled: true, once: true, kind: 'challenge' };
const action = (id: string, step: object) => ({ id, name: id, step });
function sample() {
  return {
    actions: [action('count', { type: 'counter', id: 'attempts', by: 1 }), action('wait', { type: 'wait', ms: 30 }),
      action('tap', { type: 'key', combo: 'Shift+X', window: 'TestTarget', holdMs: 100 }),
      action('sound', { type: 'buzzer' }), action('show', { type: 'overlay', message: 'Penalty' })],
    groups: [{ id: 'penalty', name: 'Penalty', steps: ['count', 'wait', 'tap', 'sound', 'show'] }],
    triggers: [trigger],
    lists: [{ id: 'pool', name: 'Seeds', entries: ['red', 'green', 'blue', 'white', 'gold', 'gray', 'dark red', 'RED'] }],
    exclude: ['gray', 'the'],
    challenge: { pool: 'pool', start: 5, max: 10, minutes: 10, mode: 'frequent' },
  };
}

test('five hidden words, interval counts, TTS, duplicate finals, oldest rotation and no empty rotation', () => {
  const l = new Listener(cleanPlan(sample()));
  l.start(0);
  const first = l.active[0];
  assert.deepEqual([...l.active].sort(), ['blue', 'gold', 'green', 'red', 'white']);
  l.hear(line('a', 'false false false', 'talking'), 1);
  l.hear(line('a', 'once', 'pause'), 2);
  l.hear(line('a', 'once'), 3);
  l.hear(line('a', 'once once once'), 4);
  l.hear(line('b', 'noise', 'talking', true), 5);
  l.hear(line('b', 'noise noise noise'), 6);
  l.hear(line('c', 'the the the winner winner'), 7);
  assert.equal(l.tick(599999), undefined);
  assert.equal(l.tick(600000), true);
  assert.equal(l.active.at(-1), 'winner');
  assert.equal(l.tick(1200000), false);
  assert.equal(l.add('word', 'gray'), false);
  assert.equal(l.add('word', 'you'), false);
  for (const word of ['one', 'two', 'three', 'four', 'five']) assert(l.add('word', word));
  assert.equal(l.active.length, 10);
  assert(!l.active.includes(first));
  assert.equal(l.add('random'), true);
  assert.equal(l.active.at(-1), first);
});

test('random schedule and manual mode honor the cap and excluded starting words', () => {
  const p = sample();
  p.challenge = { ...p.challenge, start: 2, max: 2, mode: 'random' };
  const l = new Listener(cleanPlan(p));
  l.start(0);
  const old = [...l.active];
  assert(l.tick(600000));
  assert.equal(l.active[0], old[1]);
  assert(!old.includes(l.active[1]));
  p.challenge.mode = 'manual';
  const manual = new Listener(cleanPlan(p));
  manual.start(0);
  assert.equal(manual.next, 0);
  assert.equal(manual.tick(100000000), undefined);
  p.exclude = ['red', 'green', 'gray', 'blue', 'white'];
  assert.throws(() => new Listener(cleanPlan(p)).start(0), /eligible/);
});

test('whole words, exact phrases, list tags, once/rearm, cooldown and rolling frequency', () => {
  const p = cleanPlan({ ...sample(), triggers: [
    { ...trigger, kind: 'phrase', phrase: 'big jump' },
    { ...trigger, id: 'colors', kind: 'list', list: 'pool', once: false, cooldown: 5 },
    { ...trigger, id: 'freq', kind: 'frequency', phrase: 'up', count: 3, seconds: 10 },
  ] });
  const l = new Listener(p);
  const ids = (t: number, s: string) => l.hear(line(String(t), s), t).map(r => r.id);
  assert.deepEqual(ids(0, 'big jumps redder gray up'), []);
  assert.deepEqual(ids(10000, 'big, JUMP! red up up'), ['hit', 'colors']);
  assert.deepEqual(ids(10001, 'big jump red up'), ['freq']);
  assert.deepEqual(ids(15000, 'red'), ['colors']);
  l.rearm();
  assert.deepEqual(ids(15001, 'big jump'), ['hit']);
});

test('reject arbitrary steps, unsafe keys, reference errors and oversized groups', () => {
  const p = sample();
  for (const step of [{ type: 'shell', command: 'invalid' }, { type: 'key', combo: 'X' },
    { type: 'key', combo: 'Win+R', window: 'test' }, { type: 'wait', ms: -1 }])
    assert.throws(() => cleanPlan({ ...p, actions: [action('count', step)] }), /pick|process|key|whole number/i);
  for (const steps of [['missing'], [], Array(33).fill('count')])
    assert.throws(() => cleanPlan({ ...p, groups: [{ ...p.groups[0], steps }] }), /saved actions/);
  assert.throws(() => cleanPlan({ ...p, challenge: { ...p.challenge, max: 4 } }), /whole number/);
});

const control = (op: string, more = {}) => controlTriggers({ revision: triggerState().revision, op, id: 'penalty', ...more });
let serial = 0;
async function fire() {
  hearForActions(line('mock' + ++serial, 'run'));
  await delay(1);
}
async function setup() {
  await initVoiceActions(() => {}, () => true);
  await setActionsOn(true);
  const plan = { ...sample(), triggers: [{ ...trigger, kind: 'phrase', phrase: 'run', once: false }, { ...trigger, id: 'hidden' }] };
  await control('save', { plan });
}
test('mocked native sequence, dry run, busy guard, failure stops later steps, cancellation and emergency stop', async () => {
  await setup();
  const did: string[] = [];
  setVoiceTestDeps({ checkTarget: async () => {}, bumpCounter: async () => did.push('count'), pressKey: async (c, ms, name, strict) => did.push([c.key, c.shift, ms, name, strict].join(' ')) });
  await control('dry');
  assert.deepEqual(did, []);
  assert.match(triggerState().history![0].text, /30 ms/);
  await fire();
  await fire();
  assert.deepEqual(did, ['count']);
  await delay(70);
  assert.deepEqual(did, ['count', 'X true 100 TestTarget true']);
  assert.equal(viewerState().banner, 'Penalty');
  assert(viewerState().buzz);
  await control('cancel');
  setVoiceTestDeps({ checkTarget: async () => {}, bumpCounter: async () => did.push('count'), pressKey: async () => { throw new Error('lost focus'); } });
  await fire();
  await delay(60);
  assert.equal(viewerState().banner, '');
  assert.match(triggerState().history![0].text, /step 3/);
  await fire();
  await control('cancel');
  await delay(45);
  assert.equal(triggerState().running, false);
  assert.equal(triggerState().history![0].text, 'Cancelled');
  await fire();
  await control('stop');
  assert.equal(actionsState().on, false);
  await assert.rejects(control('run'), /Enable/);
  assert.deepEqual(viewerState(), {});
});

test('hidden speech never reaches live text, logs, saved plan response or ordinary events', async () => {
  const events: unknown[] = [];
  await initVoice(e => events.push(e), () => true, () => false);
  assert.equal(triggerState().listening, false);
  await saveVoice({ on: true });
  onVoice(hearForActions);
  await setup();
  let executions = 0;
  setVoiceTestDeps({ checkTarget: async () => {}, bumpCounter: async () => executions++, pressKey: async () => {} });
  await control('start');
  assert.equal(triggerState(true).plan, undefined);
  const word = viewerState().words![0];
  for (const sentence of ['a', 'a', 'b']) heard({ clientId: 'mock', sentence, text: word, stage: 'final' });
  await delay(60);
  assert.equal(executions, 1);
  assert.equal(viewerState().violation, word);
  assert.deepEqual(voiceState().recent, []);
  assert.deepEqual(actionsState().log, []);
  assert(!JSON.stringify([events, triggerState(true)]).includes('"' + word + '"'));
  await control('rearm');
  heard({ clientId: 'mock', sentence: 'c', text: word, stage: 'final' });
  await delay(60);
  assert.equal(executions, 2);
  await control('end');
  assert.deepEqual(viewerState().words, []);
});

test('switching profiles cancels pending steps, rejects stale editors and reloads only saved settings', async () => {
  await setup();
  const before = triggerState(true);
  let presses = 0;
  setVoiceTestDeps({ checkTarget: async () => {}, bumpCounter: async () => {}, pressKey: async () => presses++ });
  await fire();
  setActive('test');
  await reloadVoiceActions();
  await delay(60);
  assert.equal(presses, 0);
  assert.deepEqual(triggerState(true).plan!.actions, []);
  assert.deepEqual(triggerState().history, []);
  await assert.rejects(controlTriggers({ op: 'save', plan: before.plan, revision: before.revision }), /Reopen/);
  setActive('stream');
  await reloadVoiceActions();
  assert.deepEqual(triggerState(true).plan, before.plan);
  assert.equal(triggerState().size, 0);
});

test('focus is checked before non-key steps, and cancellation interrupts a manual countdown', async () => {
  await setup();
  const calls: string[] = [];
  setVoiceTestDeps({
    checkTarget: async target => { calls.push(target); throw new Error('Focus lost'); },
    pressKey: async () => calls.push('key'),
    bumpCounter: async () => calls.push('counter'),
  });
  await fire();
  assert.deepEqual(calls, ['TestTarget']);
  assert.match(triggerState().history![0].text, /step 1/);
  await control('run');
  await control('cancel');
  await delay(10);
  assert.equal(triggerState().running, false);
  assert.deepEqual(calls, ['TestTarget']);
});

test('targets cannot be mixed and a rejected match leaves a once trigger armed', () => {
  const p = sample();
  p.actions.push(action('other', { type: 'key', combo: 'X', window: 'Elsewhere' }));
  p.groups[0].steps.push('other');
  assert.throws(() => cleanPlan(p), /same target/);
  const l = new Listener(cleanPlan(sample()));
  l.start(0);
  l.hear(line('1', l.active[0]), 1, () => false);
  assert.equal(l.spent, 0);
  assert.equal(l.hear(line('2', l.active[0]), 2).length, 1);
  assert.equal(l.spent, 1);
});
