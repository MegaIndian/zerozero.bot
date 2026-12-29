import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { activeProfile, createProfile, setActive } from '../src/profiles.ts';
import { registerMoonshine, registerStreamMoonshine } from '../desktop/moonshine.mjs';
import { cleanVoice, heard, initVoice, listenerSettings, reloadVoice, onVoice, restrictVoice, saveSaving, saveVoice,
  transcriptDays, voiceState, voiceSwitched, type VoiceLine } from '../src/voice.ts';

test('Small Streaming uses the same permission and final-only archive as other Voice models', async () => {
  assert.equal(cleanVoice({}).speechModel, 'auto');
  assert.equal(cleanVoice({ speechModel: 'unknown' }).speechModel, 'auto');
  let live = false;
  await initVoice(() => {}, () => true, () => false);
  restrictVoice(() => live);
  await saveVoice({ on: true, useMoonshineSmall: true });
  assert.equal(listenerSettings().speechModel, 'moonshine-small');
  assert.equal(voiceState().settings.on, false); // no capture in the settings page
  await saveSaving({ save: true });
  const events: VoiceLine[] = [];
  onVoice(line => events.push(line));
  const line = { clientId: 'test', sentence: '1', text: 'Test phrase', stage: 'talking' };
  assert.equal(heard(line).accepted, false);
  live = true;
  heard({ clientId: 'test', bye: true, failed: true });
  assert.equal(voiceState().speechFailed, true);
  heard(line);
  assert.equal(voiceState().speechFailed, false);
  assert.deepEqual(await transcriptDays(), []);
  heard({ ...line, stage: 'final' });
  live = false;
  voiceSwitched();
  assert.equal(heard({ ...line, stage: 'final' }).accepted, false);
  assert.deepEqual(events.map(l => l.stage), ['talking', 'final']);
  assert.equal(events[0].sentence, events[1].sentence);
  const days = await transcriptDays();
  assert.equal(days.length, 1);
  assert.equal(days[0].lines, 1);
});

test('Small requires a per-profile opt-in and releases the helper when disabled', async () => {
  assert.equal(cleanVoice({}).useMoonshineSmall, false);
  assert.equal(cleanVoice({ useMoonshineSmall: 'true' }).useMoonshineSmall, false);
  const legacy = cleanVoice({ speechModel: 'moonshine-small' });
  assert.equal(legacy.useMoonshineSmall, false);
  assert.equal(legacy.speechModel, 'auto');
  const original = activeProfile().id;
  restrictVoice(() => true);
  await saveVoice({ on: false, micId: 'fixture', speechModel: 'base-multi', useMoonshineSmall: false });
  const saving = voiceState().saving;
  let invoke: Function;
  let starts = 0, closes = 0;
  const sender = { mainFrame: {} };
  const select = registerStreamMoonshine({ handle: (_: string, fn: Function) => { invoke = fn; } },
    () => listenerSettings().on, () => {
      starts++;
      return { request: async () => [], close: () => { closes++; } };
    });
  const start = () => invoke({ sender, senderFrame: sender.mainFrame }, 'start');
  await saveVoice({ useMoonshineSmall: true });
  assert.equal(voiceState().armed, false);
  await saveVoice({ on: true });
  const copy = createProfile({ label: 'Copy', copyFrom: original, newFeaturesOn: false });
  setActive(copy.id);
  await reloadVoice();
  assert.equal(voiceState().settings.useMoonshineSmall, false);
  assert.equal(listenerSettings().speechModel, 'base-multi');
  select(listenerSettings().speechModel);
  assert.equal(await start(), null);
  assert.equal(starts, 0);
  setActive(original);
  await reloadVoice();
  assert.equal(voiceState().settings.useMoonshineSmall, true);
  assert.equal(voiceState().settings.speechModel, 'base-multi');
  select(listenerSettings().speechModel);
  assert.deepEqual(await start(), []);
  await saveVoice({ useMoonshineSmall: false });
  select(listenerSettings().speechModel);
  assert.equal(closes, 1);
  assert.equal(await start(), null);
  assert.equal(starts, 1);
  await reloadVoice();
  assert.equal(voiceState().settings.useMoonshineSmall, false);
  assert.deepEqual(listenerSettings(), { on: true, micId: 'fixture', speechModel: 'base-multi' });
  assert.deepEqual(voiceState().saving, saving);
});

function bridge(createEngine?: Function) {
  let invoke: Function;
  let allowed = false;
  const sender = { mainFrame: {} };
  const stop = registerMoonshine({ handle: (_: string, fn: Function) => { invoke = fn; } }, () => allowed, createEngine);
  return {
    call: (action: string, block?: Float32Array, senderFrame = sender.mainFrame) =>
      invoke({ sender, senderFrame }, action, block),
    allow: () => { allowed = true; },
    revoke: () => { allowed = false; stop(); },
  };
}

test('IPC rejects unpermitted callers, subframes and invalid blocks', async () => {
  const b = bridge();
  assert.equal(await b.call('start'), null);
  b.allow();
  assert.equal(await b.call('start', undefined, {}), null);
  assert.equal(await b.call('audio', new Float32Array(7)), null);
  assert.equal(await b.call('audio', new Float32Array(1280)), null);
  b.revoke();
});

test('model startup failure closes the helper and refuses subsequent audio', async () => {
  let closed = 0;
  const b = bridge(() => ({ request: async () => null, close: () => { closed++; } }));
  b.allow();
  assert.equal(await b.call('start'), null);
  assert.equal(closed, 1);
  assert.equal(await b.call('audio', new Float32Array(1280)), null);
  b.revoke();
  assert.equal(closed, 1);
});

test('real local engine streams partials, completes once and cancels a pending request', {
  skip: !existsSync('.moonshine/1.wav'),
}, async () => {
  const b = bridge();
  b.allow();
  try {
    assert.deepEqual(await b.call('start'), []);
    const wav = readFileSync('.moonshine/1.wav');
    const pcm = wav.subarray(wav.indexOf('data') + 8);
    const events = [];
    for (let offset = 0; offset < pcm.length + 64000; offset += 2560) {
      const block = new Float32Array(1280);
      for (let j = 0; j < block.length && offset + 2 * j < pcm.length; j++) {
        block[j] = pcm.readInt16LE(offset + 2 * j) / 32768;
      }
      events.push(...await b.call('audio', block));
    }
    assert.ok(events.some(e => e.stage === 'talking'));
    assert.deepEqual(events.filter(e => e.stage === 'final').map(e => e.number), [events[0].number]);
    restrictVoice(() => true);
    await saveVoice({ on: true, useMoonshineSmall: true });
    await saveSaving({ save: true });
    const savedCount = async () => (await transcriptDays()).reduce((n, d) => n + d.lines, 0);
    const before = await savedCount();
    for (const { number, text, stage } of events) {
      assert.equal(heard({ clientId: 'test', sentence: number, text, stage }).accepted, true);
    }
    assert.equal(await savedCount(), before + 1);
    const pending = b.call('audio', new Float32Array(1280));
    b.revoke();
    assert.equal(await pending, null);
  } finally { b.revoke(); }
});
