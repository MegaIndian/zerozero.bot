// Voice end to end without a microphone: what reaches the listeners, what is saved and for
// how long, and voice actions firing (with fake keys, programs and a fake Minecraft server).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mkdir, rmdir, writeFile } from 'node:fs/promises';
import { dataDir } from '../src/settings.ts';
import { deleteTranscript, heard, initVoice, onVoice, pruneTranscript, saveSaving, saveVoice, transcriptDays, transcriptText, voiceState, type VoiceLine } from '../src/voice.ts';
import { actionsState, cleanRule, deleteRule, hearForActions, initVoiceActions, setActionsOn, setVoiceTestDeps, testRule, upsertRule } from '../src/voice-actions.ts';
import { minecraftState, rcon, runOnServer, saveMinecraft, serverCommand, typedCommand } from '../src/minecraft.ts';
import { launchArgs, steamGames } from '../src/programs.ts';
import { parsePress } from '../src/press-keys.ts';
import { streamDay } from '../src/voice-core.ts';

let featureIsOn = true;
let tts = false;
let off: string[] = [];
let did: string[] = [];
const lines: VoiceLine[] = [];
await initVoice(() => {}, () => featureIsOn, () => tts);
await initVoiceActions(() => {}, (id) => !off.includes(id));
onVoice((l) => lines.push(l));
onVoice(hearForActions);

const settle = () => new Promise((r) => setTimeout(r, 15));
let n = 0;
const say = (text: string, more: object = {}) => heard({ clientId: 'w1', sentence: String(++n), text, stage: 'final', ...more });

beforeEach(async () => {
  featureIsOn = true;
  tts = false;
  off = [];
  did = [];
  lines.length = 0;
  for (const r of actionsState().rules) await deleteRule(r.id);
  await setActionsOn(true);
  await saveVoice({ on: false });
  await saveSaving({ save: false, keepMin: 0 });
  await deleteTranscript('');
  setVoiceTestDeps({
    pressKey: async (c, hold, win) => { did.push(`key ${c.key} ${hold} ${win}`); },
    typeInMinecraft: async (c) => { did.push(`type ${c}`); },
    openProgram: async (id) => { did.push(`open ${id}`); },
    findProgram: async (id) => { if (id !== 'steam:123') throw new Error('not here'); return { id, name: 'Minecraft Launcher' }; },
    runOnServer: async (c) => { did.push(`server ${c}`); return 'Summoned new Primed TNT'; },
    startPrediction: async (p) => { did.push(`predict ${p.title}`); },
    say: async (m) => { did.push(`say ${m}`); },
  });
  await saveVoice({ on: true });
});

test('off by default, and deaf while off', async () => {
  await saveVoice({ on: false });
  assert.deepEqual(say('hello there'), { accepted: false });
  await saveVoice({ on: true });
  featureIsOn = false;
  assert.deepEqual(say('hello there'), { accepted: false });
  assert.equal(lines.length, 0);
});

test('only one window can send at a time; noise is dropped', async () => {
  assert.deepEqual(say('one'), { accepted: true });
  assert.deepEqual(say('two', { clientId: 'w2' }), { accepted: false });
  say('[BLANK_AUDIO]');
  assert.deepEqual(voiceState().recent.map((r) => r.text), ['one']);
});

test('nothing is written unless saving is on; half sentences never are', async () => {
  say('a secret');
  await settle();
  assert.equal(existsSync(join(dataDir(), 'transcript')) ? readdirSync(join(dataDir(), 'transcript')).length : 0, 0);
  await saveSaving({ save: true });
  say('keep th', { stage: 'talking', sentence: 'k' });
  say('keep this', { sentence: 'k' });
  const days = await transcriptDays();
  assert.equal(days.length, 1);
  assert.equal(days[0].lines, 1);
  assert.match(await transcriptText(days[0].day), /^\[.+\] keep this\n$/);
  await assert.rejects(transcriptText('../settings'), /Pick a day/);
});

test('keeps it exactly as long as picked: a minute, or forever', async () => {
  await saveSaving({ save: true, keepMin: 0 });
  const old = Date.now() - 10 * 60_000;
  await mkdir(join(dataDir(), 'transcript'), { recursive: true });
  await writeFile(join(dataDir(), 'transcript', `${new Date(old).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t: old, m: 'ten minutes ago' }) + '\n');
  say('just now');
  assert.equal(await pruneTranscript(), 0); // forever
  assert.equal((await transcriptDays()).reduce((a, d) => a + d.lines, 0), 2);
  await saveSaving({ keepMin: 1 });
  await pruneTranscript();
  const text = await transcriptText(streamDay(Date.now()));
  assert.match(text, /just now/);
  assert.doesNotMatch(text, /ten minutes ago/);
  await pruneTranscript(Date.now() + 2 * 60_000);
  assert.deepEqual(await transcriptDays(), []);
});

const tnt = { phrases: ['TNT'], action: { type: 'minecraft', how: 'server', command: '/summon tnt ~ ~3 ~' } };

test('"TNT" fires mid-sentence, once per time it is said', async () => {
  await upsertRule(tnt);
  say('TNT', { stage: 'pause', sentence: 'x' });
  say('T and T', { stage: 'final', sentence: 'x' });
  say('TNT TNT');
  await settle();
  assert.deepEqual(did, Array(3).fill('server summon tnt ~ ~3 ~'));
  assert.equal(actionsState().log[0].ok, true);
});

test('keys, programs, predictions and the wait between uses', async () => {
  await upsertRule({ phrases: ['press x'], action: { type: 'key', combo: 'x', window: 'Minecraft' } });
  await upsertRule({ phrases: ['minecraft'], waitSec: 300, action: { type: 'open', id: 'steam:123', name: 'Minecraft' } });
  await assert.rejects(upsertRule({ phrases: ['x y'], action: { type: 'open', id: 'steam:9', name: 'Minecraft' } }), /not here/);
  assert.equal((actionsState().rules[1].action as { name: string }).name, 'Minecraft Launcher');
  await upsertRule({ phrases: ['boss fight'], action: { type: 'predict', title: 'Beat the boss?', outcomes: ['Yes', 'No'], windowSeconds: 60 } });
  say('press x');
  say('minecraft');
  say('minecraft again');
  say('ok boss fight');
  await settle();
  assert.deepEqual(did, ['key X 60 Minecraft', 'open steam:123', 'predict Beat the boss?']);
});

test("text to speech can't fire anything, and the off switches work", async () => {
  await upsertRule(tnt);
  tts = true;
  say('TNT');
  await settle();
  assert.deepEqual(did, []);
  assert.match(actionsState().log[0].detail, /text to speech/);
  tts = false;
  await new Promise((r) => setTimeout(r, 550)); // its last words may still be arriving
  await setActionsOn(false);
  say('TNT');
  await settle();
  assert.deepEqual(did, []);
  await setActionsOn(true);
  say('TNT');
  await settle();
  assert.equal(did.length, 1);
});

test('a runaway stops, and an action whose feature is off says so', async () => {
  await upsertRule(tnt);
  for (let i = 0; i < 25; i++) say('TNT');
  await settle();
  assert.equal(did.length, 15);
  setVoiceTestDeps({ say: async (m) => { did.push(m); } });
  off = ['commands'];
  const r = await upsertRule({ phrases: ['hi'], action: { type: 'say', message: 'hello' } });
  assert.match((await testRule(r.id)).detail, /switched off/);
});

test('rules are checked', () => {
  const bad = (raw: object, why: RegExp) => assert.throws(() => cleanRule(raw), why);
  bad({ phrases: ['...'], action: tnt.action }, /what you will say/);
  bad({ phrases: ['a'] }, /what should happen/);
  bad({ phrases: ['a'], action: { type: 'open', id: 'C:\\evil.exe' } }, /Pick the program/);
  bad({ phrases: ['a'], action: { type: 'open', id: 'app:x" & calc' } }, /Pick the program/);
  bad({ phrases: ['a'], action: { type: 'key', combo: 'Win+R' } }, /isn't a key/);
  bad({ phrases: ['a'], action: { type: 'minecraft', command: '/' } }, /Minecraft command/);
  assert.equal((cleanRule({ phrases: ['a'], action: { type: 'minecraft', command: 'say hi\nop me' } }).action as any).command, 'say hi op me');
  assert.equal(parsePress('shift+esc').key, 'Escape');
});

test('programs start without a shell', async () => {
  assert.deepEqual(launchArgs('app:Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft', 'win32'), ['explorer.exe', ['shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft']]);
  assert.deepEqual(launchArgs('steam:252490', 'win32'), ['explorer.exe', ['steam://rungameid/252490']]);
  assert.deepEqual(launchArgs('app:/Applications/Minecraft.app', 'darwin'), ['open', ['-a', '/Applications/Minecraft.app']]);
  assert.throws(() => launchArgs('app:/bin/sh', 'darwin'));
  assert.throws(() => launchArgs('app:../x;rm', 'linux'));
  assert.throws(() => launchArgs('steam:1 2', 'win32'));
  const root = join(dataDir(), 'steam');
  await mkdir(join(root, 'steamapps'), { recursive: true });
  await writeFile(join(root, 'steamapps', 'appmanifest_252490.acf'), '"AppState"\n{\n\t"appid"\t\t"252490"\n\t"name"\t\t"Rust"\n}');
  assert.deepEqual(await steamGames(root), [{ id: 'steam:252490', name: 'Rust (Steam)' }]);
});

test('Minecraft: commands get a place, and RCON logs in, runs and reports', async (t) => {
  assert.equal(serverCommand('summon tnt ~ ~3 ~', 'viewer_01'), 'execute as viewer_01 at @s run summon tnt ~ ~3 ~');
  assert.equal(serverCommand('give {player} diamond', 'viewer_01'), 'give viewer_01 diamond');
  assert.equal(serverCommand('time set night', ''), 'time set night');
  assert.throws(() => serverCommand('summon tnt ~ ~3 ~', ''), /Minecraft name/);
  assert.equal(typedCommand('give {player} diamond'), '/give @s diamond');

  const got: string[] = [];
  const server = createServer((s) => {
    let buf = Buffer.alloc(0);
    const reply = (id: number, type: number, body: string) => {
      const b = Buffer.from(body);
      const p = Buffer.alloc(14 + b.length);
      p.writeInt32LE(10 + b.length, 0); p.writeInt32LE(id, 4); p.writeInt32LE(type, 8); b.copy(p, 12);
      s.write(p.subarray(0, 7)); // in two pieces, as networks do
      setTimeout(() => s.write(p.subarray(7)), 2);
    };
    s.on('error', () => {});
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readInt32LE(0)) {
        const len = buf.readInt32LE(0);
        const [id, type, body] = [buf.readInt32LE(4), buf.readInt32LE(8), buf.subarray(12, 2 + len).toString()];
        buf = buf.subarray(4 + len);
        if (type === 3) reply(body === 'right' ? id : -1, 2, '');
        else { got.push(body); reply(id, 0, '§aSummoned new Primed TNT'); }
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { if (server.listening) server.close(); });
  const port = (server.address() as { port: number }).port;
  assert.equal(await rcon({ host: '127.0.0.1', port, password: 'right', command: 'summon tnt' }), 'Summoned new Primed TNT');
  assert.deepEqual(got, ['summon tnt']);
  await assert.rejects(rcon({ host: '127.0.0.1', port, password: 'wrong', command: 'x' }), /refused the RCON password/);
  const store = { saveSecret: async () => {}, deleteSecret: async () => {} };
  // The password only ever goes to the server it was typed for.
  await saveMinecraft({ host: '127.0.0.1', port, player: 'viewer_01', password: 'right' }, store);
  assert.equal(await runOnServer('time set night'), 'Summoned new Primed TNT');
  await saveMinecraft({ port: port === 65_000 ? 65_001 : 65_000 });
  assert.equal(minecraftState().hasPassword, false);
  await assert.rejects(runOnServer('time set night'), /Add the RCON password/);
  await saveMinecraft({ port });
  assert.equal(minecraftState().hasPassword, true);
  await saveMinecraft({ password: '' }, store);
  server.close();
  await assert.rejects(rcon({ host: '127.0.0.1', port, password: 'x', command: 'x' }), /Couldn't reach/);
});

test('switching off also stops what was still waiting its turn', async () => {
  await upsertRule(tnt);
  let go = () => {};
  setVoiceTestDeps({ runOnServer: async (c) => { did.push(c); await new Promise<void>((r) => { go = r; }); return ''; } });
  say('TNT TNT TNT');
  await settle();
  assert.equal(did.length, 1);
  await setActionsOn(false);
  go();
  await settle();
  assert.equal(did.length, 1);
});

test('an action that failed can be tried again before its wait is over', async () => {
  await upsertRule({ ...tnt, waitSec: 300 });
  setVoiceTestDeps({ runOnServer: async () => { did.push('try'); if (did.length === 1) throw new Error('no server'); return ''; } });
  for (let i = 0; i < 3; i++) { say('TNT'); await settle(); }
  assert.equal(did.length, 2);
});

test('a window that stops listening makes room for another right away', () => {
  say('one');
  heard({ clientId: 'w1', bye: true });
  assert.deepEqual(say('two', { clientId: 'w2' }), { accepted: true });
});

test('a transcript file that cannot be read is never deleted', async () => {
  const dir = join(dataDir(), 'transcript');
  await mkdir(join(dir, '2026-01-02.jsonl'), { recursive: true }); // reading it fails
  await assert.rejects(deleteTranscript(''), /in use/);
  assert.ok(existsSync(join(dir, '2026-01-02.jsonl')));
  await rmdir(join(dir, '2026-01-02.jsonl'));
});
