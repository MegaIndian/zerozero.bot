import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { chatRate, loadFeatureChoices, setChatRate, setFeature } from '../src/settings.ts';
import { setActive } from '../src/profiles.ts';

function simulation() {
  let time = 0;
  let alarm: { due: number; fn: () => void } | undefined;
  const create = runInNewContext(readFileSync('public/chat-pace.js', 'utf8') + '\ncreateChatPace', {
    setTimeout(fn: () => void, ms: number) { alarm = { due: time + ms, fn }; },
    clearTimeout() { alarm = undefined; },
  });
  const shown: number[] = [];
  const pace = create((rows: { id: number }[]) => shown.push(...rows.map(row => row.id)), () => time);
  function tick(to: number) {
    while (alarm && alarm.due <= to) {
      const { due, fn } = alarm;
      alarm = undefined;
      time = due;
      fn();
    }
    time = to;
  }
  return { shown, pace, tick };
}

test('quiet chat is instant, bursts respect the chosen pace, switching off releases pending rows once', () => {
  const { pace, shown, tick } = simulation();
  pace.setRate(120);
  pace.add({ id: 1 });
  pace.add({ id: 2 });
  tick(499);
  assert.deepEqual(shown, [1]);
  tick(500);
  assert.deepEqual(shown, [1, 2]);
  tick(4000);
  pace.add({ id: 3 });
  assert.deepEqual(shown, [1, 2, 3]);
  pace.add({ id: 4 });
  pace.setRate(0);
  pace.add({ id: 5 });
  tick(9000);
  assert.deepEqual(shown, [1, 2, 3, 4, 5]);
});

test('a flood catches up in order within two seconds', () => {
  const { pace, shown, tick } = simulation();
  pace.setRate(30);
  const ids = Array.from({ length: 200 }, (_, id) => id);
  for (const id of ids) pace.add({ id });
  tick(1000);
  assert.ok(shown.length > 1 && shown.length < 200);
  tick(2000);
  assert.deepEqual(shown, ids);
});

test('pace is saved with its profile and survives toggling a feature', async () => {
  setActive('test');
  await setChatRate(90);
  await setFeature('chatPace', true);
  await assert.rejects(setChatRate(-1));
  setActive('stream');
  await loadFeatureChoices();
  assert.equal(chatRate, 60);
  setActive('test');
  await loadFeatureChoices();
  assert.equal(chatRate, 90);
});
