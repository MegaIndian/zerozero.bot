import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { twitchAvatars } from '../src/twitch-badges.ts';
import { startYouTube } from '../src/youtube.ts';

const read = (name: string) => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const photo = 'https://example.org/viewer.png';

test('the desk waits for nearby avatar slots and releases evicted ones', async () => {
  let intersect: Function, removed: Function;
  const observed = new Set();
  let batches = 0;
  const window: any = {};
  runInNewContext(read('desk-avatars.js'), {
    window, document: { getElementById() {}, createElement: () => ({}) },
    IntersectionObserver: class {
      constructor(cb: Function) { intersect = cb; }
      observe(img: object) { observed.add(img); }
      unobserve(img: object) { observed.delete(img); }
    },
    MutationObserver: class {
      constructor(cb: Function) { removed = cb; }
      observe() {}
    },
    setTimeout() { return ++batches; },
  });
  function add(id: string) {
    let img: any;
    const row = { appendChild(slot: any) { img = slot; }, querySelector: () => img };
    window.showChatAvatar(row, { platform: 'twitch', userId: id });
    return { img, row };
  }
  const first = add('1'), second = add('2');
  assert.equal(observed.size, 2);
  intersect!([{ target: first.img, isIntersecting: false }]);
  assert.equal(batches, 0);
  removed!([{ removedNodes: [first.row] }]);
  assert.equal(observed.size, 1);
  second.img.isConnected = true;
  intersect!([{ target: second.img, isIntersecting: true }]);
  assert.equal(batches, 1);
  assert.equal(observed.size, 0);
});

function desk(fetch: (path: string) => Promise<Response>) {
  const timers: (() => Promise<void>)[] = [];
  const images: { src: string; onload: () => void; referrerPolicy: string }[] = [];
  let now = 0;
  const window = {} as { showChatAvatar: (row: object, msg: object) => Promise<void> };
  runInNewContext(read('desk-avatars.js'), {
    window, fetch, URLSearchParams, AbortSignal, Date: { now: () => now },
    setTimeout: (cb: () => Promise<void>) => timers.push(cb),
    document: { createElement(tag: string) {
      assert.equal(tag, 'img');
      const img = {} as typeof images[number];
      images.push(img);
      return img;
    } },
  });
  const rows: Set<string>[] = [];
  function show(msg: object) {
    const classList = new Set<string>();
    rows.push(classList);
    return window.showChatAvatar({ classList, appendChild() {} }, msg);
  }
  return { images, rows, timers, show, twitch: (userId: string) => show({ platform: 'twitch', userId }),
    advance(ms: number) { now += ms; } };
}

test('Twitch batches distinct speakers and shares in-flight and cached photos across rows', async () => {
  const requests: string[] = [];
  const d = desk(async path => {
    requests.push(path);
    return Response.json({ 7: photo });
  });
  const pending = [d.twitch('7'), d.twitch('7'), d.twitch('9')];
  assert.equal(d.timers.length, 1);
  const flush = d.timers.shift()!();
  pending.push(d.twitch('7'));
  await Promise.all([flush, ...pending]);
  await d.twitch('7');
  assert.deepEqual(requests, ['/api/twitch/avatars?id=7&id=9']);
  assert.equal(d.timers.length, 0);
  assert.deepEqual(d.images.map(img => img.src), Array(4).fill(photo));
  assert.ok(d.rows.every(row => !row.has('has-avatar')), 'keep fallback until each image loads');
  for (const img of d.images) img.onload();
  assert.deepEqual(d.rows.map(row => row.has('has-avatar')), [true, true, false, true, true]);
});

test('a failed lookup leaves the icon, backs off, then retries on new chat', async () => {
  let attempts = 0;
  const d = desk(async () => {
    if (++attempts === 1) throw new Error('offline');
    return Response.json({ 7: photo });
  });
  const first = d.twitch('7');
  await d.timers.shift()!();
  await first;
  await d.twitch('7');
  assert.equal(d.timers.length, 0);
  assert.equal(d.images.length, 0);
  d.advance(61_000);
  const retry = d.twitch('7');
  await d.timers.shift()!();
  await retry;
  assert.equal(d.images[0].src, photo);
});

test('signed-out Twitch maps public photos by account ID and skips missing users', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    assert.deepEqual(JSON.parse(String(opts.body)).variables.ids, ['7', '9']);
    return Response.json({ data: { users: [null, { id: '7', profileImageURL: photo }] } });
  });
  assert.deepEqual(await twitchAvatars(['7', '9']), { 7: photo });
});

test('YouTube chat uses the author thumbnail directly without a Twitch request', async t => {
  const liveChatTextMessageRenderer = {
    id: 'chat1', authorName: { simpleText: '@viewer' },
    authorPhoto: { thumbnails: [{ url: photo }] }, message: { runs: [{ text: 'hello' }] },
  };
  const actions = [{ addChatItemAction: { item: { liveChatTextMessageRenderer } } }];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).includes('get_live_chat')) return Response.json({ continuationContents: { liveChatContinuation: { actions } } });
    return new Response('"continuation":"abc"');
  });
  const d = desk(async () => assert.fail('unexpected lookup'));
  const source = startYouTube('https://www.youtube.com/watch?v=aaaaaaaaaaa', e => {
    if (e.type === 'chat') void d.show(e);
  }, { chatOnly: true });
  t.after(() => source.stop());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(d.timers.length, 0);
  assert.equal(d.images[0]?.src, photo);
  assert.equal(d.images[0].referrerPolicy, 'no-referrer');
});

test('only the main desk asks for avatars when rendering chat', () => {
  const app = read('app.js');
  const render = app.slice(app.indexOf('function renderMessage('), app.indexOf('\n}', app.indexOf('function renderMessage(')) + 2);
  for (const search of ['', '?overlay=1', '?popout=chat', '?popout=activity', '?chat=other']) {
    let calls = 0;
    const params = new URLSearchParams(search);
    runInNewContext(render + '\nrenderMessage({ platform: "twitch", user: "viewer", time: 0 });', {
      params, overlay: params.has('overlay'), popout: params.get('popout'), chatTime: new Intl.DateTimeFormat(),
      window: { showChatAvatar() { calls++; } },
      document: { createElement: () => ({ dataset: {}, style: { setProperty() {} }, appendChild() {} }), createTextNode() {} },
      nameColor: () => 'red', platformBadge() {},
    });
    assert.equal(calls, search ? 0 : 1, search);
  }
});
