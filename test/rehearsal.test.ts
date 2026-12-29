import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name: string) => readFileSync(new URL('../public/' + name + '.js', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:4777';

class Element {
  parts: Record<string, Element> = {};
  children: any[] = [];
  style = { setProperty() {} };
  dataset = {};
  textContent = '';
  value = '';
  open = false;
  hidden = true;
  className = '';
  append(...nodes: any[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: any[]) { this.children = nodes; }
  querySelector(key: string): any { return this.parts[key] ??= new Element(); }
  add() {}
  setAttribute() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

test('stage rehearsal is silent, isolated from live feeds and accepts only same-origin parent messages', () => {
  const parent = {};
  const window = new EventTarget();
  const els = new Element();
  const document = { getElementById: (id: string) => els.querySelector(id), createElement: () => new Element() };
  let sound = false;
  runInNewContext(read('stage'), {
    location: { search: '?rehearsal=1', origin }, document, parent, window, URLSearchParams, setTimeout() {},
    AudioContext: class { constructor() { sound = true; } },
    // EventSource deliberately absent. Any attempt to open the actual stream must fail the test.
  });
  const sample = { type: 'alert', text: 'Test raid', sound: 'chime', animation: 'slide', time: Date.now() };
  function post(source: object, from: string) {
    window.dispatchEvent(Object.assign(new Event('message'), { source, origin: from, data: { type: 'rehearsal', sample } }));
  }
  const alert = els.querySelector('alert');
  post({}, origin);
  post(parent, 'https://example.invalid');
  assert.equal(alert.className, '');
  post(parent, origin);
  assert.equal(alert.className, 'show slide');
  assert.equal(alert.querySelector('.text').textContent, 'Test raid');
  assert.equal(sound, false);
});

test('normal OBS stage still listens only to the broadcast feed', () => {
  const paths: string[] = [];
  runInNewContext(read('stage'), {
    location: { search: '' }, URLSearchParams, setInterval() {},
    document: { getElementById: () => new Element(), createElement: () => new Element() },
    EventSource: class { constructor(path: string) { paths.push(path); } },
  });
  assert.deepEqual(paths, ['/onstream-events']);
});

test('the simulator reads templates and previews the highest matching alert without broadcasting', async () => {
  const window = new EventTarget();
  const open = new Element() as any;
  const dialog = new Element();
  const form = dialog.querySelector('#rh-form');
  form.elements = { kind: Object.assign(new Element(), { value: 'raid' }), viewer: { value: 'Viewer' }, message: { value: 'Hello' }, quantity: { value: '30' } };
  const frames: any[] = [];
  const rows: any[] = [];
  const requests: any[] = [];
  const document = { getElementById: () => open, body: new Element(), createElement: (tag: string) => tag === 'dialog' ? dialog : new Element() };
  runInNewContext(read('rehearsal'), {
    document, location: { search: '', origin }, window, URLSearchParams, AbortController, AbortSignal,
    ResizeObserver: class { observe() {} }, Option: class {}, clearInterval() {},
    renderMessage: (msg: any) => { rows.push(msg); return new Element(); },
    fetch: async (url: string, options: any) => {
      requests.push([url, options.method || 'GET']);
      const alerts = [0, 25, 40].map(minAmount => ({
        event: 'raid', platforms: ['twitch'], enabled: true, minAmount, name: 'Tier ' + minAmount,
        message: minAmount + ' • {user} • {amount}',
      }));
      return Response.json({ alerts, textBoxes: [] });
    },
  });
  await open.onclick();
  const frame = dialog.querySelector('#rh-stage').children[0];
  assert.equal(frame.src, '/stage.html?rehearsal=1');
  frame.contentWindow = { postMessage: (data: any, to: string) => { assert.equal(to, origin); frames.push(data.sample); } };
  frame.onload();
  form.onsubmit({ preventDefault() {} });
  assert.equal(rows[0].platform, 'twitch');
  assert.equal(rows[0].userId, undefined);
  assert.equal(frames.at(-1).text, '25 • Viewer • 30 raiders');
  assert.deepEqual(requests, [['/api/onstream', 'GET']]);
  window.dispatchEvent(new CustomEvent('zzb-event', { detail: {
    type: 'obs', status: 'connected', streaming: true, audio: [{ muted: true }, { muted: false }],
  } }));
  assert.match(dialog.querySelector('#rh-obs').textContent, /Streaming.*1 of 2 audio inputs unmuted/);
  window.dispatchEvent(new Event('zzb-disconnected'));
  assert.match(dialog.querySelector('#rh-obs').textContent, /Waiting/);
});
