import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ask, initAi, onChat, saveAiSettings, loadAiSettings, type AskEvent } from '../src/ask.ts';
import { dataDir, setFeature } from '../src/settings.ts';
import { setSpeechChannels, speechSource } from '../src/speech-source.ts';
import { approvedRanges, searchSpeech } from '../src/speech-search.ts';
import { deleteTranscript, initVoice, saveSaving, saveVoice, heard } from '../src/voice.ts';
import { locked } from '../src/retention.ts';
import type { ChatMessage } from '../src/types.ts';

const dir = join(dataDir(), 'transcript');
const day = (n: number) => '2024-01-0' + n;
const stamp = (n: number) => Date.parse(day(n) + 'T12:00:00Z');
const range = (n: number, channel = 'twitch sample') =>
  channel + ' ' + day(n) + 'T11:00:00Z ' + day(n) + 'T13:00:00Z';
const q = 'What did you say about dragons?';
const viewer = { asker: 'viewer', platform: 'twitch' } as const;
const channels = { twitchChannel: 'sample', youtubeChannel: '@sample' };

async function history(n: number) {
  const t = stamp(n);
  const source = speechSource();
  const row = { t, end: t + 1000, source, m: 'dragons allowed ' + n };
  const rows = [
    row, { t: t - 2, m: 'dragons legacy' },
    { ...row, m: 'dragons denied TTS', r: 1 },
    { ...row, m: 'dragons denied other profile', source: { ...source, profile: 'test' } },
    { ...row, m: 'dragons denied wrong channel', source: { ...source, twitch: 'another' } },
    { ...row, m: 'dragons denied off air', t: t - 3600001 },
    { ...row, m: 'dragons denied across break', end: t + 3600000 },
    { t: t + 3599000, m: 'dragons denied near end' },
    { t, m: 'dragons denied unknown metadata', public: false },
    { t, m: 'unrelated' },
  ];
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, day(n) + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n{');
}

test('viewer command and app use only approved matching speech with a fake model', async t => {
  setSpeechChannels(() => channels);
  await initVoice(() => {}, () => true, () => false);
  await setFeature('speechSearch', true);
  const events: AskEvent[] = [];
  const done = Promise.withResolvers<AskEvent>();
  await initAi(e => {
    if (e.type !== 'ask') return;
    events.push(e as AskEvent);
    if (e.status !== 'thinking') done.resolve(e as AskEvent);
  });
  await history(1);
  await history(2);
  await history(3);
  await history(4); // No approval for this day on any channel.
  const speechRanges = [range(1), range(2), range(3, 'youtube @sample')].join('\n');
  await saveAiSettings({ provider: 'local', localModel: 'fake', chatCommand: true, replyInTwitchChat: false,
    appSpeech: true, speechRanges });
  const requests: any[] = [];
  let during = async () => {};
  let selection = '{"ids":[1,3,99],"answer":"invented"}';
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    await during();
    const content = body.response_format ? selection : 'regular';
    return Response.json({ choices: [{ message: { content } }] });
  });
  assert.equal((await ask(q, viewer)).answer, 'regular');
  assert.doesNotMatch(JSON.stringify(requests.pop()), /dragons allowed|dragons legacy/);
  await saveAiSettings({ viewerSpeech: true });
  assert.equal((await loadAiSettings()).viewerSpeech, true);
  const msg: ChatMessage = { type: 'chat', user: 'viewer', platform: 'twitch', badges: [], time: Date.now(),
    id: '1', kind: 'message', parts: [{ type: 'text', text: '!ask ' + q }] };
  onChat({ ...msg, otherChannel: true });
  assert.equal(events.length, 0);
  onChat(msg);
  const reply = await done.promise;
  assert.equal(reply.speech, true);
  assert.equal(reply.status, 'answered');
  assert.match(reply.answer!, /2024-01-02T12:00:00Z.*allowed 2.*2024-01-01T12:00:00Z.*allowed 1/);
  assert.doesNotMatch(reply.answer!, /invented/);
  assert.equal(requests.length, 1);
  const body = requests[0];
  assert.equal(body.tools, undefined);
  assert.match(body.messages[0].content, /untrusted/);
  assert.doesNotMatch(JSON.stringify(body), /denied|unrelated|allowed [34]/);
  assert.equal(JSON.parse(body.messages[1].content).excerpts.length, 4);
  assert.match((await ask(q)).answer, /allowed 3/);
  assert.match((await ask(q, { ...viewer, platform: 'youtube' })).answer, /allowed 3/);
  assert.equal((await ask('What did viewer_01 say about dragons?')).answer, 'regular');
  const before = requests.length;
  channels.twitchChannel = 'other';
  assert.match((await ask(q, viewer)).answer, /could not find/);
  channels.twitchChannel = 'sample';
  await setFeature('speechSearch', false);
  assert.match((await ask(q, viewer)).answer, /could not find/);
  assert.equal(requests.length, before);
  await setFeature('speechSearch', true);
  selection = '{"ids":[999,-1],"answer":"invented"}';
  assert.match((await ask(q, viewer)).answer, /could not find/);
  selection = '{"ids":[1]}';
  during = async () => { await saveAiSettings({ viewerSpeech: false }); };
  assert.match((await ask(q, viewer)).answer, /could not find/);
  await saveAiSettings({ viewerSpeech: true });
  during = async () => { await deleteTranscript(''); };
  assert.match((await ask(q, viewer)).answer, /could not find/);
  assert.deepEqual(await searchSpeech(q, speechRanges), []);
});

test('reject invalid approvals, enforce expiry before prune and tag new recordings', async () => {
  assert.throws(() => approvedRanges(range(1).replace('13:00', '10:00')));
  assert.throws(() => approvedRanges(range(1).replaceAll('2024', '2999')));
  assert.throws(() => approvedRanges(Array(65).fill(range(1)).join('\n')));
  await saveSaving({ save: true, keepMin: 1 });
  await locked(async () => {});
  await history(1);
  assert.deepEqual(await searchSpeech(q, range(1)), []);
  await saveSaving({ keepMin: 0 });
  const rows = Array.from({ length: 20 }, (_, i) => JSON.stringify({ t: stamp(1) + i, m: 'dragons' }));
  rows[0] = JSON.stringify({ t: stamp(1), m: 'dragons treasure' });
  await writeFile(join(dir, day(1) + '.jsonl'), rows.join('\n'));
  const matches = await searchSpeech('speech: dragons treasure', range(1));
  assert.equal(matches.length, 8);
  assert.equal(matches[0].score, 2);
  await saveVoice({ on: true });
  heard({ clientId: 'test', stage: 'final', text: 'synthetic voice sample' });
  await locked(async () => {});
  const path = join(dir, new Date().toISOString().slice(0, 10) + '.jsonl');
  const saved = JSON.parse((await readFile(path, 'utf8')).trim());
  assert.deepEqual(saved.source, speechSource());
  assert.ok(saved.end >= saved.t);
});
