import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { allTime } from '../src/all-time.ts';
import { dataDir } from '../src/settings.ts';
import { addActivity, initActivity, loadActivity } from '../src/activity.ts';
import { logChat, loadChat } from '../src/chat-log.ts';
import { openRecent } from '../src/recent-chat.ts';
import { viewerList } from '../src/viewer-list.ts';
import { locked, removeRange } from '../src/retention.ts';

const dir = dataDir(), profile = 'sample', channel = 'example';
const profileDir = join(dir, 'profiles', profile);
const t = Date.UTC(2025, 3, 2, 10), now = t + 864000000;
const q = { dir, profile, profileDir, channel, now, cutoff: 0, save: true, unassigned: false };
const scope = { profile, channel };
const key = JSON.stringify([profile, channel, '123', 'stream1']);
const file = (folder: string) => join(dir, folder, '2025-04-02.jsonl');
async function seed(folder: string, ...rows: any[]) {
  await mkdir(join(dir, folder), { recursive: true });
  await writeFile(file(folder), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
}

test('rebuild from retained observations, scoped chat and activity, with safe ID and time handling', async () => {
  const message = { p: 'twitch', u: 'Before', t, uid: '111', m: 'private text', directory: { ...scope, id: 'one' } };
  const account = { name: 'Before', login: 'before', uid: '111' };
  const snapshot = { key, t, accounts: [account] };
  await seed('chat-presence', { ...snapshot, id: 'one' }, { ...snapshot, id: 'one' },
    { key: JSON.stringify([profile, channel, '123', 'stream2']), t: t + 200,
      accounts: [{ name: 'Quiet', login: 'quiet' }] },
    { ...snapshot, key: JSON.stringify(['else', channel, '123', 'stream1']), t: t + 600 },
    { ...snapshot, key: JSON.stringify([profile, 'else', '123', 'stream1']), t: t + 700 });
  await seed('chat-history', message, { ...message, u: 'After', t: t + 100, e: 'bits', h: 1,
    directory: { ...scope, id: 'two' } },
    { ...message, u: 'After', uid: '222', directory: { ...scope, id: 'three' } },
    { ...message, u: 'Other', uid: '333', directory: { ...scope, profile: 'other' } },
    { ...message, u: 'Other', uid: '333', directory: { ...scope, channel: 'other' } },
    { ...message, u: 'Other', uid: '333', directory: undefined, otherChannel: true },
    { ...message, u: 'Other', uid: '333', p: 'youtube' },
    { ...message, u: 'Other', uid: '333', t: now + 1 },
    { ...message, u: 'Notice', h: 1, uid: '333', directory: scope },
    { ...message, u: 'Unknown', uid: '444', directory: undefined });
  const follow = { platform: 'twitch', kind: 'follow', user: 'Before', time: t + 999, directory: scope };
  await seed('activity', follow, { ...follow, user: 'Follower' },
    { ...follow, kind: 'gift', user: 'Hidden', anonymous: true, recipient: 'Recipient' },
    { ...follow, kind: 'raid', user: 'Raider', count: 1000, message: 'private text' },
    { ...follow, kind: 'timeout', user: 'Target', moderator: 'Hidden', reason: 'private text' },
    { ...follow, kind: 'ai-prediction', user: 'Hidden' },
    { ...follow, user: 'Legacy', directory: undefined });
  const { rows, warning } = await allTime(q);
  assert.match(warning, /Unassigned/);
  assert.equal(rows.length, 7);
  assert.equal(rows.filter(r => r.name === 'After').length, 2);
  const renamed = rows.find(r => r.messages === 2)!;
  assert.deepEqual([renamed.first, renamed.last, renamed.sources], [t, t + 100, ['Chat', 'Follow']]);
  assert.equal(rows.filter(r => r.observed).length, 3);
  assert.equal(rows.find(r => r.name === 'Quiet')?.messages, 0);
  assert.equal(rows.filter(r => !r.observed && !r.messages).length, 4);
  assert.doesNotMatch(JSON.stringify(rows), /private text|Hidden|Unknown|Other|uid|directory/);
  assert.deepEqual((await allTime({ ...q, unassigned: true })).rows.map(r => r.name).sort(), ['Legacy', 'Unknown']);
  assert.equal((await allTime({ ...q, cutoff: t + 101 })).rows.filter(r => r.observed).length, 1);
  await removeRange(t - 1, t + 1000);
  assert.equal((await allTime(q)).rows.length, 0);
});

test('legacy hash survives index rotation, requires the exact retained row, and clears with chat', async () => {
  const msg = { type: 'chat', platform: 'twitch', user: 'Sample', userId: '777', id: 'legacy', time: t,
    parts: [{ type: 'text', text: 'private text' }], kind: 'message', badges: [] } as const;
  const config = { twitchChannel: '#Example', youtubeChannel: '' };
  const legacy = await openRecent(profileDir);
  logChat({ ...msg, parts: [...msg.parts], badges: [] });
  legacy.track({ ...msg, parts: [...msg.parts], badges: [] }, config);
  await legacy.flush();
  await loadChat(t, t);
  assert.equal((await allTime(q)).rows.length, 1);
  const recent = await openRecent(profileDir, { root: dir, profile });
  for (let i = 0; i < 210; i++)
    recent.track({ ...msg, id: 'new-' + i, time: t + i + 1, parts: [...msg.parts], badges: [] }, config);
  await recent.flush();
  assert.doesNotMatch(await readFile(file('chat-presence'), 'utf8'), /private text|Sample/);
  assert.equal((await allTime(q)).rows[0].messages, 1);
  await seed('chat-history', { t, p: 'twitch', u: 'Sample', uid: '777', m: 'different' });
  assert.equal((await allTime(q)).rows.length, 0);
  await removeRange(t - 1, t + 1);
});

test('private provenance stays on disk, never in public history, even offline with saving paused', async () => {
  initActivity(() => {}, () => profile);
  const event = addActivity({ platform: 'twitch', kind: 'follow', user: 'Guest', time: t }, { channel, uid: '111' });
  logChat({ type: 'chat', platform: 'twitch', user: 'Guest', userId: '111', id: 'abc', time: t,
    parts: [{ type: 'text', text: 'private text' }], kind: 'message', badges: [] }, scope);
  assert(!('directory' in event));
  assert(!('directory' in (await loadActivity(t, t))[0]));
  assert(!('directory' in (await loadChat(t, t))[0]));
  const list = viewerList(dir, profile, channel, () => false, async () => [], async () => []);
  list.message({ t, login: 'volatile', name: 'Volatile', id: 'unsaved' });
  await list.confirm({ owner: '123', stream: 'abc', since: t }, t);
  await locked(async () => {});
  const { rows, warning } = await allTime({ ...q, save: false });
  assert.match(warning, /Save chat is off/);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].sources, ['Chat', 'Follow']);
  await removeRange(t - 1, t + 1);
  assert.equal((await allTime(q)).rows.length, 0);
});

test('EventSub follows belong to the current profile and channel, never Unassigned', async () => {
  const { recordFollow } = await import('../src/twitch-eventsub.ts');
  const { flushActivity } = await import('../src/activity.ts');
  initActivity(() => {}, login => login === channel ? profile : undefined);
  recordFollow(channel, { user_id: '987', user_login: 'guest', user_name: 'Guest', followed_at: new Date(t).toISOString() }, 'follow');
  await flushActivity();
  const { rows } = await allTime(q);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Guest');
  assert.deepEqual(rows[0].sources, ['Follow']);
  for (const other of [{ profile: 'else' }, { channel: 'else' }, { unassigned: true }])
    assert.equal((await allTime({ ...q, ...other })).rows.length, 0);
});
