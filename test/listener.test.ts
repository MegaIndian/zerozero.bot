import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { registerHooks } from 'node:module';
import { createServer, type ServerResponse } from 'node:http';
import type { ChildProcess } from 'node:child_process';
import { superviseListener } from '../src/listener-supervisor.ts';

function fakeChild() {
  return Object.assign(new EventEmitter(), {
    killed: false,
    kill() { this.killed = true; return true; },
  }) as unknown as ChildProcess;
}

test('listener faults back off, never overlap, and shutdown cancels pending retries', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 });
  const kids: ChildProcess[] = [];
  const stop = superviseListener(() => {
    const child = fakeChild();
    kids.push(child);
    return child;
  });
  kids[0].emit('error', new Error('synthetic'));
  t.mock.timers.tick(6000);
  assert.equal(kids.length, 1);
  kids[0].emit('close', 1);
  t.mock.timers.tick(5000);
  assert.equal(kids.length, 2);
  kids[1].emit('close', 1);
  t.mock.timers.tick(9999);
  assert.equal(kids.length, 2);
  t.mock.timers.tick(1);
  assert.equal(kids.length, 3);
  kids[2].emit('close', 1);
  stop();
  t.mock.timers.tick(60000);
  assert.equal(kids.length, 3);
});

test('clean quit, duplicate lock and explicit stop never restart the listener', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const code of [0, 2, null]) {
    const child = fakeChild();
    let launches = 0;
    const stop = superviseListener(() => { launches++; return child; });
    if (code === null) stop();
    assert.equal(child.killed, code === null);
    child.emit('close', code);
    t.mock.timers.tick(60000);
    assert.equal(launches, 1);
  }
});

test('expired permission destroys the renderer and only a fresh authorized frame can reopen it', async t => {
  // Real loopback stream, fake Electron. No renderer or microphone is ever opened.
  const windows: FakeWindow[] = [];
  const exits: number[] = [];
  let check: Function, request: Function;
  class FakeWindow {
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler() {}, isLoading: () => false, send() {},
      getURL: () => 'http://127.0.0.1:' + process.env.PORT + '/stream-listener.html',
    });
    constructor() { windows.push(this); }
    async loadURL() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const app = Object.assign(new EventEmitter(), {
    getPath: () => process.env.ZEROZERO_BOT_DATA, setPath() {},
    commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true,
    whenReady: async () => {}, exit: (code: number) => exits.push(code),
  });
  const session = { defaultSession: {
    setPermissionCheckHandler(fn: Function) { check = fn; },
    setPermissionRequestHandler(fn: Function) { request = fn; },
  } };
  const globals = globalThis as any;
  globals.fakeVoiceElectron = { app, BrowserWindow: FakeWindow, session, ipcMain: { handle() {} } };
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name !== 'electron') return next(name, context);
      return { shortCircuit: true, url: 'data:text/javascript,export const {app,BrowserWindow,session,ipcMain}=globalThis.fakeVoiceElectron' };
    },
  });
  const connected = Promise.withResolvers<ServerResponse>();
  const server = createServer((_req, res) => connected.resolve(res));
  t.after(() => {
    hooks.deregister();
    delete globals.fakeVoiceElectron;
    server.closeAllConnections();
    server.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  process.env.PORT = String(address.port);
  process.env.ZZB_LISTENER_KEY = 'synthetic';
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10000 });
  await import('../desktop/stream-listener.mjs');
  const res = await connected.promise;
  async function frame(on: boolean, offset = 0, key = 'synthetic') {
    res.write(JSON.stringify({ key, on, at: Date.now() + offset }) + '\n');
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  await frame(true);
  const wc = windows[0].webContents;
  assert.ok(check!(wc, 'media', '', { mediaType: 'audio' }));
  assert.equal(check!(wc, 'media', '', { mediaType: 'video' }), false);
  request!(wc, 'media', (ok: boolean) => assert.equal(ok, false), { mediaTypes: ['audio', 'video'] });
  t.mock.timers.tick(1200);
  assert.equal(windows[0].destroyed, true);
  assert.equal(check!(wc, 'media', '', { mediaType: 'audio' }), false);
  await frame(true, -1200);
  await frame(true, 1);
  await frame(false);
  assert.equal(windows.length, 1);
  await frame(true);
  await frame(true);
  assert.equal(windows.length, 2);
  windows[0].webContents.emit('render-process-gone');
  assert.deepEqual(exits, []);
  await frame(false);
  assert.equal(windows[1].destroyed, true);
  await frame(true);
  await frame(true, 0, 'wrong');
  assert.equal(windows[2].destroyed, true);
  assert.deepEqual(exits, [1]);
});
