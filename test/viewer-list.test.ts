import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { viewerList } from '../src/viewer-list.ts';
import { locked, removeRange } from '../src/retention.ts';
import { dataDir } from '../src/settings.ts';
import { startTwitch } from '../src/twitch.ts';

const start = Date.UTC(2026, 0, 1, 23, 59, 59);
const b = { owner: '10', stream: '101', since: start };
const quiet = { name: 'Silent', login: 'silent' };
const msg = { t: start + 4, name: 'Sender', login: 'sender', id: 'abc' };
const empty = async () => [];
const temp = () => mkdtemp(join(tmpdir(), 'roster-'));

test('closed panel, partial outages, message deduplication, snapshot expiry and new broadcasts', async () => {
  let now = start + 10, fail = false;
  const list = viewerList(await temp(), 'a', 'one', () => false, empty, async () => {
    if (fail) throw new Error('Retry');
    return [quiet];
  }, () => now);
  list.message(msg);
  await list.confirm(b, now);
  list.message(msg);
  assert.equal(list.read().status, 'current');
  assert.deepEqual(list.read().now.map(a => a.login), ['silent']);
  assert.equal(list.read().seen.find(a => a.login === 'sender')?.messages, 1);
  now += 61000;
  assert.equal(list.read().status, 'stale');
  assert.deepEqual(list.read().now, []);
  fail = true;
  await list.confirm(b, now);
  assert.equal(list.read().reason, 'Retry');
  assert.equal(list.read().seen.length, 2);
  list.message({ ...msg, id: 'new', t: now + 5 });
  await list.confirm({ ...b, stream: '102', since: now + 1 }, now + 10);
  assert.equal(list.read().status, 'unavailable');
  assert.equal(list.read().seen.length, 1);
  assert.equal(list.read().seen[0].first, now + 5);
  await list.confirm(null, now + 20);
  assert.equal(list.read().status, 'ended');
  assert.equal(list.read().seen.length, 1);
});

test('restart across UTC midnight, scoped saved chat, retention and clear', async () => {
  const now = start + 3000;
  const make = (profile = 'a', channel = 'one', saved = empty) =>
    viewerList(dataDir(), profile, channel, () => true, saved, async () => { throw new Error('Unavailable'); }, () => now);
  const live = viewerList(dataDir(), 'a', 'one', () => true, empty, async () => [quiet], () => now);
  await live.confirm(b, start + 1);
  live.message({ ...msg, t: now });
  await locked(async () => {});
  const restored = make('a', 'one', async () => [{ ...msg, t: now }, { ...msg, id: 'extra', t: start + 500 }]);
  await restored.confirm(b, now);
  assert.equal(restored.read().status, 'stale');
  assert.equal(restored.read().updated, start + 1);
  assert.equal(restored.read().seen.length, 2);
  assert.equal(restored.read().seen.find(a => a.login === 'sender')?.messages, 2);
  for (const other of [make('b'), make('a', 'two')]) {
    await other.confirm(b, now);
    assert.equal(other.read().seen.length, 0);
  }
  const removed = await removeRange(start, now);
  assert.equal(removed.byFolder['chat-presence'], 2);
  const cleared = make();
  await cleared.confirm(b, now);
  assert.deepEqual(cleared.read().seen, []);
});

test('a complete empty page replaces current accounts but keeps previously observed participants', async () => {
  let now = start + 1;
  const list = viewerList(await temp(), 'a', 'one', () => false, empty,
    async () => now === start + 1 ? [quiet] : [], () => now);
  await list.confirm(b, now);
  await list.confirm(undefined, ++now);
  assert.equal(list.read().status, 'stale');
  await list.confirm(b, ++now);
  assert.equal(list.read().status, 'current');
  assert.equal(list.read().now.length, 0);
  assert.equal(list.read().seen.length, 1);
});

test('disabled saving and late response from an old session', async () => {
  const dir = await temp();
  const delayed = Promise.withResolvers<typeof quiet[]>();
  const list = viewerList(dir, 'a', 'one', () => false, async () => [msg], () => delayed.promise);
  const running = list.confirm(b, start);
  await new Promise(resolve => setImmediate(resolve));
  list.message(msg);
  list.stop();
  delayed.resolve([quiet]);
  await running;
  await locked(async () => {});
  assert.deepEqual(list.read().seen, []);
  assert.deepEqual(await readdir(dir), []);
});

test('mock Twitch source collects local PRIVMSG only, without opening a panel or changing owner checks', async t => {
  const original = globalThis.WebSocket;
  const socket = new EventTarget();
  globalThis.WebSocket = class extends EventTarget {
    constructor() { super(); return Object.assign(socket, { close() {} }); }
  } as any;
  t.after(() => { globalThis.WebSocket = original; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { user: { id: '10',
    stream: { id: '101', createdAt: new Date(start).toISOString(), viewersCount: 12 } } } }));
  const ready = Promise.withResolvers<void>();
  const list = viewerList(await temp(), 'a', 'one', () => false, empty, async () => [quiet]);
  const source = startTwitch('one', () => {}, {}, stream => assert.equal(stream, undefined), {
    message: list.message, async confirm(value, at) {
      assert.deepEqual(value, b);
      await list.confirm(value, at);
      ready.resolve();
    },
  });
  t.after(() => source.stop());
  await ready.promise;
  for (const room of ['10', '11']) socket.dispatchEvent(new MessageEvent('message', {
    data: '@room-id=10;source-room-id=' + room + ';display-name=Sender;id=' + room + ' :sender!x PRIVMSG #one :hi',
  }));
  assert.equal(list.read().seen.length, 2);
  assert.equal(list.read().seen.find(a => a.login === 'sender')?.messages, 1);
});

test('offline freezes silent accounts and senders until the next broadcast or reset', async () => {
  const late = Promise.withResolvers<typeof quiet[]>();
  let n = 0;
  const dir = await temp();
  const list = viewerList(dir, 'a', 'one', () => false, empty,
    async () => ++n === 1 ? [quiet] : n === 2 ? late.promise : [], () => start + 20);
  await list.confirm(b, start + 1);
  list.message(msg);
  const poll = list.confirm(b, start + 5);
  await list.confirm(null, start + 6);
  list.message({...msg, id:'offline', t:start + 7});
  late.resolve([{login:'late',name:'Late'}]);
  await poll;
  await list.confirm(undefined, start + 8);
  await list.confirm(null, start + 9);
  const ended = list.read();
  assert.equal(ended.status, 'ended');
  assert.deepEqual(ended.now, []);
  assert.deepEqual(ended.seen.map(r=>r.messages), [0,1]);
  assert.match(ended.reason,/last stream/);
  const other = viewerList(dir, 'b', 'one', () => false, empty, empty);
  assert.deepEqual(other.read().seen, []);
  await list.confirm({...b,stream:'102',since:start + 10}, start + 12);
  assert.deepEqual(list.read().seen, []);
  list.message({...msg,t:start + 13});
  await list.confirm(null, start + 14);
  assert.equal(list.read().seen.length, 1);
  list.stop();
  assert.deepEqual(list.read().seen, []);
});
