// Other people's chats: what can be added, what is saved, and that their chat stays out of the bot.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { profileDir, setActive } from '../src/profiles.ts';
import { loadFeatureChoices, setFeature } from '../src/settings.ts';
import { loadActivity, initActivity } from '../src/activity.ts';
import { addChat, CHATS_MAX, chatsState, cleanChat, initChats, inOrder, reloadChats, removeChat, removeGroup, saveGroup, stamp } from '../src/other-chats.ts';

// Twitch's chat server and YouTube, faked: nothing here goes online.
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  constructor() { super(); FakeSocket.all.push(this); }
  send(s: string) { this.sent.push(s); }
  close() { this.closed = true; }
  line(s: string) { this.dispatchEvent(new MessageEvent('message', { data: `${s}\r\n` })); }
}
const asked: string[] = [];
globalThis.WebSocket = FakeSocket as any;
globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response('', { status: 503 }); }) as any;

const sent: any[] = [];
const activity: any[] = [];
initActivity((e) => void activity.push(e));
setActive('test');
await loadFeatureChoices();
await initChats((e) => void sent.push(e), () => ({ twitchChannel: 'https://twitch.tv/My_Channel', youtubeChannel: '@me' }));

beforeEach(async () => {
  for (const c of chatsState().chats) await removeChat(c.id);
  sent.length = activity.length = asked.length = FakeSocket.all.length = 0;
});
const saved = () => JSON.parse(readFileSync(join(profileDir('test'), 'other-chats.json'), 'utf8')).chats;

test('understands names, handles and links, and refuses the rest', () => {
  assert.deepEqual(cleanChat({ channel: ' @Friend_1 ', platform: 'twitch' }), { platform: 'twitch', channel: 'friend_1', label: 'friend_1' });
  assert.equal(cleanChat({ channel: 'https://www.twitch.tv/Friend_1', platform: 'youtube' }).platform, 'twitch');
  assert.deepEqual(cleanChat({ channel: 'https://youtube.com/@Friend', platform: 'twitch' }), { platform: 'youtube', channel: 'https://youtube.com/@Friend', label: '@Friend' });
  assert.equal(cleanChat({ channel: 'https://youtu.be/abcdefghijk' }).label, 'YouTube stream');
  assert.throws(() => cleanChat({ channel: '' }), /Type a channel name/);
  assert.throws(() => cleanChat({ channel: 'two words', platform: 'twitch' }), /isn’t a Twitch channel/);
  assert.throws(() => cleanChat({ channel: 'two words', platform: 'youtube' }), /isn’t a YouTube/);
  assert.throws(() => cleanChat({ channel: 'a', platform: 'kick' }), /Pick Twitch or YouTube/);
});

test('refuses your own chat, the same one twice, and too many', async () => {
  await assert.rejects(addChat({ channel: 'my_channel', platform: 'twitch' }), /your own chat/);
  await assert.rejects(addChat({ channel: 'https://youtube.com/@ME', platform: 'youtube' }), /your own chat/);
  await addChat({ channel: 'friend', platform: 'twitch' });
  await assert.rejects(addChat({ channel: 'twitch.tv/Friend', platform: 'twitch' }), /already open/);
  for (let i = 1; i < CHATS_MAX; i++) await addChat({ channel: `f${i}`, platform: 'twitch' });
  await assert.rejects(addChat({ channel: 'one_more', platform: 'twitch' }), /most chats/);
  assert.equal(saved().length, CHATS_MAX);
});

test('Shared Chat partner messages and subscription notices retain their origin', async () => {
  await addChat({channel:'friend',platform:'twitch'});
  const ws = FakeSocket.all[0];
  ws.line('@room-id=1;source-room-id=2;id=m1;display-name=Owl :owl!owl@x PRIVMSG #friend :hi');
  ws.line('@room-id=1;source-room-id=2;id=m2;msg-id=sub;login=owl;system-msg=subscribed :tmi.twitch.tv USERNOTICE #friend');
  assert.deepEqual(sent.filter(e=>e.type==='other-chat').map(e=>e.event.otherChannel),[true,true]);
});

test('their messages go to the window only: no Activity rows, no viewer count', async () => {
  const c = await addChat({ channel: 'friend', platform: 'twitch' });
  const ws = FakeSocket.all[0];
  ws.line(':justinfan1!x JOIN #friend');
  ws.line('@id=m1;user-id=5;display-name=Owl;bits=100;tmi-sent-ts=1 :owl!owl@x PRIVMSG #friend :Cheer100 hi');
  ws.line('@id=m2;msg-id=sub;login=owl;display-name=Owl;system-msg=Owl\\ssubscribed :tmi.twitch.tv USERNOTICE #friend');
  ws.line('@target-user-id=5;ban-duration=60;tmi-sent-ts=2 :tmi.twitch.tv CLEARCHAT #friend :owl');
  const got = sent.filter((e) => e.type === 'other-chat');
  assert.deepEqual(got.map((e) => [e.chatId, e.event.type]), [[c.id, 'chat'], [c.id, 'chat'], [c.id, 'moderation']]);
  assert.ok(sent.every((e) => e.type === 'other-chat' || e.type === 'other-chats'));
  assert.deepEqual(activity, []);
  assert.deepEqual(await loadActivity(0, 10_000), []);
  assert.ok(!asked.some((u) => /helix\/streams/.test(u)));
  assert.equal(chatsState().chats[0].state, 'connected');
});

test('a page that opens later gets both chats in the order they arrived', async () => {
  await addChat({ channel: 'friend', platform: 'twitch' });
  const mine: any[] = [];
  const own = (id: string) => { const e: any = { type: 'chat', id }; stamp(e); mine.push(e); };
  own('a');
  FakeSocket.all[0].line('@id=b :owl!owl@x PRIVMSG #friend :hi');
  own('c');
  assert.deepEqual(inOrder(mine).map((e: any) => e.event?.id ?? e.id), ['a', 'b', 'c']);
});

test('closing one stops it and forgets it', async () => {
  const c = await addChat({ channel: 'friend', platform: 'twitch' });
  const ws = FakeSocket.all[0];
  await removeChat(c.id);
  assert.ok(ws.closed);
  sent.length = 0;
  ws.line('@id=z :owl!owl@x PRIVMSG #friend :late');
  assert.deepEqual(sent, []);
  assert.deepEqual(saved(), []);
});

test('kept through a restart, per profile, and off when the feature is off', async () => {
  const c = await addChat({ channel: 'friend', platform: 'twitch' });
  await reloadChats();
  assert.deepEqual(chatsState().chats.map((x) => [x.id, x.label]), [[c.id, 'friend']]);
  setActive('stream');
  await loadFeatureChoices();
  await reloadChats();
  assert.deepEqual([chatsState().on, chatsState().chats.length], [false, 0]);
  setActive('test');
  await loadFeatureChoices();
  await setFeature('chats', false);
  await reloadChats();
  assert.equal(chatsState().chats.length, 0);
  await setFeature('chats', true);
  await reloadChats();
  assert.equal(chatsState().chats.length, 1);
});

test('a damaged or odd file opens what it can', async () => {
  const path = join(profileDir('test'), 'other-chats.json');
  writeFileSync(path, JSON.stringify({ chats: [{ id: '"]{}', platform: 'twitch', channel: 'ok' }, { platform: 'twitch', channel: '!!' }, null] }));
  await reloadChats();
  assert.equal(chatsState().chats.length, 1);
  assert.match(chatsState().chats[0].id, /^[\w-]+$/);
  writeFileSync(path, '{"chats": [');
  await reloadChats();
  assert.equal(chatsState().chats.length, 0);
});

test('several combined chats, each with the ones you picked', async () => {
  const [a, b, c] = [await addChat({ channel: 'friend', platform: 'twitch' }), await addChat({ channel: 'rival', platform: 'twitch' }), await addChat({ channel: 'rival_friend', platform: 'twitch' })];
  await saveGroup({ chats: ['mine', a.id] });
  const them = await saveGroup({ name: ' Opponents ', chats: [c.id, b.id, 'gone', b.id] });
  assert.deepEqual(chatsState().groups.map((g) => [g.label, g.chats]), [['My chat + friend', ['mine', a.id]], ['Opponents', [b.id, c.id]]]);
  await assert.rejects(saveGroup({ chats: [a.id] }), /at least two/);
  await assert.rejects(saveGroup({ chats: 'mine' }), /at least two/);
  await assert.rejects(saveGroup({ id: 'nope', chats: ['mine', a.id] }), /was removed/);
  await reloadChats();
  assert.equal(chatsState().groups.length, 2);
  await saveGroup({ id: them.id, name: '', chats: ['mine', b.id, c.id] });
  assert.equal(chatsState().groups[1].label, 'My chat + rival + rival_friend');
  await removeChat(a.id); // leaves only yours in the first one
  assert.deepEqual(chatsState().groups.map((g) => g.id), [them.id]);
  await removeGroup(them.id);
  assert.deepEqual(chatsState().groups, []);
});

test('only a link picks the platform, not the letters in a name', async () => {
  const { cleanChat } = await import('../src/other-chats.ts');
  assert.deepEqual(cleanChat({ channel: 'youtubegaming', platform: 'twitch' }), { platform: 'twitch', channel: 'youtubegaming', label: 'youtubegaming' });
  for (const link of ['https://www.youtube.com/@Friend', 'youtube.com/@Friend', 'https://youtu.be/dQw4w9WgXcQ']) assert.equal(cleanChat({ channel: link, platform: 'twitch' }).platform, 'youtube', link);
  for (const link of ['https://www.twitch.tv/friend', 'twitch.tv/friend']) assert.equal(cleanChat({ channel: link, platform: 'youtube' }).platform, 'twitch', link);
});

test('many at once connect one after another', async () => {
  for (let i = 0; i < 3; i++) await addChat({ channel: `f${i}`, platform: 'twitch' });
  FakeSocket.all.length = 0;
  await reloadChats();
  assert.equal(FakeSocket.all.length, 1);
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal(FakeSocket.all.length, 3);
});
