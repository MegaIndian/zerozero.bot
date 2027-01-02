import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { obsConfigDir, obsWebsocketFile } from '../src/obs-bindings.ts';
import { authString } from '../src/obs.ts';
import { watchOutput } from '../src/stream-gate.ts';
import { cliPath } from '../src/cli-path.ts';
import { electronKey, parseCombo } from '../src/keys.ts';
import { macWindowScript, windowChoices } from '../src/press-keys.ts';
import { macVoices, linuxSpeechEngine, speechText } from '../src/tts.ts';
import { FakeObs } from './fake-obs.ts';

const home = process.env.ZEROZERO_BOT_DATA!;

test('Mac app picker includes only regular apps with bridged activation policies', () => {
  const apps = ['Editor', 'Accessory', 'Background'].map((localizedName, policy) => ({
    localizedName, activationPolicy: { valueOf: () => policy },
  }));
  const raw = runInNewContext(macWindowScript, {
    ObjC: { import() {}, unwrap: (value: string) => value },
    $: { NSWorkspace: { sharedWorkspace: { runningApplications: { js: apps } } } },
  });
  assert.deepEqual(windowChoices(raw), ['Editor']);
});

test('OBS discovery respects overrides, XDG and native, Flatpak and Snap installations', async () => {
  assert.equal(obsConfigDir('darwin', {}, home), join(home, 'Library', 'Application Support', 'obs-studio'));
  assert.equal(obsConfigDir('win32', { APPDATA: home }, home), join(home, 'obs-studio'));
  assert.equal(obsConfigDir('linux', { XDG_CONFIG_HOME: 'relative' }, home), join(home, '.config', 'obs-studio'));
  const xdg = join(home, 'xdg');
  const config = () => obsConfigDir('linux', { XDG_CONFIG_HOME: xdg }, home);
  for (const dir of [join(home, 'snap', 'obs-studio', 'current', '.config', 'obs-studio'),
    join(home, '.var', 'app', 'com.obsproject.Studio', 'config', 'obs-studio'), join(xdg, 'obs-studio')]) {
    await mkdir(dir, { recursive: true });
    assert.equal(config(), dir);
  }
  assert.equal(obsConfigDir('linux', { ZZB_OBS_CONFIG: home }, home), home);
});

test('read-only stream status uses the selected authenticated OBS installation', { timeout: 5000 }, async t => {
  const dir = join(home, 'selected');
  const previous = process.env.ZZB_OBS_CONFIG;
  process.env.ZZB_OBS_CONFIG = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.ZZB_OBS_CONFIG;
    else process.env.ZZB_OBS_CONFIG = previous;
  });
  const server = new FakeObs({});
  const port = await server.open();
  t.after(() => server.close());
  const key = 'fixture-only';
  server.expectedAuth = authString(key, 'test', 'fixture');
  await mkdir(join(dir, 'plugin_config', 'obs-websocket'), { recursive: true });
  const config = { server_enabled: true, server_port: port, auth_required: true, server_password: key };
  for (const bad of [{ auth_required: false }, { server_password: '' }, { server_port: 65536 }, { server_enabled: 'false' }]) {
    await writeFile(obsWebsocketFile(dir), JSON.stringify({ ...config, ...bad }));
    await assert.rejects(watchOutput(() => {}), /not configured/);
  }
  await writeFile(obsWebsocketFile(dir), JSON.stringify(config));
  const result = Promise.withResolvers<boolean | null>();
  const close = await watchOutput(result.resolve);
  try {
    assert.equal(await result.promise, false);
    assert.equal(server.identified, 1);
    assert.deepEqual(server.writes, []);
  } finally { close(); }
});

test('speech engines prefer NG and accept a classic eSpeak installation', async () => {
  const bin = join(home, 'bin');
  await mkdir(bin);
  assert.equal(linuxSpeechEngine(bin), null);
  for (const name of ['espeak', 'espeak-ng']) {
    await writeFile(join(bin, name), '', { mode: 0o755 });
    assert.equal(linuxSpeechEngine(bin), join(bin, name));
  }
  assert.deepEqual(macVoices('Example (English) en_US # hello\nOther    zh_Hant_TW  # test\nbad'), [
    { name: 'Example (English)', lang: 'en_US' }, { name: 'Other', lang: 'zh_Hant_TW' },
  ]);
  assert.ok(!speechText('hello [[[volm 1]] [[rate 200]]').includes('[['));
});

test('desktop shortcuts, voice targets and CLI searches use platform conventions', () => {
  const combo = parseCombo('Cmd+Shift+O');
  assert.equal(electronKey(combo, 'darwin'), 'Shift+Command+O');
  assert.equal(electronKey(combo, 'linux'), 'Shift+Super+O');
  assert.deepEqual(windowChoices('Game\n Editor \r\nGame\nzerozero.bot\n'), ['Editor', 'Game']);
  assert.equal(cliPath('darwin', '/custom::.:/usr/bin', '/example'), '/custom:/usr/bin:/opt/homebrew/bin:/usr/local/bin:/bin:/example/.local/bin');
  assert.equal(cliPath('linux', '', '/example'), '/usr/local/bin:/usr/bin:/bin:/example/.local/bin');
  assert.equal(cliPath('win32', 'unchanged'), 'unchanged');
});
