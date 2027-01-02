// Optional read-only checks on the actual host. Never launch, move or close an app.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { linuxInspector, macInspector, native, selectedFile } from '../desktop/workspace-core.mjs';

const enabled = process.env.ZZB_NATIVE_TESTS === '1';

test('Windows native helper handles an absent executable', { skip: !enabled || process.platform !== 'win32' }, async () => {
  const dir = join(process.env.SystemRoot!, 'System32');
  assert.match(selectedFile(join(dir, 'whoami.exe')), /whoami\.exe$/i);
  assert.equal((await native(join(dir, 'zzb-missing-app-fixture.exe'))).status, 'absent');
});

test('macOS can inspect running bundles without requesting window control', { skip: !enabled || process.platform !== 'darwin' }, async () => {
  const inspect = macInspector(() => []);
  assert.match(selectedFile('/System/Applications/Calculator.app'), /Calculator\.app$/);
  assert.equal((await inspect('/Applications/zzb-missing-app-fixture.app', 'running')).status, 'absent');
});

test('Linux accepts an installed ELF and recognizes its own process without X11', { skip: !enabled || process.platform !== 'linux' }, async () => {
  assert.match(selectedFile('/usr/bin/true'), /\/true$/);
  assert.throws(() => selectedFile('/etc/passwd'));
  assert.equal((await linuxInspector()(process.execPath, 'running')).status, 'running');
});
