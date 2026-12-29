import test from 'node:test';
import assert from 'node:assert/strict';
import { kickMessage, kickSlug, startExtraChat, tikTokMessage } from '../src/extra-chat.ts';
import type { BotEvent } from '../src/types.ts';

const line = (key: string) => ({
  id: key, chat_id: 77, type: 'message', created_at: new Date().toISOString(),
  sender: { id: 5, username: 'Example', identity: { color: '#aabbcc', badges: [{ type: 'subscriber' }] } },
  content: 'Hello [emote:55:Wave] chat',
});

test('Kick accepts channel names and links only, never a custom host', () => {
  assert.equal(kickSlug('https://kick.com/Example/?ref=test'), 'example');
  assert.equal(kickSlug(' @my-channel_3 '), 'my-channel_3');
  for (const input of ['https://kick.com.example.org/test', 'https://127.0.0.1/anything', 'foo/bar', '..']) {
    assert.equal(kickSlug(input), '');
  }
});

test('Kick decodes emotes and reply context without copying parent text', () => {
  const msg = kickMessage({ ...line('a'), type: 'reply', metadata: JSON.stringify({
    original_message: { id: 'b', content: 'screened' }, original_sender: { username: 'Parent' },
  }) });
  assert.equal(msg?.id, 'kick-a');
  assert.deepEqual(msg?.badges, ['Sub']);
  assert.deepEqual(msg?.reply, { parent: 'kick-b', root: 'kick-b', user: 'Parent' });
  assert.equal(msg?.parts[1].type, 'emote');
  assert.equal(JSON.stringify(msg).includes('screened'), false);
  assert.equal(kickMessage({ ...line('bad'), type: 'system' }), null);
});

test('Kick only delivers new messages once and in order, including paginated results', async t => {
  const pages = [
    { id: 77, chatroom: { id: 88 } },
    { data: { messages: [line('b'), line('b'), { ...line('wrong'), chat_id: 88 }], cursor: 42 } },
    { data: { messages: [line('a'), { ...line('old'), created_at: '2000-01-01T00:00:00Z' }] } },
  ];
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    return Response.json(pages.shift());
  });
  const events: BotEvent[] = [];
  const sources = startExtraChat({ kickChannel: 'example' }, e => events.push(e));
  t.after(() => sources.forEach(source => source.stop()));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.equal(calls[2], 'https://kick.com/api/v2/channels/77/messages?cursor=42');
  assert.deepEqual(events.filter(e => e.type === 'chat').map(e => e.id), ['kick-a', 'kick-b']);
});

test('TikTok reads flat and nested chat payloads, ignores non-chat events and untrusted images', () => {
  const data = { msgId: '12', userId: '999', uniqueId: 'Viewer', comment: 'Hello', profilePictureUrl: 'https://localhost/test' };
  assert.equal(tikTokMessage({ event: 'gift', data }), null);
  assert.equal(tikTokMessage({ event: 'chat', data })?.avatarUrl, undefined);
  const nested = tikTokMessage({ event: 'chat', data: { user: data, comment: data.comment, common: { msgId: '12' } } });
  assert.equal(nested?.user, 'Viewer');
  assert.equal(nested?.userId, '999');
  assert.equal(nested?.id, 'tiktok-12');
});

test('TikFinity is opt-in, limited to loopback, deduplicated and quiet after profile switch', t => {
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    url: string;
    constructor(url: string) { super(); this.url = url; sockets.push(this); }
    close() { this.dispatchEvent(new Event('close')); }
    sendTest(msgId: string) {
      const data = { msgId, uniqueId: 'Viewer', comment: 'Hello' };
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'chat', data }) }));
    }
  }
  const actual = globalThis.WebSocket;
  globalThis.WebSocket = Socket as any;
  t.after(() => { globalThis.WebSocket = actual; });
  const messages: string[] = [];
  const emit = (e: BotEvent) => { if (e.type === 'chat') messages.push(e.id); };
  startExtraChat({ tiktokChannel: 'ws://example.org/' }, emit).forEach(s => s.stop());
  assert.equal(sockets.length, 0);
  const sources = startExtraChat({ tiktokChannel: 'tikfinity' }, emit);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:21213/');
  sockets[0].sendTest('a');
  sockets[0].sendTest('a');
  sources.forEach(s => s.stop());
  sockets[0].sendTest('b');
  assert.deepEqual(messages, ['tiktok-a']);
});
