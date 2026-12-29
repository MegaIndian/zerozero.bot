import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { dataDir } from '../src/settings.ts';
import { automationSchema, createAutomations, validateAutomation } from '../src/automations.ts';

const { example, context } = automationSchema;
const manual = { ...example, trigger: { type: 'manual' } };
const event = { type: 'chat', user: 'Guest', platform: 'twitch', parts: [{ text: '!Hello there' }] };
const next = () => new Promise(resolve => setImmediate(resolve));
function fixture(name: string) {
  const folder = join(dataDir(), name);
  const notices: string[] = [];
  const engine = createAutomations(folder, name, text => notices.push(text));
  const update = (change: object) => engine.update({ profile: name, revision: engine.state().revision, ...change });
  async function enable(draft: object) {
    const saved = await update({ action: 'save', draft });
    const id = saved.actions.at(-1)!.id;
    await update({ action: 'toggle', id, enabled: true });
    return id;
  }
  return { folder, notices, engine, update, enable };
}

test('validates generated drafts and rejects unsafe operations, invalid variables and unbounded waits', () => {
  assert.deepEqual(validateAutomation(example), example);
  for (const draft of [
    { ...example, enabled: true }, { ...example, trigger: { type: 'shell' } },
    { ...example, trigger: { type: 'command', value: 'foo bar' } }, { ...example, steps: [] },
    ...[
      { type: 'execute' }, { type: 'notify', text: 'Hi', url: 'external' },
      { type: 'add', key: 'user', value: 1 }, { type: 'set', key: 'constructor', value: 'x' },
      { type: 'append', key: '__proto__', value: 'x' }, { type: 'wait', ms: 10001 },
    ].map(step => ({ ...example, steps: [step] })),
    { ...example, steps: Array(4).fill({ type: 'wait', ms: 9000 }) },
    { ...example, steps: Array(21).fill({ type: 'notify', text: 'Hi' }) },
  ]) assert.throws(() => validateAutomation(draft));
});

test('test mode previews changes without writing profile data, displaying notices or waiting', async () => {
  const { update, folder, notices, engine } = fixture('sandbox');
  const draft = { ...example, steps: [{ type: 'wait', ms: 10000 }, ...example.steps] };
  const result = await update({ action: 'test', draft, context: { ...context, user: '{greetings}' } });
  assert.ok('preview' in result);
  assert.deepEqual(result.preview.notices, ['Hello {greetings}! Greeting number 1.']);
  assert.deepEqual(result.preview.changes, { greetings: 1 });
  assert.deepEqual(engine.state().variables, {});
  assert.deepEqual(notices, []);
  assert.equal(existsSync(join(folder, 'automations.json')), false);
});

test('saving and editing leave actions off, and only enabled manual actions run from a deck', async () => {
  const { folder, notices, engine, update, enable } = fixture('decks');
  const stale = engine.state().revision;
  const saved = await update({ action: 'save', draft: manual, enabled: true });
  const id = saved.actions[0].id;
  assert.equal(saved.actions[0].enabled, false);
  await assert.rejects(engine.run(id), /manual/);
  await assert.rejects(update({ action: 'toggle', profile: 'other', id, enabled: true }), /changed/);
  await assert.rejects(update({ action: 'toggle', revision: stale, id, enabled: true }), /changed/);
  await update({ action: 'toggle', id, enabled: true });
  await engine.run(id, context);
  assert.deepEqual(notices, ['Hello viewer_01! Greeting number 1.']);
  const other = await enable(example);
  await assert.rejects(engine.run(other), /manual/);
  await update({ action: 'save', id, draft: manual });
  await assert.rejects(engine.run(id), /manual/);
  await update({ action: 'remove', id });
  const restored = createAutomations(folder, 'decks');
  assert.equal(restored.state().actions.length, 1);
  assert.equal(restored.state().variables.greetings, 1);
  assert.equal(restored.state().actions[0].id, other);
});

test('chat triggers are exact, platform aware and ignore moderated, partner and hidden messages', async () => {
  const { notices, engine, enable } = fixture('chat');
  await enable({ ...example, trigger: { ...example.trigger, platform: 'twitch' } });
  for (const change of [{ parts: [{ text: '!helloagain' }] }, { platform: 'kick' }, { hidden: true }, { banned: 'x' }, { otherChannel: true }])
    engine.trigger({ ...event, ...change });
  engine.trigger(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices, ['Hello Guest! Greeting number 1.']);
  await enable({ ...example, trigger: { type: 'mention' } });
  for (const platform of ['youtube', 'kick', 'tiktok']) engine.trigger({ ...event, platform, parts: [{ text: '@host hello' }] }, 'host');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.length, 4);
  assert.equal(engine.state().variables.greetings, 4);
});

test('chat rules keep order, whole mentions and platform filters after edits and reloads', async () => {
  const { folder, notices, engine, enable, update } = fixture('chat-rules');
  const rule = (name: string, trigger: object) => ({ name, trigger, steps: [{ type: 'notify', text: name }] });
  const id = await enable(rule('alias', { type: 'mention', value: ' @Café ' }));
  await enable(rule('command', { type: 'command', value: '!hello' }));
  await enable(rule('partial', { type: 'mention', value: 'caf' }));
  await enable(rule('other platform', { type: 'chat', platform: 'kick' }));
  await enable(rule('channel', { type: 'mention' }));
  await enable(rule('text', { type: 'chat', value: ' HELLO ' }));
  const chat = { ...event, parts: [{ text: '!HELLO @café @host' }] };
  engine.trigger(chat, 'Host');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices.splice(0), ['alias', 'command', 'channel', 'text']);
  await update({ action: 'toggle', id, enabled: false });
  engine.trigger(chat);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices.splice(0), ['command', 'text']);
  engine.stop();
  const restored = createAutomations(folder, 'chat-rules', text => notices.push(text));
  restored.trigger({ ...event, mention: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices, ['command', 'channel', 'text']);
  restored.stop();
});

test('activity mapping, conditions, numbers and text variables share one ordered queue', async () => {
  const { engine, notices, enable } = fixture('activity');
  await enable({ name: 'Cheers', trigger: { type: 'bits' }, steps: [
    { type: 'if', op: 'gte', key: 'amount', value: '50' },
    { type: 'set', key: 'points', value: '{amount}' },
    { type: 'multiply', key: 'points', value: 2 },
    { type: 'append', key: 'names', value: '{user}' },
    { type: 'notify', text: '{names} · {points}' },
  ] });
  const cheer = { type: 'activity', platform: 'twitch', kind: 'cheer', user: 'Alice', amount: '100 bits' };
  engine.trigger({ ...cheer, amount: '5 bits' });
  engine.trigger({ ...cheer, offStream: true });
  engine.trigger(cheer);
  engine.trigger({ ...cheer, user: 'Bob', amount: '75 bits' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices, ['Alice · 200', 'AliceBob · 150']);
  assert.equal(engine.state().history.at(-1)?.status, 'stopped');
  assert.equal(engine.state().pending, 0);
});

test('profile switch interrupts queued and sleeping actions without carrying effects into the next profile', async () => {
  const { engine, notices, enable } = fixture('switch');
  const id = await enable({ ...manual, steps: [{ type: 'wait', ms: 10000 }, ...manual.steps] });
  const first = engine.run(id);
  const second = engine.run(id);
  await new Promise(resolve => setImmediate(resolve));
  engine.stop();
  assert.equal((await first).status, 'cancelled');
  assert.equal((await second).status, 'cancelled');
  assert.deepEqual(notices, []);
  assert.deepEqual(engine.state().variables, {});
});

test('invalid files are preserved and detached windows do not load the automation editor', () => {
  const folder = join(dataDir(), 'corrupt');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'automations.json');
  writeFileSync(file, 'INVALID');
  assert.throws(() => createAutomations(folder, 'profile').state(), /could not be loaded/);
  assert.equal(readFileSync(file, 'utf8'), 'INVALID');
  const code = readFileSync(new URL('../public/automations.js', import.meta.url), 'utf8');
  for (const search of ['?overlay=1', '?chat=other', '?popout=activity']) runInNewContext(code, { URLSearchParams, location: { search } });
});

test('burst writes flush on stop and a cleared variable stays gone', async () => {
  const { folder, engine, enable } = fixture('flush');
  await enable(example);
  for (let i = 0; i < 55; i++) engine.trigger(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(engine.state().variables.greetings, 50);
  assert.equal(engine.state().dropped, 5);
  assert.equal(engine.state().history.length, 40);
  engine.stop();
  const next = createAutomations(folder, 'flush');
  assert.equal(next.state().variables.greetings, 50);
  await next.update({ profile: 'flush', revision: next.state().revision, action: 'forget', key: 'greetings' });
  assert.deepEqual(createAutomations(folder, 'flush').state().variables, {});
});

test('untrusted workflows cannot smuggle operations through loops, branches, filenames or queue names', () => {
  const repeat = (count: number, ...steps: object[]) => ({ type: 'repeat', count, steps });
  const note = { type: 'notify', text: 'Hi' };
  for (const step of [
    repeat(0, note), repeat(11, note), repeat(10, repeat(10, note)),
    repeat(4, { type: 'wait', ms: 8000 }), repeat(1, repeat(1, repeat(1, repeat(1, note)))),
    { type: 'branch', key: 'amount', op: 'eq', value: '1', then: [note], else: [{ type: 'shell' }] },
    { type: 'sound', sound: '../sample.wav' }, { type: 'sound', sound: '{message}' },
    { type: 'alert', text: 'Hi', html: '<b>bad</b>' },
  ]) assert.throws(() => validateAutomation({ ...manual, steps: [step] }));
  assert.throws(() => validateAutomation({ ...manual, queue: '__proto__' }));
  assert.throws(() => validateAutomation({ ...manual, trigger: { type: 'timer', value: '0' } }));
  assert.doesNotThrow(() => validateAutomation({ ...manual, steps: [
    { type: 'sound', sound: 'clip-12345678-0000-0000-0000-000000000000' },
  ] }));
});

test('rehearsal shares sample values across matches but never emits live cues or updates history', async () => {
  const { folder, engine, enable } = fixture('rehearse');
  const trigger = { type: 'reward', value: 'Cheer', platform: 'twitch' };
  await enable({ name: 'Points', trigger, steps: [{ type: 'repeat', count: 3, steps: [{ type: 'add', key: 'points', value: 1 }] }] });
  await enable({ name: 'Thanks', trigger, steps: [{ type: 'branch', key: 'points', op: 'gte', value: '3',
    then: [{ type: 'alert', text: 'Thanks {user}!' }, { type: 'sound', sound: 'success' }],
    else: [{ type: 'notify', text: 'No points' }] }] });
  engine.stop();
  const cues: any[] = [];
  const live = createAutomations(folder, 'rehearse', undefined, cue => cues.push(cue));
  const sample = { type: 'reward', platform: 'twitch', user: 'Example', rewardId: 'cheer' };
  const runs = await live.rehearse(sample);
  assert.deepEqual(runs[1].cues, [{ type: 'alert', text: 'Thanks Example!' }, { type: 'sound', sound: 'success' }]);
  assert.equal(runs[0].changes.points, 3);
  assert.equal(runs[0].trace.length, 4);
  assert.deepEqual(cues, []);
  assert.deepEqual(live.state().variables, {});
  assert.deepEqual(live.state().history, []);
  for (const mismatch of [{ rewardId: 'different' }, { platform: 'kick' }, { banned: 'x' }]) live.trigger({ ...sample, ...mismatch });
  live.trigger(sample);
  await next();
  assert.deepEqual(cues, runs[1].cues);
  assert.equal(live.state().variables.points, 3);
  live.stop();
});

test('timer, OBS and named external events only run on the configured schedule or exact event', async () => {
  const { engine, enable, notices, update } = fixture('timer');
  const setup = (type: string, value: string) => enable({ name: type, trigger: { type, value },
    steps: [{ type: 'notify', text: type + ' {message}' }] });
  const timer = await setup('timer', '10');
  await setup('obs', 'scene');
  await setup('external', 'donation');
  engine.tick(100);
  engine.tick(10099);
  engine.trigger({ type: 'external', value: 'donation2' });
  engine.trigger({ type: 'obs', value: 'stream-stop' });
  engine.trigger({ type: 'activity', kind: 'timer' });
  await next();
  assert.equal(notices.length, 0);
  engine.tick(10100);
  engine.tick(10101);
  engine.trigger({ type: 'obs', value: 'scene', message: 'Live' });
  engine.trigger({ type: 'external', value: 'Donation', message: 'Thanks' });
  await next();
  assert.deepEqual(notices, ['timer ', 'obs Live', 'external Thanks']);
  await update({ action: 'toggle', id: timer, enabled: false });
  engine.tick(50000);
  await next();
  assert.equal(notices.length, 3);
  engine.stop();
});

test('queues run independently, protect concurrent writes, support pausing and clear outstanding work', async () => {
  const { engine, update, enable } = fixture('lanes');
  const slow = await enable({ ...manual, queue: 'music', steps: [{ type: 'wait', ms: 35 }, { type: 'add', key: 'music', value: 1 }] });
  const fast = await enable(manual);
  const first = engine.run(slow);
  await engine.run(fast);
  assert.equal(engine.state().variables.music, undefined);
  await first;
  assert.deepEqual(engine.state().variables, { greetings: 1, music: 1 });
  const queue = (operation: string) => update({ action: 'queue', queue: 'music', operation });
  await queue('pause');
  await assert.rejects(engine.run(slow), /paused/);
  await queue('resume');
  const pending = engine.run(slow);
  await queue('clear');
  assert.equal((await pending).status, 'cancelled');
  const conflict = await enable({ ...manual, queue: 'alerts', steps: [
    { type: 'add', key: 'greetings', value: 7 }, { type: 'wait', ms: 35 },
  ] });
  const attempt = engine.run(conflict);
  await engine.run(fast);
  assert.equal((await attempt).status, 'failed');
  assert.deepEqual(engine.state().variables, { greetings: 2, music: 1 });
  engine.stop();
});

test('per-viewer counters stay separate by platform and ID, survive reload, and can be cleared', async () => {
  const { folder, engine, enable, notices } = fixture('personal');
  assert.throws(() => validateAutomation({ ...manual, scope: 'viewer' }));
  await enable({ ...example, scope: 'viewer' });
  for (const [platform, userId] of [['twitch', '1'], ['twitch', '2'], ['kick', '1'], ['twitch', '1']]) {
    engine.trigger({ ...event, platform, userId });
  }
  engine.trigger(event);
  await next();
  assert.deepEqual(notices.map(n => n.slice(-2)), ['1.', '1.', '1.', '2.']);
  assert.equal(engine.state().history[0].status, 'failed');
  assert.equal(engine.state().viewerCount, 3);
  assert.deepEqual(engine.state().variables, {});
  engine.stop();
  const live = createAutomations(folder, 'personal');
  const sample = { ...event, userId: '1' };
  assert.equal((await live.rehearse(sample))[0].changes.greetings, 1);
  live.trigger(sample);
  await next();
  assert.equal(live.state().history[0].changes.greetings, 3);
  await live.update({ action: 'clearViewers', profile: 'personal', revision: live.state().revision });
  assert.equal(live.state().viewerCount, 0);
  live.stop();
  assert.equal(createAutomations(folder, 'personal').state().viewerCount, 0);
});

test('pausing a queue holds already queued work until resume and clears without hanging', async () => {
  const { engine, update, enable } = fixture('pause');
  const id = await enable(manual);
  const queue = (operation: string) => update({ action: 'queue', queue: 'main', operation });
  const first = engine.run(id);
  await queue('pause');
  await next();
  assert.equal(engine.state().pending, 1);
  assert.deepEqual(engine.state().variables, {});
  await queue('resume');
  assert.equal((await first).status, 'completed');
  const second = engine.run(id);
  await queue('pause');
  await queue('clear');
  assert.equal((await second).status, 'cancelled');
  assert.deepEqual(engine.state().variables, { greetings: 1 });
  engine.stop();
});

test('cooldowns and shared cue limit protect live outputs without silencing rehearsal', async () => {
  const { folder, enable, engine } = fixture('rate');
  const sound = { type: 'sound', sound: 'bell' };
  const spaced = await enable({ ...manual, cooldownSeconds: 10, steps: [sound] });
  const burst = await enable({ ...manual, steps: [{ type: 'repeat', count: 10, steps: [sound] }] });
  engine.stop();
  let plays = 0;
  const active = createAutomations(folder, 'rate', undefined, () => plays++);
  await active.run(spaced);
  await assert.rejects(active.run(spaced), /cooldown/);
  assert.equal((await active.run(burst)).status, 'failed');
  assert.equal(plays, 8);
  assert.equal((await active.run(burst, {}, true)).cues.length, 10);
  assert.equal(plays, 8);
  active.stop();
});

test('the automation editor previews a nested raid workflow and saves it disabled', async () => {
  const { engine } = fixture('editor');
  class Element {
    tag: string;
    textContent = '';
    children: Element[] = [];
    classList = new Set<string>();
    open = false;
    onclick?: () => Promise<void>;
    constructor(tag: string) { this.tag = tag; }
    append(...items: Element[]) { this.children.push(...items); }
    replaceChildren(...items: Element[]) { this.children = items; }
    add() {}
    setAttribute() {}
    showModal() { this.open = true; }
    scrollIntoView() {}
    flat(): Element[] { return [this, ...this.children.flatMap(c => c.flat())]; }
  }
  const body = new Element('body'), opener = new Element('button');
  const code = readFileSync(new URL('../public/automations.js', import.meta.url), 'utf8');
  runInNewContext(code, {
    URLSearchParams, location: { search: '' }, structuredClone, window: { addEventListener() {} },
    document: { body, getElementById: () => opener, createElement: (name: string) => new Element(name) },
    MutationObserver: class { observe() {} }, Option: class {},
    fetch: async (path: string, options?: any) => {
      if (path === '/api/studio/sounds') return Response.json({ sounds: [] });
      assert.equal(path, '/api/automations');
      return Response.json(options ? await engine.update(JSON.parse(options.body)) : engine.state());
    },
  });
  const click = async (name: string) => {
    const button = body.flat().find(n => n.tag === 'button' && n.textContent === name);
    assert.ok(button?.onclick, name);
    await button.onclick();
  };
  await opener.onclick!();
  await click('Raid celebration');
  await click('Test');
  assert.ok(body.flat().some(e => e.textContent.startsWith('Preview · completed') && e.textContent.includes('Sound · Chime')));
  assert.ok(body.flat().some(e => e.textContent.includes('Prepare chat message · Thanks') && e.textContent.includes('Notify moderators · Please')));
  await click('Save disabled');
  assert.equal(engine.state().actions[0].enabled, false);
  assert.equal(engine.state().actions[0].queue, 'alerts');
  await click('Enable');
  assert.equal(engine.state().actions[0].enabled, true);
  engine.stop();
});

test('chat drafts and moderator notices only emit typed text on live runs and cannot specify a destination', async () => {
  const { folder, engine, enable } = fixture('drafts');
  const draft = { ...example, steps: [{ type: 'draft', text: 'Welcome {user}!' }, { type: 'moderators', text: 'Review chat' }] };
  for (const step of [{ type:'draft', text:'Hi', send:true }, { type:'moderators', text:'Hi', recipient:'chat' }, { type:'send', text:'Hi' }])
    assert.throws(() => validateAutomation({ ...example, steps:[step] }));
  await enable(draft);
  engine.stop();
  const cues: unknown[] = [];
  const live = createAutomations(folder, 'drafts', undefined, cue => cues.push(cue));
  const expected = [{ type: 'draft', text: 'Welcome Guest!' }, { type: 'moderators', text: 'Review chat' }];
  assert.deepEqual((await live.rehearse(event))[0].cues, expected);
  assert.deepEqual(cues, []);
  assert.equal(live.state().history.length, 0);
  live.trigger(event);
  await next();
  assert.deepEqual(cues, expected);
  live.stop();
});
