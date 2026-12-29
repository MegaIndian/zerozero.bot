import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createTwitchDesk } from '../src/twitch-desk.ts';
import { rewardFeed } from '../src/twitch-eventsub.ts';
import { SCOPES, BOT_SCOPES, DESK_SCOPES, TwitchApiError } from '../src/twitch-auth.ts';

const profile = 'test', channel = 'example';
const user = { userId: '123', login: 'host' };
const held = { broadcaster_user_id: '456', message_id: 'one', message: { text: 'held text' },
  user_name: 'Viewer', automod: { category: 'Aggression' } };
const privateMessage = { to_user_id: '123', whisper_id: 'inbox-id', from_user_name: 'Sender', whisper: { text: 'not for chat' } };

async function setup(scopes: string[] = Object.values(DESK_SCOPES)) {
  const calls: any[] = [], subscriptions: any[] = [];
  let account = user;
  let respond = (_path: string): any => ({ data: [{ broadcaster_id: '456', emote_mode: true }] });
  const controller = createTwitchDesk({
    hasScope: scope => scopes.includes(scope),
    signedInUser: () => account,
    helix: async (method, path, body) => {
      calls.push({ method, path, body });
      return respond(path);
    },
    startDeskLogin: async (whispers, clips) => {
      calls.push({ whispers, clips });
      return { type: 'auth', platform: 'twitch', status: 'pending', userCode: 'sample' };
    },
  });
  const stream = controller.begin(profile, channel);
  await stream.subscribe('456', async (type, version, condition) => {
    subscriptions.push({ type, version, condition });
    return null;
  });
  const { session } = await controller.request({ action: 'status', profile }, profile) as any;
  const request = (action: string, fields = {}): Promise<any> => controller.request({ profile, session, action, ...fields }, profile);
  return { controller, stream, calls, request, subscriptions,
    setUser: (next: typeof user) => { account = next; },
    answer: (fn: typeof respond) => { respond = fn; } };
}

test('desk permissions are optional and ordinary sign-in cannot read whispers or allow AutoMod messages', async () => {
  for (const scope of Object.values(DESK_SCOPES)) {
    assert.ok(!SCOPES.includes(scope) && !BOT_SCOPES.includes(scope));
  }
  const d = await setup([]);
  assert.equal(d.subscriptions.length, 0);
  for (const name of ['modes', 'queue', 'whispers', 'clip']) await assert.rejects(d.request(name), /Reconnect/);
  await d.request('connect');
  await d.request('connect', { whispers: true, clips: true });
  assert.deepEqual(d.calls, [{ whispers: false, clips: false }, { whispers: true, clips: true }]);
});

test('Twitch modes update only the selected setting for the resolved channel and signed-in moderator', async () => {
  const d = await setup();
  const { modes } = await d.request('modes');
  assert.equal(modes.length, 5);
  assert.ok(modes.find((m: any) => m.mode === 'emote_mode').enabled);
  const slow = { mode: 'slow_mode', enabled: true, duration: 5 };
  await d.request('change', { ...slow, broadcaster_id: 'wrong', moderator_id: 'wrong' });
  assert.deepEqual(d.calls.at(-1), { method: 'PATCH', path: '/chat/settings?broadcaster_id=456&moderator_id=123',
    body: { slow_mode: true, slow_mode_wait_time: 5 } });
  await d.request('change', { ...slow, enabled: false });
  assert.deepEqual(d.calls.at(-1).body, { slow_mode: false });
  await d.request('change', { mode: 'follower_mode', enabled: true, duration: 0 });
  assert.deepEqual(d.calls.at(-1).body, { follower_mode: true, follower_mode_duration: 0 });
  for (const invalid of [{ duration: 2 }, { duration: 121 }, { enabled: 'yes' }, { mode: 'different' },
    { mode: 'follower_mode', duration: 129601 }]) await assert.rejects(d.request('change', { ...slow, ...invalid }));
  assert.equal(d.calls.length, 4);
});

test('holds and whispers are private, distinct, deduplicated and bound to the event subscription', async () => {
  const d = await setup();
  assert.deepEqual(d.subscriptions, [
    { type: 'automod.message.hold', version: '2', condition: { broadcaster_user_id: '456', moderator_user_id: '123' } },
    { type: 'automod.message.update', version: '2', condition: { broadcaster_user_id: '456', moderator_user_id: '123' } },
    { type: 'user.whisper.message', version: '1', condition: { user_id: '123' } },
  ]);
  d.stream.receive('automod.message.hold', { ...held, broadcaster_user_id: 'foreign', message_id: 'foreign' });
  d.stream.receive('user.whisper.message', { ...privateMessage, to_user_id: 'foreign', whisper_id: 'foreign' });
  for (let i = 0; i < 2; i++) {
    d.stream.receive('automod.message.hold', held);
    d.stream.receive('user.whisper.message', privateMessage);
  }
  assert.doesNotMatch(JSON.stringify(await d.request('status')), /held text|not for chat/);
  assert.deepEqual((await d.request('queue')).items.map((m: any) => m.text), ['held text']);
  assert.deepEqual((await d.request('whispers')).items.map((m: any) => m.text), ['not for chat']);
  await d.request('clear');
  assert.deepEqual((await d.request('whispers')).items, []);
  d.stream.receive('automod.message.update', held);
  d.stream.receive('automod.message.hold', held);
  assert.deepEqual((await d.request('queue')).items, []);
});

test('only a pending hold can be decided once, and a failed decision can be retried', async () => {
  const d = await setup();
  const decision = { decision: 'ALLOW', id: 'one' };
  await assert.rejects(d.request('decide', decision));
  d.stream.receive('automod.message.hold', held);
  await assert.rejects(d.request('decide', { ...decision, decision: 'OTHER' }));
  d.answer(() => { throw new TwitchApiError(403, 'Permission denied'); });
  await assert.rejects(d.request('decide', decision), /Permission denied/);
  d.answer(() => ({}));
  const first = d.request('decide', decision);
  await assert.rejects(d.request('decide', decision));
  assert.deepEqual((await first).items, []);
  assert.equal(d.calls.length, 2);
  assert.deepEqual(d.calls.at(-1), { method: 'POST', path: '/moderation/automod/message',
    body: { user_id: '123', msg_id: 'one', action: 'ALLOW' } });
});

test('a stale account, profile or session cannot see or manage private events', async () => {
  const d = await setup();
  d.stream.receive('user.whisper.message', privateMessage);
  await assert.rejects(d.request('whispers', { session: 'previous' }));
  await assert.rejects(d.request('whispers', { profile: 'stream' }));
  d.setUser({ ...user, userId: '321' });
  await assert.rejects(d.request('whispers'));
  d.setUser(user);
  d.controller.begin(profile, channel);
  await assert.rejects(d.request('whispers'));
  d.controller.begin(null, channel);
  await assert.rejects(d.request('status'));
});

test('clips require channel confirmation and are only shown as created after a matching Twitch response', async () => {
  const d = await setup();
  await assert.rejects(d.request('clip', { confirmChannel: 'another' }));
  d.answer(() => ({ data: [{ id: 'clip-id' }] }));
  assert.equal((await d.request('clip', { confirmChannel: channel })).state, 'pending');
  assert.equal(d.calls[0].path, '/clips?broadcaster_id=456');
  await assert.rejects(d.request('clip', { confirmChannel: channel }));
  assert.equal((await d.request('clipStatus')).state, 'pending');
  d.answer(() => ({ data: [{ id: 'clip-id', broadcaster_id: '456' }] }));
  assert.deepEqual(await d.request('clipStatus'), { id: 'clip-id', state: 'created' });
  assert.equal(d.calls.at(-1).path, '/clips?id=clip-id');
});

test('non-text custom rewards reach automation once without duplicating or bypassing screened chat', () => {
  const events: any[] = [];
  const receive = rewardFeed('456', event => events.push(event));
  const event = { id: 'r1', broadcaster_user_id: '456', user_input: '', user_name: 'Viewer', user_id: '777',
    reward: { id: 'r', title: 'Hydrate', cost: 500 } };
  receive({ ...event, broadcaster_user_id: 'other' });
  receive({ ...event, user_input: 'text from chat' });
  receive(event);
  receive(event);
  assert.deepEqual(events, [{ type: 'reward', platform: 'twitch', id: 'r1', user: 'Viewer', userId: '777',
    rewardId: 'r', title: 'Hydrate', value: 'Hydrate', amount: 500 }]);
});

test('private UI never mounts in OBS sources, pop-outs or detached chat windows', () => {
  const js = readFileSync(new URL('../public/twitch-desk.js', import.meta.url), 'utf8');
  for (const search of ['?overlay=1', '?popout=activity', '?chat=another']) {
    runInNewContext(js, { location: { search }, URLSearchParams });
  }
});
