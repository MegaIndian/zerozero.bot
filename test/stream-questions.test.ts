import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createProfile, setActive } from '../src/profiles.ts';
import { confirmSpeech, deleteTranscript, heard, hideSpeech, initVoice, reloadVoice, saveSaving, saveVoice, setSpeechScope, voiceState, onVoice, transcriptDays } from '../src/voice.ts';
import { transcriptAnswer } from '../src/stream-questions.ts';
import { codex } from '../src/codex.ts';
import { loadAiSettings, askSpeech, askTwitch, onChat, saveAiSettings } from '../src/ask.ts';
import { initBanned, saveBanned } from '../src/banned-words.ts';

const scope = { profile: 'test', owner: '123', channel: 'example' };
const noAI = async () => assert.fail('should stay local');
const line = (sentence: string, text: string, stage = 'final') => heard({ clientId: 'abc', sentence, text, stage });
const search = (q: string, s = scope) => transcriptAnswer(q, s, () => true, noAI);

test('Voice indexes only confirmed opt-in live finals, scoped, retained and deduplicated across restarts', async () => {
  setActive('test');
  let tts = false;
  await initVoice(() => {}, () => true, () => tts);
  await saveVoice({ on: true });
  let stream = 'one';
  setSpeechScope(() => ({ ...scope, stream }));
  line('nosave', 'fuck');
  await saveSaving({ save: true });
  line('a', 'fuck fuck fuck', 'pause');
  line('a', 'Fuck! fuck. fuckery');
  line('a', 'Fuck! fuck. fuckery');
  hideSpeech(true);
  line('hidden', 'fuck');
  hideSpeech(false);
  tts = true;
  line('tts', 'fuck');
  tts = false;
  assert.match(await search('count fuck'), /No live speech/);
  confirmSpeech(stream, Date.now());
  line('off', 'fuck');
  confirmSpeech(undefined, Date.now());
  stream = 'two';
  line('a', 'fuck');
  line('b', 'We won the dragon race.');
  line('c', 'The dragon password is secret');
  confirmSpeech(stream, Date.now());
  await reloadVoice();
  assert.match(await search("How many times did Zero say 'fuck'?"), /3 times.*2 recorded streams.*speakers unknown/);
  assert.match(await search('count absent'), /0 times/);
  for (const other of [{ owner: 'other' }, { channel: 'other' }, { profile: 'other' }]) {
    assert.match(await search('count fuck', { ...scope, ...other }), /No live speech/);
  }
  assert.match(await search('What about chess?'), /No clear answer/);
  const answer = await transcriptAnswer('What happened in the dragon race?', scope, () => true, async data => {
    assert.equal(JSON.parse(data).matches.length, 1);
    assert.doesNotMatch(data, /password|fuck/);
    return { source: 1 };
  });
  assert.match(answer, /UTC, speaker unknown.*won the dragon race/);
  assert.match(await transcriptAnswer('dragon', scope, () => true, async () => ({ source: 88 })), /No clear answer/);
  await assert.rejects(search('What is the password?'));
  await assert.rejects(transcriptAnswer('dragon', scope, () => false, noAI));
});

test('Twitch aliases share opt-in, moderation, roles, cooldown, cap and deletion', async t => {
  setActive('test');
  await initVoice(() => {}, () => true, () => false);
  await saveVoice({ on: true });
  await saveSaving({ save: true });
  await deleteTranscript('');
  setSpeechScope(() => ({ ...scope, stream: 'three' }));
  line('test', 'fuck fuck fuck dragon');
  confirmSpeech('three', Date.now());
  const posted: string[] = [];
  t.mock.method(askTwitch, 'signedInUser', () => ({ login: scope.channel, userId: scope.owner }));
  t.mock.method(askTwitch, 'sendState', () => ({ channel: scope.channel, canSend: true, sender: { login: 'bot' } }));
  t.mock.method(askTwitch, 'sendTwitchChat', async (s: string) => { posted.push(s); });
  const send = (text: string, extra = {}) => onChat({ type: 'chat', kind: 'message', time: Date.now(),
    id: 'id', platform: 'twitch', user: 'viewer', badges: ['Mod'], parts: [{ type: 'text', text }], ...extra });
  await saveAiSettings({ indexSpeech: true, whoCanAsk: 'mods', maxPerHour: 2 });
  send('!? count fuck');
  await saveAiSettings({ publicQuestions: true });
  await initBanned(() => {}, () => true);
  await saveBanned({ terms: ['blocked'] });
  send('!? count blocked');
  send('!? count fuck', { badges: [] });
  send('!? count fuck', { platform: 'youtube' });
  send('!? count fuck', { hidden: true });
  send('!? count fuck', { user: 'bot' });
  await wait(30);
  assert.equal(posted.length, 0);
  send('!? count fuck');
  send('!question count fuck');
  send('!question count dragon', { user: 'another' });
  send('!? count fuck', { user: 'third' });
  for (let i = 0; i < 50 && posted.length < 2; i++) await wait(10);
  assert.equal(posted.length, 2);
  assert.ok(posted.some(s => s.startsWith('@viewer') && s.includes('3 times')));
  assert.ok(posted.some(s => s.startsWith('@another')));
  await saveAiSettings({ provider: 'codex' });
  codex.ready = true;
  t.mock.method(codex, 'json', async () => {
    await deleteTranscript('');
    return { source: 1 };
  });
  await assert.rejects(askSpeech('What about the dragon?', true), /settings changed/);
  codex.close();
  assert.match(await search('count fuck'), /No live speech/);
});

test('hidden speech arriving after the challenge stays out of speech events, actions and transcripts', async () => {
  const events: unknown[] = [];
  const actions: string[] = [];
  await initVoice(e => events.push(e), () => true, () => false);
  await saveVoice({ on: true });
  await saveSaving({ save: true });
  await deleteTranscript('');
  onVoice(line => actions.push(line.text));
  hideSpeech(true);
  const spokenAt = Date.now();
  line('partial', 'hidden phrase', 'talking');
  await wait(5);
  hideSpeech(false);
  actions.length = 0;
  line('partial', 'hidden phrase');
  for (const stage of ['talking', 'pause', 'final']) {
    heard({ clientId: 'abc', sentence: 'delayed', text: 'late phrase', stage, spokenAt });
  }
  assert.deepEqual(actions, []);
  assert.deepEqual(voiceState().recent, []);
  assert.doesNotMatch(JSON.stringify(events), /hidden phrase|late phrase/);
  assert.deepEqual(await transcriptDays(), []);
  line('fresh', 'ordinary phrase');
  assert.deepEqual(actions, ['ordinary phrase']);
  assert.equal((await transcriptDays())[0].lines, 1);
});

test('profile copies require fresh consent for indexing and public transcript questions', async () => {
  setActive('test');
  await loadAiSettings();
  await saveAiSettings({ provider: 'anthropic', indexSpeech: true, publicQuestions: true });
  const copy = createProfile({ label: 'Speech copy', copyFrom: 'test', newFeaturesOn: true });
  setActive(copy.id);
  const copied = await loadAiSettings();
  assert.equal(copied.indexSpeech, false);
  assert.equal(copied.publicQuestions, false);
  setActive('test');
  assert.equal((await loadAiSettings()).publicQuestions, true);
});
