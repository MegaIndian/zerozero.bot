import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { channelPoints, validateRule } from '../src/channel-points.ts';
import { MANAGE_REWARDS, SCOPES, BOT_SCOPES } from '../src/twitch-auth.ts';

const rule = { enabled: true, minutes: 1, high: 2, low: 0, up: 20, down: 5, min: 96, max: 110 };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'points-test-'));
  const rewards = ['a', 'b', 'other'].map(id => ({ id, title: id, cost: 100, is_enabled: true, is_paused: false }));
  const calls: any[] = [];
  let time = 100000;
  let fail = false;
  let current = true;
  const load = (owner = '123') => channelPoints(dir, owner, () => current, async (method, path, body: any) => {
    const params = new URL(path, 'https://example.com').searchParams;
    assert.equal(params.get('broadcaster_id'), owner);
    if (method === 'GET') return { data: params.has('only_manageable_rewards') ? rewards.slice(0, 2) : rewards };
    calls.push([method, params.get('id'), body]);
    if (fail) throw new Error('Twitch refused');
    if (method === 'PATCH') rewards.find(r => r.id === params.get('id'))!.cost = body.cost;
    return { data: [] };
  }, () => time);
  const manager = load();
  manager.feed('');
  const tick = async (stream: string | undefined = 'live', seconds = 30) => manager.observe(stream, time += seconds * 1000);
  const redeem = (id: string, owner = '123', at = time) => manager.redeem({ id, reward: { id: 'a' },
    user_input: 'text', broadcaster_user_id: owner, redeemed_at: new Date(at).toISOString() });
  return { manager, load, calls, rewards, tick, redeem, fail: () => fail = true, leave: () => current = false };
}

test('only the explicit management connection requests permission, ownership and validation gate writes', async () => {
  assert.ok(![...SCOPES, ...BOT_SCOPES].includes(MANAGE_REWARDS));
  const { manager, calls, load } = fixture();
  for (const bad of [{ high: 0 }, { minutes: 0 }, { low: 2 }, { up: 0.5 }, { min: 111 }, { enabled: 1 }])
    assert.throws(() => validateRule({ ...rule, ...bad } as any));
  await assert.rejects(manager.create({ title: ' ', cost: 1 }));
  await assert.rejects(manager.create({ title: 'Reward', cost: -1 }));
  await assert.rejects(manager.save('other', rule));
  await assert.rejects(manager.save('a', { ...rule, min: 101 }));
  await manager.create({ title: ' Reward ', cost: 5, prompt: 'Write something', input: true });
  assert.deepEqual(calls, [['POST', null, { title: 'Reward', cost: 5, prompt: 'Write something', is_user_input_required: true }]]);
  await manager.save('a', rule);
  assert.deepEqual((await load().list(true)).rewards[0].rule, rule);
  assert.equal((await load('456').list(true)).rewards[0].rule, undefined);
  assert.equal((await manager.list(true)).rewards[2].manageable, false);
  assert.ok((await manager.list(false)).rewards.every((r: any) => !r.manageable));
});

test('independent windows, text redemptions, duplicate delivery, neutral zone and both clamps', async () => {
  const { manager, calls, tick, redeem } = fixture();
  await manager.save('a', rule);
  await manager.save('b', { ...rule, minutes: 2 });
  await tick();
  redeem('1'); redeem('1'); redeem('2', '456'); redeem('old', '123', 1);
  await tick();
  await tick();
  assert.deepEqual(calls, []);
  redeem('3'); redeem('4');
  await tick();
  assert.deepEqual(calls, []);
  await tick();
  assert.deepEqual(calls, [['PATCH', 'a', { cost: 110 }], ['PATCH', 'b', { cost: 96 }]]);
  await tick();
  assert.equal(calls.length, 2);
});

test('disconnect, offline, changed broadcast, sleep, paused reward and profile change discard partial windows', async () => {
  const { manager, calls, tick, rewards, leave } = fixture();
  await manager.save('a', rule);
  await tick(); await tick();
  manager.feed('lost'); await tick(); manager.feed('');
  await tick(); await tick(); await manager.observe(undefined, 250000);
  await tick(); await tick(); await tick('other'); await tick('other');
  await tick('other', 90); await tick('other');
  rewards[0].is_paused = true;
  await tick('other');
  rewards[0].is_paused = false;
  await tick(); await tick(); leave(); await tick();
  assert.deepEqual(calls, []);
});

test('failed updates are visible and never retried inside the same window', async () => {
  const { manager, calls, tick, fail } = fixture();
  await manager.save('a', rule);
  fail();
  await tick(); await tick(); await tick(); await tick();
  assert.equal(calls.length, 1);
  assert.match((await manager.list(true)).rewards[0].result, /Twitch refused/);
  await assert.rejects(manager.create({ title: 'Reward', cost: 1 }), /Twitch refused/);
});
