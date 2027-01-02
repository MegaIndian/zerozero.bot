import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { accelerator, appRunner, fit, launchCommand, launchEnvironment, linuxInspector, local, macInspector, readWorkspaces, selectedFile } from '../desktop/workspace-core.mjs';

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
  assert.deepEqual(readWorkspaces(JSON.stringify(data), 'win32'), data);
  for (const change of [{ file: 'bad.cmd' }, { id: 'one' }, { delay: 61 }, { layout: { ...layout, width: -1 } }]) {
    assert.throws(() => readWorkspaces(JSON.stringify({
      ...data, spaces: [{ ...data.spaces[0], items: [{ ...entry, ...change }] }],
    }), 'win32'));
  }
});

test('each platform accepts only its own workspace paths and keeps filenames out of commands', () => {
  const mac = '/Applications/Studio $() & "some".app';
  const linux = '/opt/Studio & $(example)/stream';
  for (const [platform, file] of [['win32', 'C:\\Apps\\studio.exe'], ['darwin', mac], ['linux', linux]]) {
    const entry = { ...item, file, delay: 0 };
    const data = { spaces: [{ id: 'one', name: 'Stream', items: [entry] }], active: 'one', shortcut: '' };
    assert.deepEqual(readWorkspaces(JSON.stringify(data), platform), data);
    for (const bad of ['relative', '-a', '/tmp/../app.app', '//server/app.app', '/app\n.app', '/app\0.app']) {
      assert.equal(local(bad, platform), false);
      assert.throws(() => launchCommand(bad, platform));
    }
  }
  assert.deepEqual(launchCommand(mac, 'darwin'), ['/usr/bin/open', ['-g', mac]]);
  assert.deepEqual(launchCommand(linux, 'linux'), [linux, []]);
  for (const path of ['/opt/test.desktop', '/tmp/test.sh', '/proc/self/exe', 'C:\\test.exe'])
    assert.equal(local(path, 'linux'), false);
  assert.equal(local(linux, 'darwin'), false);
});

test('Mac inspector passes JSON separately, maps negative displays and handles denied access', async () => {
  const file = '/Applications/Chat & Stream.app';
  const inspect = macInspector(() => [primary, area], async (program: string, args: string[]) => {
    assert.equal(program, '/usr/bin/osascript');
    assert.equal(args[3].includes(file), false);
    const input = JSON.parse(args[4]);
    assert.equal(input.file, file);
    if (input.action === 'running') return 'running\n';
    if (input.action === 'move') {
      assert.equal(input.token, 'one');
      assert.equal(input.bounds.x, -1200);
      return 'ok';
    }
    return JSON.stringify({ ...layout, token: 'one', pid: 42 });
  });
  const saved = { ...item, file };
  const runner = appRunner(inspect, () => assert.fail('already open'), false);
  assert.match(await runner.run(saved, 'restore', check), /Layout restored/);
  assert.match(await runner.run({ ...saved, mode: 'launch' }, 'prepare', check), /Already running/);
  const denied = macInspector(() => [], async () => { throw Error(); });
  assert.equal((await denied(file)).status, 'permission');
});

test('Linux X11 checks PID and window identity, supports minimize and rejects ambiguity', async () => {
  const calls: string[][] = [];
  let rows = '0x0001 0 42 100 150 800 400 host Studio\n0x0002 0 23 1 2 3 4 host Studio\n';
  const inspect = linuxInspector(async (program: string, args: string[]) => {
    calls.push([program, ...args]);
    if (args[0] === '-lpG') return rows;
    if (program === '/usr/bin/xrandr') return ' 0: +*DP-1 1920/500x1080/280+0+0  DP-1\n';
    if (program === '/usr/bin/xprop') return '_NET_WM_PID(CARDINAL) = 42\n_NET_WM_STATE_HIDDEN';
    return '';
  }, async () => new Set([42]), { DISPLAY: ':0' });
  const file = '/opt/studio';
  const initial = await inspect(file);
  assert.equal(initial.layout.area.id, 'DP-1');
  assert.equal(initial.layout.state, 'minimized');
  assert.equal((await inspect(file, 'move', 'stale', layout)).status, 'changed');
  assert.equal(calls.length, 5);
  assert.equal((await inspect(file, 'move', initial.token, initial.layout)).status, 'ok');
  assert.deepEqual(calls.at(-1), ['/usr/bin/xdotool', 'windowminimize', '0x0001']);
  rows += '0x0003 0 42 10 20 80 40 host Other\n';
  assert.equal((await inspect(file)).status, 'ambiguous');
});

test('Wayland launches once, skips window commands and never inherits cleanup rights', async () => {
  const pids = new Set<number>();
  const inspect = linuxInspector(() => assert.fail('no X11 commands'), async () => pids,
    { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' });
  const runner = appRunner(inspect, async () => {
    assert.equal(pids.size, 0);
    pids.add(17);
    return Object.assign(new EventEmitter(), { pid: 17, exitCode: null, signalCode: null });
  }, false);
  const saved = { ...item, file: '/opt/studio', mode: 'launch' };
  assert.equal(await runner.run(saved, 'prepare', check), 'Started.');
  assert.equal(await runner.run(saved, 'prepare', check), 'Already running.');
  assert.equal(runner.closable(saved), false);
  assert.match(await runner.run(saved, 'capture', check), /unavailable/);
});

test('workspace children do not inherit the bot AppImage or private runtime variables', () => {
  const env = { APPDIR: '/tmp/mount', APPIMAGE: '/opt/bot.AppImage', ZZB_LISTENER_KEY: 'fixture',
    LD_LIBRARY_PATH: '/tmp/mount/usr/lib', XDG_DATA_DIRS: '/tmp/mount/usr/share:/usr/share',
    DISPLAY: ':0', PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1' };
  assert.deepEqual(launchEnvironment(env), { DISPLAY: ':0', PATH: '/usr/bin', XDG_DATA_DIRS: '/usr/share' });
  assert.equal(env.APPDIR, '/tmp/mount');
});

test('minimized captures retain normal bounds and restore the same verified window', async () => {
  for (const file of ['Elgato Wave Link.exe', 'TikTok LIVE Center.exe']) {
    const saved = { ...item, file };
    const minimized = { ...layout, state: 'minimized' };
    const moves: unknown[] = [];
    const runner = appRunner(async (_file:string, action?:string, token?:string, bounds?:unknown) => {
      if (!action) return {status:'found', token:'original', layout:minimized, displays:[area]};
      moves.push([action,token,bounds]);
      return {status:'ok'};
    }, () => assert.fail('already running'));
    assert.match(await runner.run(saved, 'capture', check), /minimized/);
    assert.deepEqual(saved.layout, minimized);
    await runner.run(saved, 'restore', check);
    assert.deepEqual(moves, [['move','original',fit(minimized,[area])]]);
  }
});

test('missing Chrome target, ambiguity, tray and unusable bounds preserve the previous layout', async () => {
  for (const result of [{status:'noCenter'}, {status:'ambiguous'}, {status:'background'}, {status:'noBounds'},
    {status:'found',layout:{...layout,x:-32000,y:-32000}}, {status:'found',layout:{...layout,width:0}}]) {
    const saved = structuredClone(item);
    const runner = appRunner(async () => result);
    assert.doesNotMatch(await runner.run(saved, 'capture', check), /saved/i);
    assert.deepEqual(saved, item);
  }
});

test('Windows launcher only accepts an exact LIVE Center caption', { skip: process.platform !== 'win32' }, async () => {
  const { readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const script = readFileSync(new URL('../desktop/workspace-windows.ps1',import.meta.url),'utf8');
  // Compile the real predicate without running window discovery or control.
  const code = script.slice(script.indexOf('Add-Type'),script.indexOf('$r = $q.bounds')) + `
    'LIVE Center - Google Chrome','TikTok LIVE Center','TikTok LIVE Center - Google Chrome',
    'Dashboard - Google Chrome','LIVE Center notes - Google Chrome','Google Chrome','TikTok - Google Chrome' |
      ForEach-Object { [WorkspaceWindows]::MatchesCenterTitle($_) }
  `;
  const result = execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from("$ProgressPreference='SilentlyContinue'\n$ErrorActionPreference='Stop'\n"+code,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true});
  assert.deepEqual(result.trim().split(/\s+/),['True','True','True','False','False','False','False']);
});
