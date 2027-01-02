import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { request as post } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';
import { saveSelection } from '../public/setup-wizard.js';
import { convertExport, review } from '../public/migration.js';

// Instrument the disposable server only. Fail precisely between the two renames.
const fault = `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  import { join } from 'node:path';
  const rename = fs.renameSync;
  const unlink = fs.unlinkSync;
  fs.unlinkSync = path => {
    if (path === join(dir, 'migration.pending.json') && fs.readFileSync(join(dir, 'fault'), 'utf8') === 'commit')
      throw Error('injected commit failure');
    return unlink(path);
  };
  const dir = process.env.ZEROZERO_BOT_DATA;
  fs.renameSync = (from, to) => {
    if (to === join(dir, 'automations.json') && fs.existsSync(join(dir, 'migration.pending.json'))) {
      const mode = fs.readFileSync(join(dir, 'fault'), 'utf8');
      if (mode === 'fail') throw Error('injected write failure');
      if (mode === 'crash') process.exit(42);
    }
    return rename(from, to);
  };
  syncBuiltinESMExports();
`;

test('setup import rolls back, recovers on restart and protects the reviewed profile', { timeout: 45000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'zzb-import-'));
  const port = String(randomInt(20000, 45000));
  const base = 'http://127.0.0.1:' + port;
  const env = { ...process.env, PORT: port, ZEROZERO_BOT_DATA: dir, ZZB_SECRET_SERVICE: 'ImportTest-' + randomUUID() };
  let child: ChildProcess;
  async function start() {
    child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(fault),
      'src/server.ts', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stderr!.on('data', b => log += b);
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(Error(log)));
      child.stdout!.on('data', b => {
        log += b;
        if (log.includes('zerozero.bot is running: ' + base + ' ')) resolve();
      });
    });
  }
  async function stop() {
    if (child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
  }
  t.after(stop);
  const request = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path: string, options: RequestInit) => request(base + path, options));
  const api = async (path: string, body?: object) => {
    const res = await fetch('/api/' + path, body && { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body) });
    const result = await res.json();
    assert.equal(res.status, 200, result.error);
    return result;
  };
  const button = { text: 'Break', command_list: [{ cmd: 148, b0: 'Back soon' }], triggers: [] };
  const chat = { ...button, triggers: [{ trg: 0, message: '!break' }] };
  const { rows } = await convertExport(JSON.stringify({ button_list: [chat, button] }));
  const commands = join(dir, 'commands.json');
  const actions = join(dir, 'automations.json');
  const marker = join(dir, 'migration.pending.json');
  const inject = (mode: string) => writeFileSync(join(dir, 'fault'), mode);
  const disk = () => [commands, actions].map(file => readFileSync(file, 'utf8'));
  await start();
  const profile = 'stream';
  for (const feature of ['commands', 'automations', 'migration'])
    await api('profiles/feature', { profile, feature, on: true });
  await api('commands/save', { profile, trigger: '!hello', response: 'Hi', aliases: ['!welcome'] });
  await api('automations', { profile, revision: (await api('automations')).revision,
    action: 'save', draft: { ...rows[1].draft, name: 'Existing' } });
  const original = disk();
  const preview = await api('migration');
  assert.deepEqual(review(rows, preview), rows);
  const save = (selection = rows, revision = preview.revision) => saveSelection(profile, selection, revision);

  await assert.rejects(save([...rows, rows[0]]), /conflicts/);
  await assert.rejects(save([rows[0], rows[1], rows[1]]), /conflicts/);
  await assert.rejects(save([{ ...rows[0], command: { ...rows[0].command, trigger: '!welcome' } }]), /conflicts/);
  await assert.rejects(save([rows[0], { ...rows[1], draft: { ...rows[1].draft,
    steps: [{ type: 'alert', text: 'Unexpected' }] } }]), /Invalid/);
  await assert.rejects(save([{ ...rows[0], command: { ...rows[0].command, enabled: true } }]), /Invalid/);
  assert.deepEqual(disk(), original);

  await api('profiles/feature', { profile, feature: 'commands', on: false });
  await assert.rejects(save(), /disabled features/);
  await api('profiles/feature', { profile, feature: 'commands', on: true });
  assert.deepEqual(disk(), original);
  inject('fail');
  await assert.rejects(save(), /Nothing imported/);
  assert.deepEqual(disk(), original);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(await api('migration'), preview);
  assert.equal((await api('commands')).commands.length, 1);
  assert.equal((await api('automations')).actions.length, 1);

  // Fail after both renames and keep removal of the recovery record blocked.
  inject('commit');
  await assert.rejects(save(), /recovery/);
  assert.deepEqual(disk(), original);
  assert.equal(existsSync(marker), true);
  await assert.rejects(save(), /recovery/);
  await stop();
  inject('ok');
  await start();
  assert.equal(existsSync(marker), false);
  assert.deepEqual(disk(), original);

  inject('crash');
  const crashRevision = (await api('migration')).revision;
  const exited = once(child!, 'exit');
  await assert.rejects(save(rows, crashRevision), /confirm/);
  assert.equal((await exited)[0], 42);
  assert.equal(existsSync(marker), true);
  assert.notEqual(disk()[0], original[0]);
  assert.equal(disk()[1], original[1]);
  inject('ok');
  await start();
  assert.deepEqual(disk(), original);
  assert.equal(existsSync(marker), false);
  await assert.rejects(save(), /changed/);

  const beforeSwitch = await api('migration');
  // Send only part of the body before switching profiles.
  const slow = post(base + '/api/migration', { method: 'POST', headers: {
    'content-type': 'application/json', expect: '100-continue',
  } });
  const continued = once(slow, 'continue');
  slow.flushHeaders();
  await continued;
  slow.write('{');
  await api('profiles/switch', { id: 'test' });
  const response = once(slow, 'response');
  slow.end(JSON.stringify({ profile, rows, revision: beforeSwitch.revision }).slice(1));
  const [rejected] = await response;
  rejected.resume();
  assert.equal(rejected.statusCode, 409);
  await assert.rejects(save(rows, beforeSwitch.revision));
  for (const file of ['commands.json', 'automations.json'])
    assert.equal(existsSync(join(dir, 'profiles', 'test', file)), false);
  await api('profiles/switch', { id: profile });
  await assert.rejects(save(rows, beforeSwitch.revision), /changed/);
  assert.deepEqual(disk(), original);
  const { revision } = await api('migration');
  const results = await Promise.allSettled([save(rows, revision), save(rows, revision)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(existsSync(marker), false);
  await stop();
  await start();
  const current = await api('migration');
  assert.ok(review(rows, current).every(row => row.conflict));
  await assert.rejects(save(rows, current.revision), /conflicts/);
  for (const list of [(await api('commands')).commands, (await api('automations')).actions]) {
    assert.equal(list.length, 2);
    assert.equal(list[1].enabled, false);
  }

  // A changed target on disk cannot silently be replaced with stale in-memory data.
  const extra = { ...rows[1], name: 'Another', draft: { ...rows[1].draft, name: 'Another' } };
  const modified = disk()[1] + ' ';
  writeFileSync(actions, modified);
  await assert.rejects(save([extra], current.revision), /files changed/);
  assert.equal(disk()[1], modified);
  await stop();
  writeFileSync(commands, '{invalid');
  await start();
  const other = { ...rows[0], command: { ...rows[0].command, trigger: '!other' } };
  await assert.rejects(save([other], (await api('migration')).revision), /commands.json/);
  assert.equal(readFileSync(commands, 'utf8'), '{invalid');
  await stop();
  writeFileSync(actions, '{invalid');
  await start();
  await assert.rejects(save(), /automations.json/);
  assert.equal(readFileSync(actions, 'utf8'), '{invalid');
});
