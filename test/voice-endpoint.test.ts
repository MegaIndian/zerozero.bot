import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// Run Voice's real frame collector and stream event handlers without a browser or microphone.
function fixture() {
  const code = readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8');
  const events = new EventTarget();
  const changes: { stage: string; number: number; reuse: boolean }[] = [];
  const start = code.indexOf('function chunker(');
  const feed = runInNewContext(
    code.slice(code.indexOf('let challengeRunning'), code.indexOf('const mic = (()')) +
    code.slice(start, code.indexOf('\n    }', start) + 6) +
    code.slice(code.indexOf("window.addEventListener('zzb-disconnected'"), code.lastIndexOf('})();')) +
    '\nchunker(16000, report)',
    {
      window: events, $: () => ({ style: {} }), render() {},
      report(_audio: Float32Array, stage: string, _at: number, number: number, reuse: boolean) {
        changes.push({ stage, number, reuse });
      },
    },
  );
  function frames(count: number, speaking = false) {
    // The worklet sends 128 samples per quantum, so the 100 ms gate fills in 13 quanta.
    for (let n = 0; n < count * 13; n++) feed(new Float32Array(128).fill(speaking ? 0.1 : 0));
  }
  const emit = (detail: object) => events.dispatchEvent(new CustomEvent('zzb-event', { detail }));
  return {
    frames, changes, emit, disconnect: () => events.dispatchEvent(new Event('zzb-disconnected')),
    challenge: (running: unknown) => emit({ type: 'forbidden-state', running }),
    finals: () => changes.filter(c => c.stage === 'final'),
  };
}

test('only a live challenge shortens a short sentence by one quiet frame', () => {
  for (const live of [true, false, 'true', undefined]) {
    const f = fixture();
    if (live !== undefined) f.challenge(live);
    f.frames(2, true);
    f.frames(3);
    assert.deepEqual(f.changes.map(c => c.stage), ['pause']);
    f.frames(1);
    assert.equal(f.finals().length, live === true ? 1 : 0);
    f.frames(4);
    assert.deepEqual(f.finals(), [{ stage: 'final', number: 1, reuse: true }]);
  }
});

test('one to three quiet frames between words never finalize the sentence early', () => {
  for (const gap of [1, 2, 3]) {
    const f = fixture();
    f.challenge(true);
    f.frames(3, true);
    f.frames(gap);
    f.frames(3, true);
    f.frames(3);
    assert.equal(f.finals().length, 0);
    f.frames(4);
    assert.equal(f.finals().length, 1);
    assert.ok(f.changes.every(c => c.number === 1));
  }
});

test('starting mid-sentence or losing challenge state uses normal timing', () => {
  for (const edge of ['start', 'stop', 'disconnect', 'profile', 'mic off']) {
    const f = fixture();
    if (edge !== 'start') f.challenge(true);
    f.frames(2, true);
    if (edge === 'disconnect') f.disconnect();
    else if (edge === 'profile') f.emit({ type: 'profile' });
    else if (edge === 'mic off') f.emit({ type: 'voice', listening: false });
    else f.challenge(edge === 'start');
    f.frames(4);
    assert.equal(f.finals().length, 0, edge);
    f.frames(1);
    assert.equal(f.finals().length, 1, edge);
  }
});

test('challenge timing keeps noise suppression and long-sentence breaks', () => {
  const f = fixture();
  f.challenge(true);
  f.frames(1, true);
  f.frames(6);
  assert.deepEqual(f.changes, []);
  f.frames(41, true);
  f.frames(1);
  assert.equal(f.finals().length, 0);
  f.frames(1);
  assert.equal(f.finals().length, 1);
});
