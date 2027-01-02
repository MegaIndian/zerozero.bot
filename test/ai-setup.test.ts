import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { channelPlan } from '../src/ai-setup.ts';

test('channel changes preserve other sources and validate the whole request', () => {
  const old = { twitchChannel: 'Example', youtubeChannel: '', kickChannel: 'example', tiktokChannel: 'tikfinity' };
  const id = 'UC' + 'a'.repeat(22);
  assert.deepEqual(channelPlan(old, { twitch: 'https://www.twitch.tv/example', youtube: id }), {
    next: { ...old, youtubeChannel: 'https://www.youtube.com/channel/' + id }, changed: ['youtube'],
  });
  assert.throws(() => channelPlan(old, { twitch: 'other', replace: true, youtube: 'https://example.org/@bad' }));
  assert.throws(() => channelPlan(old, { twitch: 'other', replace: 'true' }));
  assert.throws(() => channelPlan(old, { youtube: '' }));
  assert.equal(channelPlan(old, { twitch: 'other', replace: true }).next.twitchChannel, 'other');
});

test('standalone CLI against an isolated running app', { timeout: 45000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'zzb-cli-'));
  const obs = join(dir, 'obs', 'plugin_config', 'obs-websocket');
  mkdirSync(obs, { recursive: true });
  writeFileSync(join(obs, 'config.json'), '{"server_password":"fixture-only"}');
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String((socket.address() as import('node:net').AddressInfo).port);
  socket.close();
  await once(socket, 'close');
  const base = 'http://127.0.0.1:' + port;
  // Keep the actual HTTP server, persistence and profile machinery. No external chat connections.
  const offline = 'globalThis.WebSocket=class extends EventTarget{close(){}};globalThis.fetch=async()=>{throw Error("offline")};';
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(offline),
    'src/server.ts', '--no-open', '--profile', 'Test'], {
    env: { ...process.env, PORT: port, ZEROZERO_BOT_DATA: dir, ZZB_SECRET_SERVICE: 'ZeroZeroTest-' + randomUUID(),
      ZZB_OBS_CONFIG: join(dir, 'obs') },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
  });
  let output = '';
  child.stdout.on('data', chunk => output += chunk);
  child.stderr.on('data', chunk => output += chunk);
  const ready = () => output.includes('zerozero.bot is running: ' + base + ' ');
  for (let i = 0; !ready() && child.exitCode === null && i < 150; i++) await delay(100);
  assert.ok(ready(), output);
  function cli(...args: string[]) {
    return JSON.parse(execFileSync(process.execPath, ['scripts/zerozero.mjs', '--port', port, '--json', ...args],
      { encoding: 'utf8', timeout: 10000 }));
  }
  const run = (...args: string[]) => cli('--profile', 'test', ...args);
  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(res.ok, path + ' ' + res.status);
    return res.json();
  };
  const doctor = cli('doctor');
  assert.equal(doctor.profile, 'test');
  assert.equal(doctor.obs.websocketConfigFound, true);
  assert.equal(doctor.obs.enabled, false);
  assert.equal(JSON.stringify(doctor).includes('fixture-only'), false);
  assert.equal(doctor.permissions.setup, false);
  assert.throws(() => run('setup', '--twitch', 'example'));
  assert.throws(() => run('starter'));
  assert.throws(() => cli('setup', '--profile', 'stream', '--twitch', 'example'));
  assert.throws(() => run('setup', '--password', 'ignored'));
  assert.throws(() => run('setup', '--port', '0'));
  const feature = (feature: string, on: boolean) => post('/api/profiles/feature', { profile: 'test', feature, on });
  await assert.rejects(post('/api/commands/save', { profile: 'stream', trigger: '!wrong', response: 'Wrong profile' }), /409/);
  const state = await (await fetch(base + '/api/automations')).json();
  assert.equal(state.profile, 'test');
  assert.ok(state.revision);
  for (const invalid of [{ profile: 'stream', revision: state.revision }, { profile: 'test', revision: 'stale' }]) {
    const response = await fetch(base + '/api/automations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...invalid, action: 'save' }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Automations changed/);
  }
  await feature('aiSetup', true);
  const setup = ['setup', '--twitch', 'Example', '--youtube', '@example'];
  assert.deepEqual(run(...setup).changed, ['twitch', 'youtube']);
  assert.deepEqual(run(...setup).changed, []);
  assert.throws(() => run('setup', '--twitch', 'other'));
  assert.equal(run('status').youtube.channel, '@example');
  assert.equal(run('status').twitch.channel, 'example');
  assert.equal(run('status').obs.enabled, false);
  await post('/api/ai/settings', { mcpCanBuild: true });
  assert.equal(run('starter').changed, true);
  assert.equal(run('starter').changed, false);
  assert.equal(run('commands').commands[0].enabled, false);
  run('create', '--trigger', '!sample', '--response', 'First');
  const edit = run('update', '--trigger', '!sample', '--response', 'Second', '--enable');
  assert.equal(run('commands').commands.find((c: any) => c.trigger === '!sample').enabled, true);
  await post('/api/ai/undo', { id: edit.result.changeId });
  assert.equal(run('commands').commands.find((c: any) => c.trigger === '!sample').response, 'First');
  await post('/api/counters/save', { name: 'wins', total: 7 });
  assert.equal(run('counters').counters[0].total, 7);
  const counters = () => post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_counters' } });
  assert.match((await counters()).result.content[0].text, /wins/);
  await feature('counters', false);
  assert.throws(() => run('counters'));
  assert.ok((await counters()).error);
  await feature('commands', false);
  assert.throws(() => run('commands'));
  const catalog = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(!catalog.result.tools.some((tool: any) => /_commands?$|_timed_message$/.test(tool.name)));
  for (const name of ['list_commands', 'create_command', 'update_timed_message']) {
    const blocked = await post('/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name } });
    assert.equal(blocked.error.code, -32602);
  }
  await feature('commands', true);
  await post('/api/profiles/create', { label: 'Duplicate', copyFrom: 'test', newFeaturesOn: true });
  const duplicate = cli('doctor');
  assert.equal(duplicate.profile, 'duplicate');
  assert.equal(duplicate.twitch.channel, 'example');
  assert.equal(duplicate.permissions.setup, false);
  assert.equal(duplicate.permissions.mcpCanBuild, false);
  assert.throws(() => cli('starter', '--profile', 'duplicate'));
  await post('/api/profiles/switch', { id: 'stream' });
  assert.equal(cli('doctor').twitch.configured, false);
  await assert.rejects(post('/api/ai-setup', { action: 'setup', profile: 'test', twitch: 'other' }), /409/);
  await post('/api/profiles/switch', { id: 'test' });
  assert.deepEqual(run(...setup).changed, []);
  assert.equal(run('commands').commands.length, 2);
});
