import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('Voice loads a same-origin worklet and forwards the first microphone channel', () => {
  const read = (path: string) => readFileSync(new URL('../public' + path, import.meta.url), 'utf8');
  const voice = read('/voice.js');
  const path = voice.match(/audioWorklet\.addModule\(['"](\/[\w.-]+\.js)['"]\)/)?.[1];
  assert.ok(path, 'The page script policy requires a local worklet file');

  const blocks: Float32Array[] = [];
  type Tap = { process(inputs: Float32Array[][]): boolean };
  let tap: Tap | undefined;
  runInNewContext(read(path), {
    AudioWorkletProcessor: class {
      port = { postMessage: (samples: Float32Array) => blocks.push(samples) };
    },
    registerProcessor(name: string, Processor: new () => Tap) {
      assert.equal(name, 'zzb-tap');
      tap = new Processor();
    },
  });

  assert.ok(tap);
  assert.equal(tap.process([[]]), true);
  const channel = new Float32Array([0.25, -0.5]);
  assert.equal(tap.process([[channel, new Float32Array(2)]]), true);
  channel.fill(0);
  assert.deepEqual(blocks, [new Float32Array([0.25, -0.5])]);
});
