import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { chatEmotes } from '../src/chat-emotes.ts';

test('loads independent provider catalogs, caches overlapping lookups and honors channel aliases', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    if (url.endsWith('/set/global')) return Response.json({
      default_sets: [1], sets: { 1: { emoticons: [{ id: 4, name: 'ffzGlobal' }] } },
    });
    if (url.endsWith('/room/example')) return Response.json({
      room: { set: 2, twitch_id: 123 }, sets: { 2: { emoticons: [{ id: 7, name: 'ffzLocal' }] } },
    });
    if (url.endsWith('/emotes/global')) return Response.json([{ code: 'wave', id: 'abcd' }, { code: 'oops', id: '../bad' }]);
    if (url.endsWith('/emote-sets/global')) return Response.json({ emotes: [{ name: 'seven', id: 'a1' }] });
    if (url.includes('/room/')) return new Response('', { status: 404 });
    if (url.includes('gql.twitch.tv')) return Response.json({ data: { user: { id: '456' } } });
    if (url.includes('7tv.io') && url.endsWith('/456')) return new Response('', { status: 503 });
    if (url.includes('7tv.io')) return Response.json({ emote_set: { emotes: [
      { id: 'a2', name: 'wave', data: { name: 'original' } },
    ] } });
    return Response.json({ channelEmotes: [{ code: 'local', id: 'bcde' }], sharedEmotes: [{ code: 'shared', id: 'cdef' }] });
  });
  const [a, b] = await Promise.all([chatEmotes('https://twitch.tv/Example'), chatEmotes('#example')]);
  assert.deepEqual(a, b);
  assert.equal(calls.length, 6);
  assert.equal(a.partial, false);
  const emotes = new Map([...a.global, ...a.channel]);
  assert.equal(emotes.get('wave'), 'https://cdn.7tv.app/emote/a2/2x.webp');
  assert.equal(emotes.get('ffzLocal'), 'https://cdn.frankerfacez.com/emote/7/1');
  assert.equal(emotes.get('shared'), 'https://cdn.betterttv.net/emote/cdef/2x');
  assert.equal(emotes.has('original') || emotes.has('oops'), false);
  assert.equal(emotes.size, 6);
  const partial = await chatEmotes('other');
  assert.equal(partial.partial, true);
  assert.equal(new Map(partial.channel).has('local'), true);
  assert.equal(new Map(partial.channel).has('ffzLocal'), false);
  assert.equal(calls.length, 10);
  assert.deepEqual((await chatEmotes('../bad')).channel, []);
  assert.equal(calls.length, 10);
});

const source = readFileSync(new URL('../public/chat-emotes.js', import.meta.url), 'utf8');

test('emotes stay off in overlays and chat-only pages', () => {
  for (const search of ['?overlay=1', '?chat=one', '?popout=chat']) {
    runInNewContext(source, { location: { search }, URLSearchParams });
  }
});

test('desk replaces exact Twitch tokens, preserves text and restores codes on image failure or disable', async () => {
  const window = Object.assign(new EventTarget(), { chatRowData: new WeakMap(), chatEmotes: new Map() });
  const chat = { children: [] as any[] };
  const document = {
    getElementById: () => chat,
    createElement: () => ({ replaceWith(value: string) { this.restored = value; }, restored: '' }),
  };
  const send = (type: string, detail: any) => window.dispatchEvent(new CustomEvent(type, { detail }));
  function say(platform: string, from?: { id: string }) {
    const parts: any[] = [];
    const original = 'wave  wordwave wave';
    const row = {
      classList: { contains: () => false },
      childNodes: [{ nodeType: 1 }, { nodeType: 3, data: original, replaceWith: (...values: any[]) => parts.push(...values) }],
      querySelectorAll: () => parts.filter(p => p?.className === 'emote chat-emote'),
    };
    const msg = { platform, parts: [{ type: 'text', text: original }] };
    const detail = { row, msg, from };
    window.chatRowData.set(row, detail);
    chat.children.push(row);
    send('chat-row', detail);
    assert.equal(msg.parts[0].text, original);
    return parts;
  }
  const fetch = async (url: string) => Response.json({ global: [['wave', 'global']], channel: [['wave', url.includes('?chat=') ? 'other' : 'own']] });
  runInNewContext(source, { window, document, fetch, Event, URLSearchParams, location: { search: '' } });
  const early = say('twitch');
  assert.equal(early.length, 0);
  send('chat-tools', { enabled: true, profile: 'test' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(early[0].src, 'own');
  assert.equal(early[1], '  ');
  assert.equal(early[2], 'wordwave');
  assert.equal(early[4].alt, 'wave');
  early[0].onerror();
  assert.equal(early[0].restored, 'wave');
  assert.equal(say('youtube').length, 0);
  const other = say('twitch', { id: 'two' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(other[0].src, 'other');
  assert.equal(window.chatEmotes.get('wave'), 'own');
  const live = say('twitch');
  assert.equal(live[0].src, 'own');
  send('chat-tools', { enabled: false, profile: 'test' });
  assert.equal(live[0].restored, 'wave');
  assert.equal(window.chatEmotes.size, 0);
});
