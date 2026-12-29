import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('only the local main frame can suspend throttling and navigation resets it', () => {
  const code = read('desktop/main.mjs');
  const BASE = 'http://127.0.0.1:4777';
  const mainFrame = { url: BASE + '/' };
  const changes: boolean[] = [];
  const contents = Object.assign(new EventEmitter(), {
    mainFrame, ipc: Object.assign(new EventEmitter(), { handle() {} }),
    setBackgroundThrottling: (value: boolean) => changes.push(value),
  });
  runInNewContext(code.slice(code.indexOf('function isOurs('), code.indexOf('function showWindow(')) +
    'watchVoice(contents)', { BASE, URL, contents });
  const send = (active: unknown, senderFrame = mainFrame) => contents.ipc.emit('voice:active', { senderFrame }, active);
  contents.emit('did-navigate');
  send(false);
  send(true, { ...mainFrame });
  send('true');
  mainFrame.url = 'https://example.invalid/';
  send(true);
  assert.deepEqual(changes, []);
  mainFrame.url = BASE + '/';
  send(true);
  send(true);
  send(false);
  send(true);
  contents.emit('did-navigate');
  assert.deepEqual(changes, [false, true, false, true]);
});

test('late microphone cleanup cannot throttle a newer listening session', () => {
  const code = read('public/voice.js');
  const changes: boolean[] = [];
  const mic = runInNewContext(code.slice(code.indexOf('let cur = null;'), code.indexOf('function needClick()')) +
    '({ cleanup, stop, isRunning, own: session => { cur = session; } })', {
    clearInterval, window: { zzbDesktop: { setVoiceActive: (value: boolean) => changes.push(value) } },
    $: () => ({ style: {} }),
  });
  const stale = {};
  mic.own(stale);
  mic.stop();
  mic.own({});
  mic.cleanup(stale);
  assert.equal(mic.isRunning(), true);
  assert.deepEqual(changes, [false]);
  mic.stop();
  assert.equal(mic.isRunning(), false);
  assert.deepEqual(changes, [false, false]);
});
