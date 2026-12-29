import assert from 'node:assert/strict';
import test from 'node:test';
import { chatSend } from '../src/chat-send.ts';

const settings = { twitchChannel: 'stream', youtubeChannel: '@stream' };
const status = { type: 'status', platform: 'youtube', state: 'connected', detail: 'video abcdef12345' } as const;
const twitch = { platform: 'twitch', profile: 'test', message: 'Hello!', role: 'main', sender: 'stream', destination: 'stream' };
const youtube = { ...twitch, platform: 'youtube', sender: 'Channel', destination: 'abcdef12345' };
const parent = '12345678-1111-2222-3333-123456789abc';

function fixture() {
  const sent: unknown[] = [];
  const account = (login: string, userId: string) => ({
    signedInUser: () => ({ login, userId }),
    hasScope: (scope: string) => scope === 'user:write:chat',
    helix: async (method: string, path: string, body?: unknown) => {
      sent.push({ login, method, path, body });
      return { data: [{ is_sent: true, message_id: 'sent' }] };
    },
  });
  const auth = { type: 'youtube-auth', platform: 'youtube', status: 'signed-in', channel: 'Channel' } as const;
  const api: NonNullable<Parameters<typeof chatSend>[4]> = {
    main: account('stream', '100'), bot: account('helper', '200'),
    youtubeAuthState: () => auth,
    stillActive: () => true,
    youtube: async (method, path, body) => {
      if (method === 'GET') {
        assert.match(path, /broadcastStatus=active/);
        return { items: [
          { id: 'other', snippet: { liveChatId: 'wrong' } },
          { id: 'abcdef12345', snippet: { liveChatId: 'right' } },
        ] };
      }
      sent.push({ method, path, body });
      return { id: 'sent' };
    },
  };
  return { api, sent, send: (body: object) => chatSend(body, settings, status, 'test', api) };
}

test('Twitch sends as the explicit main or bot account and preserves native reply IDs', async () => {
  const { sent, send } = fixture();
  assert.deepEqual(await send(twitch), { sent: true, id: 'sent' });
  await send({ ...twitch, role: 'bot', sender: 'helper', replyTo: parent });
  assert.deepEqual(sent, [
    { login: 'stream', method: 'POST', path: '/chat/messages', body: { sender_id: '100', broadcaster_id: '100', message: 'Hello!' } },
    { login: 'helper', method: 'POST', path: '/chat/messages', body: { sender_id: '200', broadcaster_id: '100', message: 'Hello!', reply_parent_message_id: parent } },
  ]);
});

test('composer rejects invalid drafts, switched profiles, stale identities and unsupported targets before sending', async () => {
  const { sent, send, api } = fixture();
  for (const change of [
    { sender: 'other' }, { destination: 'friend' }, { message: 'x'.repeat(501) }, { role: 'bot' },
    { replyTo: 'bad' }, { message: '\n' }, { message: 'hello\nworld' }, { platform: 'other' }, { profile: 'other' },
  ]) await assert.rejects(send({ ...twitch, ...change }));
  await assert.rejects(chatSend(twitch, { ...settings, twitchChannel: 'friend' }, status, 'test', api), /owns/);
  api.main.hasScope = () => false;
  await assert.rejects(send(twitch), /Reconnect/);
  assert.deepEqual(sent, []);
});

test('Twitch rejection and unconfirmed sends are reported as failures', async () => {
  const { api, send } = fixture();
  api.main.helix = async () => ({ data: [{ is_sent: false, drop_reason: { message: 'Held back' } }] });
  await assert.rejects(send(twitch), /Held back/);
  api.main.helix = async () => ({});
  await assert.rejects(send(twitch), /did not confirm/);
});

test('YouTube uses only the configured live video owned by the signed-in account', async () => {
  const { sent, send } = fixture();
  assert.deepEqual(await send(youtube), { sent: true, id: 'sent' });
  assert.deepEqual(sent, [{ method: 'POST', path: '/liveChat/messages?part=snippet', body: {
    snippet: { liveChatId: 'right', type: 'textMessageEvent', textMessageDetails: { messageText: 'Hello!' } },
  } }]);
});

test('YouTube rejects detached, unrelated, switched and inactive targets without posting', async () => {
  const { api, sent, send } = fixture();
  for (const change of [{ destination: 'other' }, { sender: 'old' }, { message: 'x'.repeat(201) }, { replyTo: parent }])
    await assert.rejects(send({ ...youtube, ...change }));
  await assert.rejects(chatSend(youtube, settings, undefined, 'test', api), /connect/);
  api.stillActive = () => false;
  await assert.rejects(send(youtube), /changed/);
  api.youtube = async () => ({ items: [] });
  await assert.rejects(send(youtube), /not an active/);
  assert.deepEqual(sent, []);
});
