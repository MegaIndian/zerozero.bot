import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autostartEntry, loginSettings } from '../desktop/security.mjs';

test('startup reads the same Windows arguments it writes and checks Mac login launches', () => {
  const writes: unknown[] = [];
  const app = {
    getLoginItemSettings: (options: unknown) => {
      writes.push(options);
      return { openAtLogin: true, wasOpenedAtLogin: true };
    },
    setLoginItemSettings: (options: unknown) => writes.push(options),
  };
  const win = loginSettings(app, 'win32');
  assert.equal(win.enabled(), true);
  win.set(false);
  assert.deepEqual(writes.splice(0), [{ args: ['--hidden'] }, { args: ['--hidden'], openAtLogin: false }]);
  const mac = loginSettings(app, 'darwin');
  assert.equal(mac.hidden, true);
  mac.set(true);
  assert.deepEqual(writes.splice(0), [{}, { openAtLogin: true }]);
  const linux = loginSettings(app, 'linux', { XDG_CONFIG_HOME: '/tmp/config' });
  assert.equal(linux.hidden, false);
  assert.deepEqual(writes, []);
});

test('Linux quotes a single executable and rejects desktop field codes and line breaks', () => {
  assert.match(autostartEntry('/opt/App Images/Studio.AppImage'), /Exec="\/opt\/App Images\/Studio.AppImage" --hidden\n$/);
  for (const path of ['app', '/tmp/%U', '/tmp/"args', '/tmp/$(test)', '/tmp/a\nExec=other'])
    assert.throws(() => autostartEntry(path));
});

test('Linux autostart points to the durable AppImage and preserves other entries', { skip: process.platform !== 'linux' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'zzb-login-'));
  const env = { XDG_CONFIG_HOME: dir, APPIMAGE: '/opt/Stream App.AppImage' };
  const login = loginSettings({}, 'linux', env, '/tmp/mount/app');
  const path = join(dir, 'autostart', 'bot.zerozero.desktop');
  login.set(true);
  assert.equal(login.enabled(), true);
  assert.equal(readFileSync(path, 'utf8'), autostartEntry(env.APPIMAGE));
  login.set(false);
  assert.equal(login.enabled(), false);
  writeFileSync(path, 'custom');
  assert.throws(() => login.set(true));
  login.set(false);
  assert.equal(readFileSync(path, 'utf8'), 'custom');
});
