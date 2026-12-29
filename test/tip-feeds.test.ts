import test from 'node:test';
import assert from 'node:assert/strict';
import { createTipFeeds } from '../src/tip-feeds.ts';

class MockSocket extends EventTarget {
  sent: string[] = [];
  readyState = 1;
  send(frame: string) { this.sent.push(frame); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  receive(frame: any) {
    this.dispatchEvent(new MessageEvent('message', { data: typeof frame === 'string' ? frame : JSON.stringify(frame) }));
  }
}
async function fixture(t: test.TestContext) {
  const sockets: MockSocket[] = [], events: any[] = [];
  const secrets = new Map<string, string>();
  const feeds = createTipFeeds((event, profile) => events.push({ ...event, profile }), {
    socket: () => {
      const socket = new MockSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    ownerKey: profile => profile,
    loadSecret: async key => secrets.get(key) || null,
    saveSecret: async (key, token) => { secrets.set(key, token); },
    deleteSecret: async key => { secrets.delete(key); },
  });
  t.after(() => feeds.stop());
  await feeds.start('a');
  const request = (action: string, extra = {}) => feeds.request({ profile: 'a', action, ...extra }, 'a');
  return { feeds, sockets, request, events, secrets };
}

test('StreamElements sends only accepted tips and merch for subscribed rooms and strips private fields', async t => {
  const { request, events, sockets } = await fixture(t);
  const result = await request('connect', { provider: 'streamelements', token: 'dummyJwtToken' });
  assert.ok(!JSON.stringify(result).includes('dummyJwtToken'));
  const [s] = sockets;
  s.receive({ type: 'welcome' });
  assert.deepEqual(s.sent.map(frame => JSON.parse(frame).data.topic), ['channel.tips', 'channel.activities']);
  const donation = { user: { username: 'Viewer', email: 'private' }, amount: '3.40', currency: 'usd', message: 'hello' };
  const data = { _id: 'tip1', approved: 'allowed', status: 'success', donation, channel: 'a' };
  const tip = { type: 'message', topic: 'channel.tips', room: 'a', data };
  s.receive(tip);
  for (const topic of ['channel.tips', 'channel.activities'])
    s.receive({ type: 'response', nonce: topic, data: { topic, room: 'a' } });
  for (const invalid of [{ approved: 'pending' }, { status: 'failed' }, { channel: 'b' }, { isTest: true }])
    s.receive({ ...tip, data: { ...data, ...invalid } });
  assert.equal(events.length, 0);
  s.receive(tip);
  s.receive(tip);
  s.receive({ type: 'message', topic: 'channel.activities', data: { type: 'merch', activityId: 'id-2', channel: 'a', data: { username: 'Alias', address: 'private' } } });
  assert.deepEqual(events, [
    { profile: 'a', type: 'external', value: 'streamelements.tip', user: 'Viewer', amount: 3.4, currency: 'USD', message: 'hello' },
    { profile: 'a', type: 'external', value: 'streamelements.merch', user: 'Alias', amount: 0, currency: '', message: 'Merch order' },
  ]);
});

test('partial grants accept tips only, restore on profile return, and stop on forget', async t => {
  const { feeds, request, events, sockets, secrets } = await fixture(t);
  const provider = 'streamelements';
  await request('connect', { provider, token: 'dummyJwtToken' });
  const [s] = sockets;
  s.receive({ type: 'welcome' });
  s.receive({ type: 'response', nonce: 'channel.tips', data: { topic: 'channel.tips', room: 'a' } });
  s.receive({ type: 'response', nonce: 'channel.activities', error: 'dummyJwtToken' });
  assert.match(JSON.stringify(await request('status')), /Tips only/);
  await feeds.start('b');
  assert.equal(s.readyState, 3);
  s.receive({ type: 'message', room: 'a', topic: 'channel.tips', data: { _id: 'x', channel: 'a', approved: 'allowed', status: 'success', donation: { amount: 1, currency: 'USD' } } });
  assert.equal(events.length, 0);
  assert.equal(sockets.length, 1);
  await assert.rejects(request('status'));
  await feeds.start('a');
  assert.equal(sockets.length, 2);
  await request('forget', { provider });
  assert.equal(sockets[1].readyState, 3);
  assert.equal(secrets.size, 0);
  await feeds.start(null);
  await assert.rejects(request('status'));
});

test('Streamlabs accepts Socket.IO donations only after handshake and rejects other origins, invalid amounts and duplicates', async t => {
  const { request, events, sockets } = await fixture(t);
  await request('connect', { provider: 'streamlabs', token: 'stubSocketToken' });
  const [s] = sockets;
  const tip = { _id: 'abc', name: 'Viewer', amount: '1.2', currency: 'EUR', message: 'gg', email: 'private' };
  const frame = (extra = {}) => '42' + JSON.stringify(['event', { type: 'donation', message: [tip], ...extra }]);
  s.receive(frame());
  s.receive('0{"pingInterval":25000,"pingTimeout":5000}');
  s.receive('40');
  s.receive(frame({ for: 'twitch_account' }));
  s.receive(frame({ message: [{ ...tip, amount: -1 }] }));
  s.receive(frame({ isTest: true }));
  s.receive(frame({ type: 'merch' }));
  assert.equal(events.length, 0);
  s.receive(frame());
  s.receive(frame());
  assert.deepEqual(events, [{ profile: 'a', type: 'external', value: 'streamlabs.tip', user: 'Viewer', amount: 1.2, currency: 'EUR', message: 'gg' }]);
});

test('local forwarding is opt-in for Streamlabs merch only and expires on profile changes', async t => {
  const { request, feeds, events } = await fixture(t);
  const order = { provider: 'streamlabs', kind: 'merch', id: 'event-1', user: 'Alias' };
  await assert.rejects(request('forward', order));
  await request('bridge', { on: true });
  for (const invalid of [{ profile: 'b' }, { provider: 'streamelements' }, { kind: 'tip' }, { id: 'bad id' }, { user: '' }])
    await assert.rejects(request('forward', { ...order, ...invalid }));
  assert.deepEqual(await request('forward', order), { accepted: true });
  assert.deepEqual(await request('forward', order), { accepted: false });
  assert.equal(events.length, 1);
  await feeds.start('b');
  await feeds.start('a');
  await assert.rejects(request('forward', order));
});
