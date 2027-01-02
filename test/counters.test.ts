// Counters end to end: chat messages go in through commands.ts, numbers come out in the file,
// the on-stream values and a fake OBS.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeObs } from './fake-obs.ts';
import { profileDir, setActive } from '../src/profiles.ts';
import { deleteCommand, fill, handleChat, initCommands, listCommands, upsertCommand } from '../src/commands.ts';
import { connectObs, disconnectObs, initObs, obsProfileChanged, obsState } from '../src/obs.ts';
import { startTwitch } from '../src/twitch.ts';
import { startYouTube } from '../src/youtube.ts';
import {
  bumpCounter,
  counterValues,
  countersState,
  countersSwitched,
  deleteCounter,
  initCounters,
  newStream,
  parseRequest,
  reloadCounters,
  roleAllows,
  undoChange,
  upsertCounter,
  type Counter,
  type Role,
} from '../src/counters.ts';

// ---------- helpers ----------
let events: any[] = [];
let featureOn = true;
let obsOn = true;
const emit = (e: any) => void events.push(e);
await initCommands(emit, () => 'test_channel');
await initObs(emit, () => obsOn);
await initCounters(emit, () => featureOn);

const deaths = (): Counter => countersState().counters.find((c) => c.name === 'deaths')!;
const numbers = () => [deaths().stream, deaths().total];
const saved = (profile = 'stream') => JSON.parse(readFileSync(join(profileDir(profile), 'counters.json'), 'utf8')).counters;
const lastLine = () => events.filter((e) => e.type === 'command').at(-1);

let n = 0;
/** Someone types in chat. Returns what the app's chat line said about it. */
function say(text: string, badges: string[] = ['Mod'], more: object = {}) {
  events = [];
  handleChat({ type: 'chat', platform: 'twitch', id: `m${++n}`, user: 'viewer_01', badges, parts: [{ type: 'text', text }], time: Date.now(), kind: 'message', ...more });
  return lastLine();
}

async function until(what: () => unknown, ms = 8000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`waited ${ms} ms for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeEach(async (t) => {
  featureOn = true;
  setActive('stream');
  await reloadCounters();
  for (const c of [...countersState().counters]) await deleteCounter(c.id);
  for (const c of [...listCommands()]) await deleteCommand(c.id);
  await upsertCounter({ name: 'deaths', aliases: '!death', total: 340, stream: 12, waitSeconds: 0 });
  events = [];
});

after(async () => {
  await disconnectObs();
});

// ---------- reading what was typed ----------
test('reads add, remove, set and new', () => {
  assert.deepEqual(parseRequest([], 10), { kind: 'check' });
  assert.deepEqual(parseRequest(['add'], 10), { kind: 'add', amount: 1 });
  assert.deepEqual(parseRequest(['ADD', '3'], 10), { kind: 'add', amount: 3 });
  assert.deepEqual(parseRequest(['add', '10'], 10), { kind: 'add', amount: 10 });
  assert.deepEqual(parseRequest(['remove'], 10), { kind: 'add', amount: -1 });
  assert.deepEqual(parseRequest(['remove', '2'], 10), { kind: 'add', amount: -2 });
  assert.deepEqual(parseRequest(['set', '340'], 10), { kind: 'total', amount: 340 });
  assert.deepEqual(parseRequest(['set', '0'], 10), { kind: 'total', amount: 0 });
  assert.deepEqual(parseRequest(['new'], 10), { kind: 'stream' });
});

test('anything but a whole number from 1 to the limit changes nothing', () => {
  for (const bad of ['0', '-1', '+1', '2.5', '2,5', '11', '99999', '1e1', '0x2', 'three', 'NaN', 'Infinity', '٣', '99999999999999999999']) {
    for (const verb of ['add', 'remove']) assert.equal(parseRequest([verb, bad], 10).kind, 'bad', `${verb} ${bad}`);
  }
  assert.equal(parseRequest(['add', '3', 'more'], 10).kind, 'bad');
  for (const bad of [[], ['-5'], ['2.5'], ['lots'], ['5', '6'], ['9999999999']]) assert.equal(parseRequest(['set', ...bad], 10).kind, 'bad', `set ${bad}`);
  assert.equal(parseRequest(['new', '5'], 10).kind, 'bad');
  assert.equal(parseRequest(['what'], 10).kind, 'check');
  for (const text of ['!deaths add 99999', '!deaths add 2.5', '!deaths remove -3', '!deaths set lots', '!deaths what', '!deaths 5']) say(text);
  assert.deepEqual(numbers(), [12, 340]);
});

// ---------- counting ----------
test('numeric additions are opt-in and do not grant other changes', async () => {
  say('!death 3', []);
  assert.deepEqual(numbers(), [12, 340]);
  await upsertCounter({ id: deaths().id, changeRoles: ['mods'], viewerAdds: true });
  await reloadCounters();
  assert.equal(say('!death 3', []).reply, 'Deaths: 15 this stream, 343 total');
  say('!death 2', []);
  for (const suffix of ['', '0', '-1', '1.5', '11', '2 more', 'remove 1', 'set 5', 'new', 'add 2']) say('!death ' + suffix, []);
  assert.deepEqual(numbers(), [17, 345]);
  await upsertCounter({ id: deaths().id, viewRoles: ['subs'] });
  say('!death 2', []);
  assert.deepEqual(numbers(), [17, 345]);
});

test('anyone with change permission can add and subtract signed amounts', async () => {
  await upsertCounter({ id: deaths().id, changeRoles: ['anyone'], viewerAdds: true });
  await reloadCounters();
  assert.equal(say('!death -5', []).reply, 'Deaths: 7 this stream, 335 total');
  say('!death +2', []);
  say('!death 3', []);
  say('!death add 1', []);
  say('!death remove 1', []);
  assert.deepEqual(numbers(), [12, 340]);
  for (const arg of ['-11', '-', '-0', '-5 more', '--1', '-1.5', 'set 0', 'new']) say('!death ' + arg, []);
  assert.deepEqual(numbers(), [12, 340]);
  say('!death -10', []);
  say('!death -5', []);
  assert.deepEqual(numbers(), [0, 325]);
});

test('one change moves both numbers, set only the total, new only this stream', () => {
  say('!deaths add 3');
  assert.deepEqual(numbers(), [15, 343]);
  say('!DEATH remove 2');
  assert.deepEqual(numbers(), [13, 341]);
  say('!deaths set 500');
  assert.deepEqual(numbers(), [13, 500]);
  say('!deaths new');
  assert.deepEqual(numbers(), [0, 500]);
});

test('the replies have the numbers in them', () => {
  assert.equal(say('!deaths').reply, '12 this stream, 340 total');
  const line = say('!deaths add');
  assert.equal(line.reply, 'Deaths: 13 this stream, 341 total');
  assert.match(line.detail, /^now 13 this stream, 341 total; /);
});

test('an empty reply keeps the bot quiet but the change still counts', async () => {
  await upsertCounter({ id: deaths().id, changedReply: '', checkedReply: '' });
  assert.equal(say('!deaths add').result, 'counted');
  assert.deepEqual(numbers(), [13, 341]);
  assert.equal(say('!deaths'), undefined);
});

test('never goes below 0', async () => {
  await upsertCounter({ id: deaths().id, total: 5, stream: 1 });
  say('!deaths remove 3');
  assert.deepEqual(numbers(), [0, 2]);
  say('!deaths remove 10');
  assert.deepEqual(numbers(), [0, 0]);
});

test('invisible characters that chat apps add are not words', () => {
  say('!deaths add \u{e0000}');
  say('!deaths\u{e0000} add 2͏');
  assert.deepEqual(numbers(), [15, 343]);
});

// ---------- who ----------
test('every mix of ticked boxes lets in exactly those people', () => {
  const badge: Record<string, string[]> = { subs: ['Sub', 'Founder'], vips: ['VIP'], members: ['Member'], mods: ['Mod'] };
  const names = Object.keys(badge) as Role[];
  for (let mix = 0; mix < 16; mix++) {
    const ticked = names.filter((_, i) => mix & (1 << i));
    for (const name of names) {
      for (const b of badge[name]) assert.equal(roleAllows(ticked, [b]), ticked.includes(name), `${b} with ${ticked}`);
    }
    assert.equal(roleAllows(ticked, []), false, `nobody special with ${ticked}`);
    assert.equal(roleAllows(ticked, ['Verified']), false);
    assert.equal(roleAllows(ticked, ['Streamer']), true, `streamer with ${ticked}`);
    assert.equal(roleAllows(['anyone', ...ticked], []), true);
  }
});

test('changing and checking have their own boxes', async () => {
  await upsertCounter({ id: deaths().id, changeRoles: ['vips'], viewRoles: ['subs'] });
  assert.equal(say('!deaths add', ['Sub']).result, 'not-allowed');
  assert.equal(say('!deaths add', ['Mod']).result, 'not-allowed');
  assert.equal(say('!deaths', ['VIP']).result, 'not-allowed');
  assert.deepEqual(numbers(), [12, 340]);
  say('!deaths add', ['VIP']);
  assert.deepEqual(numbers(), [13, 341]);
  assert.equal(say('!deaths', ['Sub']).reply, '13 this stream, 341 total');
});

test('anyone overrides the other boxes', async () => {
  await upsertCounter({ id: deaths().id, changeRoles: ['vips', 'anyone'] });
  assert.deepEqual(deaths().changeRoles, ['anyone']);
  say('!deaths add', []);
  assert.deepEqual(numbers(), [13, 341]);
});

test('set and new are for mods and the streamer, whatever is ticked', async () => {
  await upsertCounter({ id: deaths().id, changeRoles: ['anyone'] });
  for (const badges of [[], ['Sub'], ['VIP'], ['Member']]) {
    assert.equal(say('!deaths set 1', badges).result, 'not-allowed');
    assert.equal(say('!deaths new', badges).result, 'not-allowed');
  }
  assert.deepEqual(numbers(), [12, 340]);
  await upsertCounter({ id: deaths().id, changeRoles: [] });
  say('!deaths set 100', ['Mod']);
  say('!deaths new', ['Streamer']);
  assert.deepEqual(numbers(), [0, 100]);
});

// ---------- waits ----------
test('the wait between changes holds back mods too, but not the streamer', async (t) => {
  await upsertCounter({ id: deaths().id, waitSeconds: 10 });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  say('!deaths add', ['VIP']);
  assert.equal(say('!deaths add', ['Mod']).result, 'cooldown');
  assert.equal(say('!deaths set 5', ['Mod']).result, 'cooldown');
  assert.deepEqual(numbers(), [13, 341]);
  say('!deaths add', ['Streamer']);
  assert.deepEqual(numbers(), [14, 342]);
  t.mock.timers.tick(9_900);
  assert.equal(say('!deaths add', ['Mod']).result, 'cooldown');
  t.mock.timers.tick(200);
  say('!deaths add', ['Mod']);
  assert.deepEqual(numbers(), [15, 343]);
});

test('0 seconds means no wait', () => {
  for (let i = 0; i < 5; i++) say('!deaths add');
  assert.deepEqual(numbers(), [17, 345]);
});

test('checking has its own wait and never uses up the wait between changes', async (t) => {
  await upsertCounter({ id: deaths().id, waitSeconds: 10, checkWaitSeconds: 5 });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.ok(say('!deaths', []).reply);
  say('!deaths add', ['Sub']);
  assert.deepEqual(numbers(), [13, 341]);
  assert.equal(say('!deaths', []).result, 'cooldown');
  t.mock.timers.tick(5_100);
  assert.ok(say('!deaths', []).reply);
});

test('a change that is refused does not start the wait', async () => {
  await upsertCounter({ id: deaths().id, waitSeconds: 10 });
  say('!deaths add 999');
  say('!deaths add', []);
  say('!deaths add');
  assert.deepEqual(numbers(), [13, 341]);
});

test('each counter waits on its own', async () => {
  await upsertCounter({ id: deaths().id, waitSeconds: 10 });
  await upsertCounter({ name: 'wins', waitSeconds: 10 });
  say('!deaths add');
  say('!wins add');
  assert.equal(counterValues().wins, '1');
  assert.deepEqual(numbers(), [13, 341]);
});

// ---------- replayed messages ----------
test('the same message is counted once, even after a profile reload', async () => {
  say('!deaths add 3', ['Mod'], { id: 'same' });
  say('!deaths add 3', ['Mod'], { id: 'same' });
  await reloadCounters();
  say('!deaths add 3', ['Mod'], { id: 'same' });
  assert.deepEqual(numbers(), [15, 343]);
});

test('a message refused once does not count when it is replayed', async () => {
  await upsertCounter({ id: deaths().id, changeRoles: ['subs'] });
  say('!deaths add 3', ['VIP'], { id: 'later' });
  await upsertCounter({ id: deaths().id, changeRoles: ['anyone'] });
  say('!deaths add 3', ['VIP'], { id: 'later' });
  assert.deepEqual(numbers(), [12, 340]);
});

test('YouTube messages from before the app started, or while counters were off, do not count', () => {
  const old = { platform: 'youtube', time: Date.now() - 60_000 };
  say('!deaths add 3', ['Streamer'], old);
  assert.deepEqual(numbers(), [12, 340]);
  featureOn = false;
  say('!deaths add 3', ['Mod'], { platform: 'youtube' });
  featureOn = true;
  countersSwitched();
  say('!deaths add 3', ['Mod'], { platform: 'youtube', time: Date.now() - 5 });
  assert.deepEqual(numbers(), [12, 340]);
});

test('YouTube changes count and the reply stays in the app', () => {
  const line = say('!deaths add 2', ['Member'], { platform: 'youtube', time: Date.now() + 1 });
  assert.equal(line.result, 'app-only');
  assert.deepEqual(numbers(), [14, 342]);
});

test('restarting the YouTube reader sends recent messages again, and they count once', async (t) => {
  const text = (id: string, time: number) => ({
    addChatItemAction: {
      item: {
        liveChatTextMessageRenderer: {
          id,
          authorName: { simpleText: '@viewer_02' },
          authorBadges: [{ liveChatAuthorBadgeRenderer: { icon: { iconType: 'MODERATOR' } } }],
          message: { runs: [{ text: '!deaths add 3' }] },
          timestampUsec: String(time * 1000),
        },
      },
    },
  });
  const actions = [text('before-start', Date.now() - 3_600_000), text('real', Date.now() + 5)];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).includes('get_live_chat')) return Response.json({ continuationContents: { liveChatContinuation: { actions } } });
    if (String(url).includes('live_chat?')) return new Response('"continuation":"abc"');
    return Response.json({});
  });
  for (let restart = 1; restart <= 2; restart++) {
    const sent: string[] = [];
    const source = startYouTube('https://www.youtube.com/watch?v=aaaaaaaaaaa', (e) => {
      if (e.type !== 'chat') return;
      sent.push(e.id);
      handleChat(e);
    });
    await until(() => sent.length === 2);
    source.stop();
    assert.deepEqual(numbers(), [15, 343], `after start ${restart}`);
  }
});

test('a YouTube change counted just before a restart is not counted again after it', async () => {
  const path = join(profileDir('stream'), 'counters.json');
  const [c] = saved();
  c.changes = [{ id: 'youtube:seen-before', by: 'viewer_02', platform: 'youtube', time: Date.now(), what: 'add', amount: 3, total: 3, stream: 3, undone: false }];
  writeFileSync(path, JSON.stringify({ version: 1, counters: [c] }));
  await reloadCounters();
  // A computer clock that runs behind makes the old message look new.
  say('!deaths add 3', ['Mod'], { platform: 'youtube', id: 'seen-before', time: Date.now() + 60_000 });
  assert.deepEqual(numbers(), [12, 340]);
});

test("Twitch: lead mods are mods, and Shared Chat messages from the partner's channel do not count", async (t) => {
  let socket: any;
  class FakeSocket extends EventTarget {
    constructor() { super(); socket = this; }
    send() {}
    close() {}
  }
  const real = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = real; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  globalThis.WebSocket = FakeSocket as any;
  const source = startTwitch('test_channel', (e) => { if (e.type === 'chat') handleChat(e); });
  const type = (id: string, tags: string) =>
    socket.dispatchEvent(new MessageEvent('message', { data: `@id=${id};room-id=1;${tags} :viewer_01!viewer_01@x PRIVMSG #test_channel :!deaths add\r\n` }));
  type('t1', 'badges=moderator/1;source-room-id=2');
  assert.deepEqual(numbers(), [12, 340]);
  type('t2', 'badges=lead_moderator/1;source-room-id=1');
  type('t3', 'badges=moderator/1');
  assert.deepEqual(numbers(), [14, 342]);
  source.stop();
});

// ---------- saving ----------
test('the number is on disk right after a change and survives a restart', async () => {
  say('!deaths add 3');
  say('!deaths add 1');
  await reloadCounters(); // what starting the app does
  assert.deepEqual(numbers(), [16, 344]);
  assert.equal(deaths().changes[0].by, 'viewer_01');
  assert.equal(existsSync(join(profileDir('stream'), 'counters.json.tmp')), false);
});

test('switching profiles keeps each profile its own numbers', async () => {
  say('!deaths add 3');
  setActive('test'); // the moment the switch starts: the counters in use are still Stream's
  say('!deaths add 1');
  await reloadCounters();
  assert.deepEqual(countersState().counters, []);
  assert.deepEqual(counterValues(), {});
  assert.equal(saved('stream')[0].total, 344);
  await upsertCounter({ name: 'wins', total: 7 });
  setActive('stream');
  await reloadCounters();
  assert.deepEqual(numbers(), [16, 344]);
  assert.equal(counterValues().wins, undefined);
  assert.equal(saved('test')[0].total, 7);
  assert.equal(saved('stream').length, 1);
});

test('a file that cannot be read is kept, not overwritten', async () => {
  const path = join(profileDir('stream'), 'counters.json');
  writeFileSync(path, '{"counters": [{"name": "dea');
  await reloadCounters();
  assert.deepEqual(countersState().counters, []);
  assert.match(readFileSync(join(profileDir('stream'), 'counters-unreadable.json'), 'utf8'), /"dea/);
  writeFileSync(path, '{"version": 2, "counters": {"deaths": 340}}');
  await reloadCounters();
  assert.match(readFileSync(join(profileDir('stream'), 'counters-unreadable.json'), 'utf8'), /"version": 2/);
});

test('a counter this version cannot use stays in the file', async () => {
  const path = join(profileDir('stream'), 'counters.json');
  const odd = { id: 'odd', name: 'viewers', total: 77 };
  writeFileSync(path, JSON.stringify({ version: 1, counters: [odd, ...saved()] }));
  await reloadCounters();
  assert.equal(countersState().counters.length, 1);
  say('!deaths add');
  await reloadCounters();
  assert.deepEqual(numbers(), [13, 341]);
  assert.deepEqual(saved().find((c: any) => c.id === 'odd'), odd);
});

test('a file that can be neither read nor copied is never written over', async () => {
  const path = join(profileDir('test'), 'counters.json');
  rmSync(path, { force: true });
  mkdirSync(path); // stands in for a file another program keeps locked
  setActive('test');
  await reloadCounters();
  await assert.rejects(upsertCounter({ name: 'wins' }), /Not saved: .*Restart the app/);
  assert.deepEqual(countersState().counters, []);
  rmSync(path, { recursive: true });
  await reloadCounters();
  await upsertCounter({ name: 'wins' });
  assert.equal(saved('test').length, 1);
});

test('switched off: nothing counts, nothing is filled in', () => {
  featureOn = false;
  assert.equal(say('!deaths add 3'), undefined);
  assert.deepEqual(counterValues(), {});
  featureOn = true;
  assert.deepEqual(numbers(), [12, 340]);
});

// ---------- names and words ----------
test('names that already mean something are refused', async () => {
  for (const name of ['user', 'target', 'args', 'count', 'platform', 'channel', 'random', 'time', 'viewers', 'peak_today', 'last_sub', 'Viewers']) {
    await assert.rejects(upsertCounter({ name, trigger: '!x' }), /already means something else/, name);
  }
  for (const name of ['', 'two words', 'a-b', '7', '__proto__', 'é', 'x'.repeat(31)]) await assert.rejects(upsertCounter({ name, trigger: '!x' }), undefined, name);
  await assert.rejects(upsertCounter({ name: 'deaths_stream' }), /clashes with the counter deaths/);
  await upsertCounter({ name: 'boss_stream' });
  await assert.rejects(upsertCounter({ name: 'boss' }), /clashes with the counter boss_stream/);
  await assert.rejects(upsertCounter({ name: 'DEATHS', trigger: '!other' }), /already a counter called deaths/);
});

test('commands and counters cannot share a word, either way round', async () => {
  await assert.rejects(upsertCommand({ trigger: '!deaths', response: 'x' }), /!deaths is already used by the counter deaths/);
  await assert.rejects(upsertCommand({ trigger: '!rip', aliases: '!death', response: 'x' }), /!death is already used by the counter deaths/);
  await upsertCommand({ trigger: '!link', aliases: '!url', response: 'x' });
  await assert.rejects(upsertCounter({ name: 'link' }), /!link is already used by the command !link/);
  await assert.rejects(upsertCounter({ id: deaths().id, aliases: '!url' }), /!url is already used by the command !link/);
  await assert.rejects(upsertCounter({ name: 'falls', aliases: '!death' }), /!death is already used by the counter deaths/);
  assert.deepEqual(deaths().aliases, ['!death']);
});

test('a command made while counters were off does not stop other changes to the counter', async () => {
  featureOn = false;
  await upsertCommand({ trigger: '!death', response: 'x' });
  featureOn = true;
  await upsertCounter({ id: deaths().id, waitSeconds: 7 });
  assert.equal(deaths().waitSeconds, 7);
  const [cmd] = listCommands();
  await upsertCommand({ ...cmd, enabled: false });
  say('!death add');
  assert.deepEqual(numbers(), [13, 341]);
});

test('command replies and timed messages can use the numbers', () => {
  const ctx = { user: 'viewer_01', args: ['{deaths}'], uses: 4, platform: 'twitch' as const, channel: 'c' };
  assert.equal(fill('{count}: {deaths} / {Deaths_Stream} / {nothing} / {args}', ctx), '4: 340 / 12 / {nothing} / {deaths}');
});

test('renaming a counter keeps its own texts working', async () => {
  await upsertCounter({ id: deaths().id, name: 'falls', obsText: 'D {deaths} ({deaths_stream})' });
  const c = countersState().counters[0];
  assert.equal(c.obsText, 'D {falls} ({falls_stream})');
  assert.equal(c.checkedReply, '{falls_stream} this stream, {falls} total');
});

// ---------- the Counters tab ----------
test('saving a setting never puts back an old number', async () => {
  const { id } = deaths();
  say('!deaths add 3');
  await upsertCounter({ id, waitSeconds: 30 });
  assert.deepEqual(numbers(), [15, 343]);
  assert.equal(deaths().waitSeconds, 30);
});

test('settings stay inside their limits', async () => {
  await upsertCounter({ id: deaths().id, waitSeconds: 99999, maxStep: 0 });
  assert.equal(deaths().waitSeconds, 3600);
  assert.equal(deaths().maxStep, 1);
  await assert.rejects(upsertCounter({ id: deaths().id, total: -4 }), /whole number/);
  await assert.rejects(upsertCounter({ id: deaths().id, total: 2.5 }), /whole number/);
});

test('undo takes back one change, whoever made it', async () => {
  const { id } = deaths();
  say('!deaths add 3');
  say('!deaths add 5');
  await undoChange(id, deaths().changes[1].id);
  assert.deepEqual(numbers(), [17, 345]);
  await assert.rejects(undoChange(id, deaths().changes[1].id), /already undone/);
  await bumpCounter(id, 1);
  await bumpCounter(id, -1);
  await newStream(id);
  assert.deepEqual(numbers(), [0, 345]);
  await undoChange(id, deaths().changes[0].id);
  assert.deepEqual(numbers(), [17, 345]);
});

test('undoing a change from before a new stream or a corrected total leaves those alone', async () => {
  const { id } = deaths();
  say('!deaths add 3'); // 15, 343
  const add = deaths().changes[0].id;
  say('!deaths set 500');
  const set = deaths().changes[0].id;
  say('!deaths new');
  const fresh = deaths().changes[0].id;
  say('!deaths add 2'); // 2, 502
  await undoChange(id, add);
  assert.deepEqual(numbers(), [2, 502]);
  await undoChange(id, fresh);
  assert.deepEqual(numbers(), [14, 502]);
  await undoChange(id, set);
  assert.deepEqual(numbers(), [14, 342]);
});

test('undoing everything ends where it began, in any order', async () => {
  const { id } = deaths();
  for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]]) {
    await upsertCounter({ name: 'falls', total: 2 });
    const falls = () => countersState().counters.find((c) => c.name === 'falls')!;
    for (const text of ['add 3', 'remove 4', 'remove 10', 'add 1']) say(`!falls ${text}`, ['Streamer']);
    assert.deepEqual([falls().stream, falls().total], [1, 1]);
    const ids = falls().changes.map((c) => c.id);
    for (const i of order) await undoChange(falls().id, ids[i]);
    assert.deepEqual([falls().stream, falls().total], [0, 2], `order ${order}`);
    await deleteCounter(falls().id);
  }
  say('!deaths new');
  say('!deaths add 3');
  say('!deaths remove 3');
  const [remove, add] = deaths().changes;
  await undoChange(id, add.id);
  assert.deepEqual(numbers(), [0, 337]);
  await undoChange(id, remove.id);
  assert.deepEqual(numbers(), [0, 340]);
});

test('a remove typed at 0 is made again when an older change is undone', async () => {
  const { id } = await upsertCounter({ name: 'falls', total: 5, stream: 5 });
  for (const text of ['remove 5', 'remove 1', 'add 1']) say(`!falls ${text}`, ['Streamer']);
  const falls = () => countersState().counters.find((c) => c.id === id)!;
  await undoChange(id, falls().changes[2].id);
  assert.deepEqual([falls().stream, falls().total], [5, 5]);
});

test('a total set to the number it already had stays when an older change is undone', async () => {
  say('!deaths add 3');
  say('!deaths set 343');
  await undoChange(deaths().id, deaths().changes[1].id);
  assert.deepEqual(numbers(), [12, 343]);
});

// ---------- OBS ----------
test('OBS: closed, then opened, then closed again; counting never waits for it', async () => {
  const font = { face: 'Impact', size: 96 };
  const obs = new FakeObs({
    'Deaths text': { kind: 'text_gdiplus', settings: { text: 'old', font, color: 255 } },
    'Mac text': { kind: 'text_ft2_source', settings: {} },
    Webcam: { kind: 'dshow_input', settings: { text: 'untouched' } },
  });
  await upsertCounter({ id: deaths().id, obsSource: 'Deaths text', obsText: 'Deaths: {deaths}' });

  // Closed.
  const port = await obs.open();
  await obs.close();
  await connectObs({ port });
  say('!deaths add 3');
  assert.deepEqual(numbers(), [15, 343]);

  // Opened: the app connects by itself and writes the number it has now.
  await obs.open(port);
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 343', 15_000);
  assert.deepEqual(obsState().textSources, ['Deaths text', 'Mac text']);
  assert.deepEqual(obs.inputs['Deaths text'].settings, { text: 'Deaths: 343', font, color: 255 });

  // Only the text is ever sent, on top of the source's own settings.
  say('!deaths add');
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 344');
  for (const w of obs.writes) assert.deepEqual(w, { inputName: 'Deaths text', inputSettings: { text: w.inputSettings.text }, overlay: true });
  assert.deepEqual(obs.inputs.Webcam.settings, { text: 'untouched' });

  // Asking for the number writes nothing.
  const before = obs.writes.length;
  say('!deaths');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(obs.writes.length, before);

  // A source that is not a text source is left alone.
  await upsertCounter({ name: 'wins', obsSource: 'Webcam' });
  say('!wins add');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(obs.writes.some((w) => w.inputName === 'Webcam'), false);

  // OBS says no: the count stands, and the next change gets through.
  obs.refuse = true;
  say('!deaths add');
  await until(() => obs.writes.length > before);
  obs.refuse = false;
  say('!deaths add');
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 346');

  // Another scene collection has its own copy of the source, with an old number in it.
  obs.collection = 'Second';
  obs.inputs['Deaths text'].settings.text = 'Deaths: 1';
  obs.event('CurrentSceneCollectionChanged');
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 346');

  // Something else wrote over it: saving the counter puts it right.
  obs.inputs['Deaths text'].settings.text = 'other bot';
  await upsertCounter({ id: deaths().id });
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 346');

  // Deleted in OBS and made again.
  const gone = obs.inputs['Deaths text'];
  delete obs.inputs['Deaths text'];
  obs.event('InputRemoved');
  await until(() => !obsState().textSources.includes('Deaths text'));
  obs.inputs['Deaths text'] = { ...gone, settings: { ...gone.settings, text: 'new' } };
  obs.event('InputCreated');
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 346');

  // Switching to a profile with OBS off: nothing more is written, even before OBS is let go.
  obsOn = false;
  const writes = obs.writes.length;
  say('!deaths add');
  say('!deaths remove');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(obs.writes.length, writes);
  obsProfileChanged();
  obsOn = true;
  obsProfileChanged();
  await until(() => obs.writes.length > writes);

  // Another profile's counter writes its own number there after a switch.
  setActive('test');
  await reloadCounters();
  for (const c of [...countersState().counters]) await deleteCounter(c.id);
  await upsertCounter({ name: 'deaths', total: 7, obsSource: 'Deaths text' });
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 7');
  setActive('stream');
  await reloadCounters();
  await until(() => obs.inputs['Deaths text'].settings.text === 'Deaths: 346');

  // Closed again mid-stream.
  await obs.close();
  say('!deaths add');
  assert.equal(deaths().total, 347);
  await disconnectObs();
});

test('two counters cannot write to the same OBS source', async () => {
  await upsertCounter({ id: deaths().id, obsSource: 'Deaths text' });
  await assert.rejects(upsertCounter({ name: 'wins', obsSource: 'Deaths text' }), /already writes to "Deaths text"/);
});
