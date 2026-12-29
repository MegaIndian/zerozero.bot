import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { accelerator, appRunner, fit, readWorkspaces, selectedFile } from '../desktop/workspace-core.mjs';

const area = { id: 'left', x: -1600, y: -100, width: 1600, height: 1000 };
const layout = { area, x: -1200, y: 100, width: 800, height: 400, state: 'maximized' };
const primary = { id: 'main', x: 0, y: 40, width: 1200, height: 800, primary: true };
const item = { file: 'studio.exe', id: 'studio', layout, mode: 'layout' };
const check = () => {};

test('layout scales from negative coordinates and falls back to primary work area', () => {
  assert.deepEqual(fit(layout, [primary, area]), {
    display: 'left', x: -1200, y: 100, width: 800, height: 400, state: 'maximized',
  });
  assert.deepEqual(fit(layout, [{ ...area, id: 'other' }, primary]), {
    display: 'main', x: 300, y: 200, width: 600, height: 320, state: 'maximized',
  });
  assert.deepEqual(fit({ ...layout, x: -4000, y: 5000, width: 3000 }, [primary]), {
    display: 'main', x: 0, y: 520, width: 1200, height: 320, state: 'maximized',
  });
});

test('only explicit modified keys and local executable selections are accepted', () => {
  assert.equal(accelerator('Ctrl+Shift+F23'), 'Ctrl+Shift+F23');
  assert.equal(accelerator(''), '');
  for (const value of ['A', 'Ctrl+', 'Ctrl+Ctrl+B', 'Win+F25', 'Alt+F3;exit']) assert.throws(() => accelerator(value));
  for (const value of ['test.exe', 'C:\\test.cmd', '\\\\server\\app.exe', 'C:\\test.exe:app.exe'])
    assert.throws(() => selectedFile(value));
});

test('restore never launches and prepare skips ambiguous, blocked or tray-only apps', async () => {
  for (const status of ['absent', 'ambiguous', 'blocked', 'background']) {
    const runner = appRunner(async (_file: string, action?: string) => {
      assert.equal(action, undefined);
      return { status };
    }, () => assert.fail('must not launch'));
    const saved = structuredClone(item);
    await runner.run(saved, 'restore', check);
    await runner.run(saved, 'capture', check);
    assert.deepEqual(saved, item);
    if (status !== 'absent') await runner.run(saved, 'prepare', check);
  }
});

test('reuse checks the original window token, honors launch only, and never acquires cleanup rights', async () => {
  const actions: unknown[] = [];
  const runner = appRunner(async (_file: string, action?: string, token?: string, bounds?: unknown) => {
    if (!action) return { status: 'found', token: 'identity', layout, displays: [area], pid: 5 };
    actions.push([action, token, bounds]);
    return { status: 'ok' };
  }, () => assert.fail('must not launch'));
  await runner.run({ ...item, mode: 'launch' }, 'prepare', check);
  await runner.run(item, 'cleanup', check);
  assert.equal(runner.closable(item), false);
  assert.deepEqual(actions, []);
  await runner.run({ ...item, mode: 'minimize' }, 'prepare', check);
  assert.deepEqual(actions, [['move', 'identity', { ...fit(layout, [area]), state: 'minimized' }]]);
});

test('a profile change during inspection prevents native actions', async () => {
  const runner = appRunner(async () => ({ status: 'found', layout, displays: [area] }));
  await assert.rejects(runner.run(item, 'prepare', () => { throw Error('changed'); }), /changed/);
});

test('cleanup requires the original live child and a matching window, excluding OBS', async () => {
  const child = Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null });
  let pid = 0;
  let launches = 0;
  const closed: string[] = [];
  const runner = appRunner(async (_file: string, action?: string, token?: string) => {
    if (action === 'close') {
      closed.push(token!);
      return { status: 'ok' };
    }
    return pid ? { status: 'found', token: 'window-' + pid, pid } : { status: 'absent' };
  }, async () => { launches++; return child; });
  const target = { ...item, mode: 'launch' };
  await runner.run(target, 'prepare', check);
  await runner.run(target, 'prepare', check);
  assert.equal(launches, 1);
  assert.equal(runner.closable(target), true);
  assert.equal(runner.closable({ ...target, file: 'obs64.exe' }), false);
  pid = 99;
  await runner.run(target, 'cleanup', check);
  assert.deepEqual(closed, []);
  pid = 42;
  await runner.run(target, 'cleanup', check);
  assert.deepEqual(closed, ['window-42']);
  child.emit('exit');
  await runner.run(target, 'cleanup', check);
  assert.deepEqual(closed, ['window-42']);
});

test('loading saved workspaces rejects malformed items before binding a hotkey', () => {
  const entry = { ...item, file: 'C:\\Apps\\studio.exe', delay: 2 };
  const data = { spaces: [{ id: 'one', name: 'Gaming', items: [entry] }], active: 'one', shortcut: 'Ctrl+Alt+F12' };
  assert.deepEqual(readWorkspaces(JSON.stringify(data)), data);
  for (const change of [{ file: 'bad.cmd' }, { id: 'one' }, { delay: 61 }, { layout: { ...layout, width: -1 } }]) {
    assert.throws(() => readWorkspaces(JSON.stringify({
      ...data, spaces: [{ ...data.spaces[0], items: [{ ...entry, ...change }] }],
    })));
  }
});
