import test from 'node:test';
import assert from 'node:assert/strict';
import { createTwitchDeck } from '../src/deck-twitch.ts';
import { createDecks } from '../src/decks.ts';
import { createTwitchDesk } from '../src/twitch-desk.ts';
import { DESK_SCOPES } from '../src/twitch-auth.ts';

const profile = 'test';
const hold = { broadcaster_user_id: '1', message_id: 'real-message-id',
  user_name: 'Viewer', message: { text: 'Need review' }, held_at: new Date().toISOString() };
async function setup() {
  const scopes = new Set(Object.values(DESK_SCOPES));
  const calls: any[] = [];
  let signedIn = true;
  let result = false;
  const desk = createTwitchDesk({
    signedInUser: () => signedIn ? { userId: '1', login: 'example' } : null,
    hasScope: scope => scopes.has(scope),
    startDeskLogin: async () => assert.fail('Never authorize from the deck'),
    helix: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.startsWith('/clips?broadcaster_id=')) return { data: [{ id: 'new-id' }] };
      if (path.startsWith('/clips?id=')) return { data: result ? [{ id: 'new-id', broadcaster_id: '1' }] : [] };
      return {};
    },
  });
  const stream = desk.begin(profile, 'example');
  await stream.subscribe('1', async () => null);
  stream.receive('user.whisper.message', { to_user_id: '1', whisper_id: 'private-whisper', from_user_name: 'Other',
    whisper: { text: 'Never share this' } });
  const controls = createTwitchDeck(desk.deckState, desk.request, async () => {});
  const [review, clip] = controls.controls(profile);
  return { stream, desk, controls, review, clip, calls,
    signOut: () => { signedIn = false; }, confirm: () => { result = true; },
    disable: (scope: string) => { scopes.delete(scope); } };
}

test('Twitch permissions expand only for selected controls, without whispers, local session or real message IDs', async () => {
  const { stream, desk, controls, review, clip } = await setup();
  assert.deepEqual(controls.buttons([review.id], profile), []);
  stream.receive('automod.message.hold', hold);
  assert.deepEqual(controls.buttons(['action:other'], profile), []);
  assert.deepEqual(controls.buttons([clip.id], profile), [clip]);
  const enabled = controls.buttons([review.id], profile);
  assert.equal(enabled.length, 2);
  assert.deepEqual(controls.buttons([review.id], profile), enabled);
  assert.ok(enabled.every(button => button.value === 'Viewer · Need review'));
  assert.doesNotMatch(JSON.stringify(enabled), /real-message-id|private-whisper|Never share this/);
  assert.ok(!JSON.stringify([enabled, controls.controls(profile)]).includes(desk.deckState(profile)!.session));
  await assert.rejects(controls.press(review.id, profile));
  await assert.rejects(controls.press('twitch:allow:' + hold.message_id, profile));
});

test('Twitch decisions work once and expire after a decision from another moderator', async () => {
  const { stream, controls, review, calls } = await setup();
  stream.receive('automod.message.hold', hold);
  const [approve, deny] = controls.buttons([review.id], profile);
  await controls.press(approve.id, profile);
  assert.deepEqual(calls, [{ method: 'POST', path: '/moderation/automod/message',
    body: { user_id: '1', msg_id: hold.message_id, action: 'ALLOW' } }]);
  await assert.rejects(controls.press(deny.id, profile));
  const next = { ...hold, message_id: 'second' };
  stream.receive('automod.message.hold', next);
  const [other] = controls.buttons([review.id], profile);
  stream.receive('automod.message.update', next);
  await assert.rejects(controls.press(other.id, profile));
  assert.equal(calls.length, 1);
});

test('Twitch controls fail closed after changing permissions, profile, session or account', async () => {
  const { stream, desk, controls, review, clip, disable, signOut, calls } = await setup();
  stream.receive('automod.message.hold', hold);
  const [approve] = controls.buttons([review.id], profile);
  assert.deepEqual(controls.controls('stream'), []);
  await assert.rejects(controls.press(approve.id, 'stream'));
  disable(DESK_SCOPES.review);
  assert.deepEqual(controls.controls(profile), [clip]);
  await assert.rejects(controls.press(approve.id, profile));
  const next = desk.begin(profile, 'example');
  await next.subscribe('1', async () => null);
  assert.deepEqual(controls.buttons([clip.id, review.id], profile), []);
  await assert.rejects(controls.press(clip.id, profile));
  const [newClip] = controls.controls(profile);
  signOut();
  await assert.rejects(controls.press(newClip.id, profile));
  assert.deepEqual(calls, []);
});

test('deck clips wait for confirmation and never claim success for an unconfirmed request', async () => {
  const active = await setup();
  active.confirm();
  await active.controls.press(active.clip.id, profile);
  assert.deepEqual(active.calls.map(call => call.path), ['/clips?broadcaster_id=1', '/clips?id=new-id']);
  const stalled = await setup();
  await assert.rejects(stalled.controls.press(stalled.clip.id, profile), /did not confirm/);
  assert.equal(stalled.calls.filter(call => call.method === 'POST').length, 1);
});

test('paired local review and clip decks cannot access or press one another’s buttons', async t => {
  const d = await setup();
  const decks = createDecks(() => d.controls.controls(profile), id => d.controls.press(id, profile),
    ids => d.controls.buttons(ids, profile));
  t.after(() => decks.stop());
  async function pair(id: string) {
    const invite = await decks.update({ action: 'invite', name: 'Test', ids: [id], public: false });
    if (!('link' in invite)) throw new Error('Missing invitation');
    const { origin, hash } = new URL(invite.link);
    let token = '';
    function call(path: string, fields = {}) {
      return fetch(origin + '/' + path, { method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ invite: hash.slice(1), ...fields }) });
    }
    token = (await (await call('pair', { code: invite.code })).json()).token;
    assert.ok(token);
    return call;
  }
  const review = await pair(d.review.id), clips = await pair(d.clip.id);
  d.stream.receive('automod.message.hold', hold);
  const [approve, deny] = (await (await review('state')).json()).controls;
  const other = await (await clips('state')).json();
  assert.deepEqual(other.controls, [d.clip]);
  assert.equal((await clips('press', { id: approve.id })).status, 403);
  assert.equal((await review('press', { id: d.clip.id })).status, 403);
  assert.equal((await review('press', { id: deny.id })).status, 200);
  assert.equal(d.calls.length, 1);
  assert.equal(d.calls[0].body.action, 'DENY');
  assert.deepEqual((await (await review('state')).json()).controls, []);
  assert.doesNotMatch(JSON.stringify(decks.state().activity), /Need review|Never share this/);
});
