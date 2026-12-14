// Past timeouts and bans on the note card: whose they are, which channel, and what is counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addActivity, initActivity } from '../src/activity.ts';
import { initPeople, pastRemovals } from '../src/people.ts';

let channel = 'my_channel';
initActivity(() => {});
await initPeople(() => {}, () => channel);

const MIN = 60_000;
const now = Date.now();
const row = (kind: 'ban' | 'timeout' | 'unban' | 'follow', userId: string | undefined, ago: number, more = {}) =>
  addActivity({ platform: 'twitch', kind, user: 'nightowl', userId, channel: 'my_channel', time: now - ago, ...more });

test('counts their own timeouts and bans, newest first, also under an old name', async () => {
  row('timeout', '1', 9 * MIN, { user: 'old_name', duration: 600, reason: 'Spoilers', moderator: 'mod_1' });
  row('ban', '1', 8 * MIN);
  row('unban', '1', 7 * MIN);
  row('follow', '1', 6 * MIN);
  row('ban', '2', 5 * MIN); // someone else who has the name now
  const past = await pastRemovals({ platform: 'twitch', userId: '1', user: 'NightOwl' });
  assert.deepEqual(past.count, { timeout: 1, ban: 1, unban: 1 });
  assert.deepEqual(past.items.map((a) => a.kind), ['unban', 'ban', 'timeout']);
  assert.equal(past.items[2].reason, 'Spoilers');
  assert.equal(past.items[2].moderator, 'mod_1');
  assert.equal(past.items[2].duration, 600);
});

test('rows saved before this feature: ID from the row, else the name (Twitch only)', async () => {
  row('ban', undefined, 4 * MIN, { user: 'renamed', channel: undefined, id: 'twitch-clear-30-1700000000000' });
  row('timeout', undefined, 3 * MIN, { user: 'Day_Owl', channel: undefined, id: 'twitch-ban-abc' });
  assert.equal((await pastRemovals({ platform: 'twitch', userId: '30', user: 'day_owl' })).count.ban, 1);
  assert.equal((await pastRemovals({ platform: 'twitch', userId: '31', user: 'day_owl' })).count.timeout, 1);
  row('ban', undefined, 2 * MIN, { platform: 'youtube', user: 'Sam', channel: undefined, id: 'youtube-removed-UC_a-b-28333333' });
  assert.equal((await pastRemovals({ platform: 'youtube', userId: 'UC_a-b', user: 'x' })).count.ban, 1);
  assert.equal((await pastRemovals({ platform: 'youtube', userId: 'UC_other', user: 'Sam' })).count.ban, 0);
});

test('leaves out another Twitch channel and anything over a year old', async () => {
  row('ban', '40', 10 * MIN, { channel: 'other_channel' });
  row('ban', '40', 400 * 86_400_000);
  const me = { platform: 'twitch', userId: '40', user: 'x' };
  assert.equal((await pastRemovals(me)).items.length, 0);
  channel = 'other_channel';
  assert.equal((await pastRemovals(me)).count.ban, 1);
  channel = 'my_channel';
});

test('the same timeout from chat and from the mod feed counts once, whatever the two call them', async () => {
  row('timeout', '50', 0, { user: 'neko_login', duration: 60 });
  row('timeout', '50', 1000, { user: 'ネコ', moderator: 'mod_1', reason: 'Spam' });
  const past = await pastRemovals({ platform: 'twitch', userId: '50', user: 'ネコ' });
  assert.equal(past.count.timeout, 1);
  assert.equal(past.items[0].reason, 'Spam');
});

test('refuses a message with no account', async () => {
  await assert.rejects(pastRemovals({ platform: 'twitch', userId: '', user: 'x' }), /no account ID/);
});
