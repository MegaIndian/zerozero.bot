import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { baseDir } from '../src/profiles.ts';
import { authString, connectLocalObs, disconnectObs, initObs, obsProfileChanged, obsState } from '../src/obs.ts';
import { FakeObs } from './fake-obs.ts';

test('local OBS requires a click, retries on startup and honors Disconnect', async t => {
  const dir = join(baseDir(), 'fake-obs');
  process.env.ZZB_OBS_CONFIG = dir;
  const path = join(dir, 'plugin_config', 'obs-websocket');
  await mkdir(path, { recursive: true });
  const server = new FakeObs({});
  const port = await server.open();
  t.after(async () => { await disconnectObs(); await server.close(); });
  let enabled = true;
  const init = () => initObs(() => {}, () => enabled);
  const until = async (status: string) => {
    for (let i = 0; i < 150 && obsState().status !== status; i++) await wait(50);
    assert.equal(obsState().status, status);
  };
  const saved = () => readFile(join(baseDir(), 'obs.json'), 'utf8');
  const key = 'fixture-only';
  server.expectedAuth = authString(key, 'test', 'fixture');
  await init();
  assert.equal(obsState().status, 'off');
  await connectLocalObs();
  await until('error');
  assert.equal(server.identified, 0);
  await writeFile(join(path, 'config.json'), JSON.stringify({
    server_port: port, server_enabled: true, auth_required: true, server_password: key,
  }));
  await until('connected');
  assert.equal(obsState().host, '127.0.0.1');
  assert.equal(obsState().port, port);
  assert.equal(server.identified, 1);
  assert.equal((await saved()).includes(key), false);
  assert.equal(JSON.stringify(obsState()).includes(key), false);
  enabled = false;
  obsProfileChanged();
  assert.equal(obsState().status, 'off');
  enabled = true;
  await init();
  await until('connected');
  assert.equal(server.identified, 2);
  await disconnectObs();
  await init();
  assert.equal(obsState().enabled, false);
  assert.equal(obsState().status, 'off');
});
