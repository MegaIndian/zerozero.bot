import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function stage(search: string) {
  const calls: (number | string)[] = [];
  let receive!: (e: {data: string}) => void;
  runInNewContext(readFileSync('public/stage.js', 'utf8'), {
    URLSearchParams, location: { search }, clearTimeout, setInterval() {},
    Date: { now: () => 5000 },
    document: {
      createElement: () => ({}),
      getElementById: () => ({ append() {}, querySelector: () => ({}) }),
    },
    EventSource: class { set onmessage(fn: typeof receive) { receive = fn; } },
    stageExplosion: { play: (v: number) => calls.push(v), stop: () => calls.push('stop') },
  });
  return { calls, send: (type = 'explosion', time = 5000) => receive({ data: JSON.stringify({ type, time }) }) };
}

test('full stage plays fresh presses immediately and silently by default', () => {
  const { calls, send } = stage('');
  send('explosion', 4000);
  send('explosion', 6000);
  send();
  send();
  send('clear-alerts');
  assert.deepEqual(calls, [0, 0, 'stop']);
});

test('isolated explosion stage ignores ordinary stage content and respects boom volume', () => {
  const { calls, send } = stage('?only=explosion&boom=30');
  send('setup');
  send('alert');
  send('mic');
  send();
  send('clear-alerts');
  assert.deepEqual(calls, [30, 'stop']);
});

test('filtered stage sources never duplicate an explosion', () => {
  for (const search of ['?only=message', '?only=text', '?only=alerts', '?box=score']) {
    const { calls, send } = stage(search);
    send();
    assert.deepEqual(calls, []);
  }
});
