import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/viewer-list.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const row = { login: 'test_login', name: '<test>', first: 1000, last: 2000, messages: 0 };
const snapshot = { status: 'current', updated: 2000, now: [row], seen: [row, { ...row, login: 'past', name: 'Past', messages: 2 }] };

function desk(storage = new Map<string, string>()) {
  const paths: string[] = [];
  const listeners: Record<string, Function> = {};
  let next: Function | undefined, calls = 0, response: object = snapshot;
  const element = (): any => ({
    children: [], dataset: {}, hidden: false, open: false, value: '',
    append(...nodes: object[]) { this.children.push(...nodes); },
    replaceChildren(...nodes: object[]) { this.children = nodes; },
    setAttribute(key: string, value: string) { this[key] = value; },
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); },
  });
  const ids = new Map<string, any>();
  const get = (id: string) => {
    assert.ok(html.includes('id="' + id + '"'), id);
    if (!ids.has(id)) ids.set(id, element());
    return ids.get(id);
  };
  const open = get('open-viewer-list');
  open.hidden = true;
  runInNewContext(script, {
    location: { search: '' }, URLSearchParams, AbortSignal,
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    document: { getElementById: get, createElement: element, body: { classList: { contains: () => false } } },
    window: { addEventListener: (key: string, fn: Function) => { listeners[key] = fn; } },
    setTimeout: (fn: Function) => { next = fn; }, clearTimeout: () => { next = undefined; },
    fetch: async (path: string, options: any) => {
      assert.equal(options.headers['X-Desk-Profile'], 'one');
      assert.equal(options.cache, 'no-store');
      paths.push(path);
      const result = response;
      calls++; return { ok: true, json: () => result }; },
  });
  return {
    open, get, listeners, paths, calls: () => calls, tick: () => next?.(), set: (value: object) => { response = value; },
    rows: () => get('vl-rows').children,
    profile: (on: boolean, active = 'one') => listeners['zzb-event']({
      detail: { type: 'profile', active, features: [{ id: 'viewerList', on }] },
    }),
  };
}

test('private viewer list separates snapshots and participants, searches either name and refreshes', async () => {
  const d = desk();
  d.profile(true);
  assert.equal(d.calls(), 0);
  await d.open.onclick();
  assert.equal(d.rows().length, 1);
  assert.equal(d.rows()[0].children[0].textContent, '<test>');
  assert.match(d.rows()[0].children.at(-1).textContent, /First seen .+Last seen .+Snapshot only/);
  d.get('vl-seen').onclick();
  assert.equal(d.rows().length, 2);
  assert.match(d.rows()[1].children.at(-1).textContent, /2 messages/);
  const input = d.get('vl-search');
  for (const query of ['@TEST_LOGIN', '<te']) {
    input.value = query;
    input.oninput();
    assert.equal(d.rows().length, 1);
  }
  d.set({ ...snapshot, status: 'stale', reason: 'Refresh failed' });
  await d.tick();
  assert.match(d.get('vl-status').textContent, /Stale.+Refresh failed/);
  assert.equal(d.rows().length, 1);
  d.get('vl-now').onclick();
  assert.equal(d.rows().length, 0);
  d.get('vl-close').onclick();
  assert.equal(input.value, '');
  assert.equal(d.tick(), undefined);
});

test('no overlay access or late private results after closing, concealment, disconnect or profile changes', async () => {
  for (const key of ['overlay', 'chat', 'popout', 'game']) {
    runInNewContext(script, { location: { search: '?' + key }, URLSearchParams });
  }
  for (const event of ['chat-concealed', 'zzb-disconnected', 'chat-settings', 'disabled', 'switched', 'closed']) {
    const d = desk();
    d.profile(false);
    d.open.onclick();
    assert.equal(d.calls(), 0);
    d.profile(true);
    const slow = Promise.withResolvers<object>();
    d.set(slow.promise);
    const opened = d.open.onclick();
    if (event === 'disabled') d.profile(false);
    else if (event === 'switched') d.profile(true, 'two');
    else if (event === 'closed') d.get('vl-close').onclick();
    else d.listeners[event]();
    slow.resolve(snapshot);
    await opened;
    assert.equal(d.rows().length, 0);
    assert.equal(d.get('viewer-list').open, false);
    assert.equal(d.tick(), undefined);
  }
});

test('offline hides Now and labels the last stream, then resets for the next stream', async () => {
  const d = desk();
  d.profile(true);
  await d.open.onclick();
  d.set({...snapshot,status:'ended',now:[],reason:'Showing the last stream.'});
  await d.tick();
  assert.equal(d.get('vl-now').hidden,true);
  assert.equal(d.get('vl-seen').textContent,'Seen last stream');
  assert.equal(d.rows().length,2);
  d.set(snapshot);
  await d.tick();
  assert.equal(d.get('vl-now').hidden,false);
  assert.equal(d.get('vl-seen').textContent,'Seen this stream');
  assert.equal(d.rows().length,1);
});

const archive = {
  rows: [
    { ...row, name: 'B', sources: ['Chat snapshot'], observed: true, first: 200, last: 4000 },
    { ...row, login: 'first', name: 'Z', sources: ['Follow'], observed: false, first: 100 },
    { ...row, login: 'author', name: 'A', sources: ['Chat message'], observed: true, messages: 4 },
  ],
  warning: 'Some older entries lack channel details.',
};

test('All time loads only on request, separates activity, sorts and searches offline', async () => {
  const d = desk();
  d.profile(true);
  d.set({ status: 'ended', seen: [], now: [] });
  await d.open.onclick();
  d.set(archive);
  await d.get('vl-all').onclick();
  assert.deepEqual(d.paths, ['/api/viewer-list', '/api/viewer-list?all=1']);
  assert.equal(d.get('vl-status').textContent, archive.warning);
  assert.equal(d.get('vl-tools').hidden, false);
  assert.equal(d.get('vl-now').hidden, true);
  assert.equal(d.get('vl-all')['aria-pressed'], 'true');
  const top = () => d.rows()[0].children;
  assert.equal(top()[0].textContent, 'B');
  assert.match(top().at(-2).textContent, /Observed in chat.+Chat snapshot/);
  assert.match(top().at(-1).textContent, /First seen.+Last seen.+0 messages/);
  const sort = d.get('vl-sort');
  sort.value = 'first';
  sort.onchange();
  assert.equal(top()[0].textContent, 'Z');
  assert.match(top().at(-2).textContent, /Activity only.+Follow/);
  assert.match(top().at(-1).textContent, /First activity.+Last activity.+0 messages/);
  for (const order of ['name', 'messages']) {
    sort.value = order;
    sort.onchange();
    assert.equal(top()[0].textContent, 'A');
    assert.match(top().at(-1).textContent, /4 messages/);
  }
  const input = d.get('vl-search');
  input.value = '@FIRST';
  input.oninput();
  assert.equal(d.rows().length, 1);
  assert.equal(top()[0].textContent, 'Z');
  d.listeners['zzb-event']({ detail: { type: 'status', platform: 'twitch', state: 'error' } });
  assert.equal(d.tick(), undefined);
  assert.equal(d.calls(), 2);
  await d.get('vl-refresh').onclick();
  assert.equal(d.paths.at(-1), '/api/viewer-list?all=1');
  d.set(snapshot);
  await d.get('vl-seen').onclick();
  assert.equal(d.get('vl-tools').hidden, true);
  assert.equal(d.paths.at(-1), '/api/viewer-list');
  await d.tick();
  assert.equal(d.calls(), 5);
});

test('Unassigned history is separate, opt-in and cleared on scope changes', async () => {
  const d = desk();
  d.profile(true);
  await d.open.onclick();
  d.set(archive);
  await d.get('vl-all').onclick();
  const check = d.get('vl-unassigned');
  assert.equal(check.checked, false);
  check.checked = true;
  d.set({ rows: archive.rows.slice(1) });
  await check.onchange();
  assert.equal(d.paths.at(-1), '/api/viewer-list?all=1&unassigned=1');
  assert.match(d.get('vl-status').textContent, /Shared local Twitch history.+other channels.+overlap/);
  assert.equal(d.rows().length, 2);
  check.checked = false;
  d.set({ rows: [] });
  await check.onchange();
  assert.equal(d.paths.at(-1), '/api/viewer-list?all=1');
  assert.equal(d.rows().length, 0);
  check.checked = true;
  const slow = Promise.withResolvers<object>();
  d.set(slow.promise);
  const loaded = check.onchange();
  d.set(snapshot);
  await d.get('vl-now').onclick();
  slow.resolve(archive);
  await loaded;
  assert.equal(check.checked, false);
  assert.equal(d.rows().length, 1);
  assert.equal(d.rows()[0].children[0].textContent, row.name);
});

test('late unassigned results cannot reopen or repopulate a private list', async () => {
  for (const event of ['history-changed', 'chat-concealed', 'zzb-disconnected', 'chat-settings', 'switched', 'closed']) {
    const d = desk();
    d.profile(true);
    await d.open.onclick();
    d.set(archive);
    await d.get('vl-all').onclick();
    const slow = Promise.withResolvers<object>();
    d.set(slow.promise);
    const check = d.get('vl-unassigned');
    check.checked = true;
    const loaded = check.onchange();
    assert.equal(d.rows().length, 0);
    if (event === 'history-changed') d.listeners['zzb-event']({ detail: { type: event } });
    else if (event === 'switched') d.profile(true, 'two');
    else if (event === 'closed') d.get('vl-close').onclick();
    else d.listeners[event]();
    slow.resolve(archive);
    await loaded;
    assert.equal(d.get('viewer-list').open, false);
    assert.equal(check.checked, false);
    assert.equal(d.rows().length, 0);
    assert.equal(d.tick(), undefined);
  }
});

test('bot badges use exact logins and hiding works across refresh, search, history and profiles', async () => {
  const storage = new Map<string, string>();
  const d = desk(storage);
  const bot = { ...row, login: 'NightBot', name: 'Helper' };
  const human = { ...row, login: 'nightbotfan', name: 'Nightbot' };
  d.profile(true);
  d.set({ ...snapshot, now: [bot, human], seen: [bot] });
  await d.open.onclick();
  assert.equal(d.rows()[0].children[1].textContent, 'Bot');
  assert.ok(!d.rows()[1].children.some((node: any) => node.textContent === 'Bot'));
  const hide = d.get('vl-hide-bots');
  hide.checked = true;
  hide.onchange();
  await d.tick();
  assert.equal(d.rows().length, 1);
  assert.match(d.get('vl-summary').textContent, /1 of 2.*1 bot hidden/);
  d.get('vl-search').value = 'helper';
  d.get('vl-search').oninput();
  assert.equal(d.rows().length, 0);
  assert.match(d.get('vl-summary').textContent, /1 bot hidden/);
  d.get('vl-search').value = '';
  d.get('vl-seen').onclick();
  assert.equal(d.rows().length, 0);
  d.set({ rows: [bot, human].map(account => ({ ...account, sources: ['chat'] })) });
  await d.get('vl-all').onclick();
  assert.equal(d.rows().length, 1);
  const logins = d.get('vl-bots');
  logins.value = '@NightBot, NIGHTBOTFAN';
  logins.oninput();
  assert.equal(d.rows().length, 0);
  const reopened = desk(storage);
  reopened.profile(true);
  assert.equal(reopened.get('vl-hide-bots').checked, true);
  assert.equal(reopened.get('vl-bots').value, logins.value);
  reopened.profile(true, 'two');
  assert.equal(reopened.get('vl-hide-bots').checked, false);
  assert.doesNotMatch(reopened.get('vl-bots').value, /nightbotfan/i);
  d.get('vl-reset-bots').onclick();
  assert.equal(d.rows().length, 1);
  hide.checked = false;
  hide.onchange();
  assert.equal(d.rows().length, 2);
});
