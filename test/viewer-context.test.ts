import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/viewer-context.js', import.meta.url), 'utf8');
class Node {
  children: Node[] = [];
  textContent = '';
  hidden = false;
  classList = { contains: () => false };
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  setAttribute() {}
  text(): string { return this.textContent + this.children.map(c => c.text()).join(' '); }
}

test('priority and local notes stay off overlays and other chat windows', () => {
  for (const search of ['?overlay=1', '?popout=chat', '?chat=other']) {
    runInNewContext(source, { location: { search }, URLSearchParams });
  }
});

test('only live local rows show context, private notes never enter storage and priority order is stable', async () => {
  const window = new EventTarget();
  const strip = new Node();
  const document = {
    body: new Node(), querySelector: () => ({ after() {} }),
    createElement: (tag: string) => tag === 'aside' ? strip : new Node(),
  };
  let data = JSON.stringify([['twitch:1', '2025-01-01']]);
  const now = new Date();
  const birthday = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const localStorage = { getItem: () => data, setItem: (_: string, value: string) => { data = value; } };
  const fetch = async () => Response.json({ people: [
    { platform: 'twitch', userId: '1', notes: [{ text: 'Private reminder abc' }] },
    { platform: 'twitch', userId: '2', notes: [{ text: 'Birthday: ' + birthday }] },
  ] });
  runInNewContext(source, { window, document, localStorage, location: { search: '' }, URLSearchParams, fetch, clearTimeout() {}, setTimeout() {} });
  const send = (type: string, detail: object) => window.dispatchEvent(new CustomEvent(type, { detail }));
  const row = (id: string, text: string, extra = {}) => send('chat-row', {
    row: Object.assign(new Node(), { isConnected: true }), text,
    msg: { userId: id, user: 'example' + id, platform: 'twitch' }, ...extra,
  });
  send('chat-context', { profile: 'test', returning: true, priority: true });
  row('1', 'replay?');
  assert.equal(strip.hidden, true);
  send('zzb-event', { type: 'chat-live' });
  row('3', 'hidden?', { ignored: true });
  row('4', 'other?', { from: { id: 'other' } });
  row('1', 'first?');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(strip.text(), /Last seen 2025-01-01.*Private reminder abc/);
  row('2', 'second', { mention: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(strip.text(), /Birthday today.*first\?.*Mention.*second/);
  assert.doesNotMatch(strip.text(), /hidden|other|replay/);
  assert.doesNotMatch(data, /reminder|example|twitch:3|twitch:4/);
  send('chat-concealed', {});
  assert.equal(strip.hidden, true);
  assert.equal(strip.text(), '');
});
