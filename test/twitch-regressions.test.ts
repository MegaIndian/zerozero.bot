import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { initActivity, flushActivity } from '../src/activity.ts';
import { startTwitch } from '../src/twitch.ts';

test('main Twitch cheers reach activity, audience and chat with the same server timestamp', async t => {
  const previous = globalThis.WebSocket;
  let socket: EventTarget;
  globalThis.WebSocket = class extends EventTarget {
    constructor() { super(); socket = this; }
    close() {}
    send() {}
  } as any;
  t.after(() => { globalThis.WebSocket = previous; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  const activity: any[] = [], chat: any[] = [], audience: any[] = [];
  initActivity(event => { activity.push(event); });
  const source = startTwitch('host', event => { if (event.type === 'chat') chat.push(event); }, {}, undefined,
    { confirm() {}, message(row) { audience.push(row); } });
  t.after(() => source.stop());
  socket!.dispatchEvent(new MessageEvent('message', {
    data: '@id=cheer1;bits=100;tmi-sent-ts=1700000000000 :fan!fan@host PRIVMSG #host :Cheer100 nice\r\n',
  }));
  await flushActivity();
  assert.deepEqual(activity.map(a => [a.kind, a.time, a.amount, a.message]), [['cheer', 1700000000000, '100 bits', 'nice']]);
  assert.deepEqual(chat.map(c => [c.id, c.time, c.event.amount]), [['cheer1', 1700000000000, 100]]);
  assert.deepEqual(audience.map(a => [a.id, a.t]), [['cheer1', 1700000000000]]);
});

test('Twitch disconnect requires confirmation, targets the displayed account and hides after logout', async () => {
  const nodes = new Map<string, any>();
  const element = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, {
      showModal() { this.open = true; }, replaceChildren() {}, querySelectorAll() { return []; },
    });
    return nodes.get(id);
  };
  let approved = false, account = 'host';
  const requests: any[] = [];
  const window: any = { addEventListener() {}, confirm: (message: string) => {
    assert.match(message, /host/);
    return approved;
  } };
  window.top = window;
  const fetch = async (path: string, options: any) => {
    requests.push([path, JSON.parse(options.body)]);
    if (path === '/api/twitch/logout') account = '';
    return { ok: true, json: async () => ({ account, profile: 'test', base: true, allowed: [], granted: [] }) };
  };
  const document = { getElementById: element, body: { classList: { contains: () => false } } };
  runInNewContext(readFileSync(new URL('../public/twitch-access.js', import.meta.url), 'utf8'),
    { window, document, URLSearchParams, location: { search: '' }, fetch });
  window.openTwitchAccess();
  await new Promise(resolve => setImmediate(resolve));
  const button = element('tw-disconnect');
  assert.equal(button.hidden, false);
  await button.onclick();
  assert.deepEqual(requests, [['/api/twitch/access', {}]]);
  approved = true;
  await Promise.all([button.onclick(), button.onclick()]);
  assert.deepEqual(requests.slice(1), [['/api/twitch/logout', { account: 'host', profile: 'test' }], ['/api/twitch/access', {}]]);
  assert.equal(button.hidden, true);
});
