import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { gpuProbe } from '../desktop/gpu-metrics.mjs';

const metrics = () => [{ pid: 42 }, { pid: 5 }, { pid: 42 }, { pid: -1 }, { pid: 'injected' }];
const row = (pid: number, value: unknown, engine = 0) => ({
  Name: `pid_${pid}_luid_0x00000000_0x00000001_phys_0_eng_${engine}_engtype_3D`,
  UtilizationPercentage: value,
});

test('GPU request limits counters to app processes and reports the busiest combined engine', async () => {
  let calls = 0, args: string[] = [];
  const sample = gpuProbe(metrics, (_exe: string, command: string[], options: any, done: Function) => {
    calls++;
    args = command;
    done(null, JSON.stringify([row(42, 20), row(5, 30), row(42, 45, 1), row(420, 90)]));
  });
  assert.equal(calls, 0);
  assert.deepEqual(await Promise.all([sample(), sample()]), [50, 50]);
  assert.equal(calls, 1);
  assert.ok(args.at(-1)?.includes(`-Filter "Name LIKE 'pid[_]42[_]%' OR Name LIKE 'pid[_]5[_]%'" `));
  assert.equal(await sample(), 50);
  assert.equal(calls, 2);
});

test('GPU counters distinguish valid idle, unavailable and invalid readings', async () => {
  const probe = (text: string) => gpuProbe(metrics, (_exe: string, _args: string[], _opts: any, done: Function) => done(null, text))();
  assert.equal(await probe(JSON.stringify(row(42, 0))), 0);
  for (const text of ['', '[]', 'invalid', JSON.stringify(row(99, 30)), JSON.stringify(row(42, null)), JSON.stringify(row(5, 150))]) {
    assert.equal(await probe(text), null);
  }
  assert.equal(await gpuProbe(() => { throw new Error('No metrics'); })(), null);
});

test('an unresponsive helper exits before the failed probe resolves', { timeout: 7000 }, async () => {
  let pid: number | undefined;
  const probe = gpuProbe(metrics, (_exe: string, _args: string[], options: any, done: any) => {
    if (options.windowsHide && options.timeout > 0 && options.timeout <= 4000) {
      pid = execFile(process.execPath, ['-e', 'setInterval(() => {}, 5000)'], { ...options, timeout: 250 }, done).pid;
    } else done(new Error('Missing subprocess limits'));
  });
  assert.equal(await probe(), null);
  assert.ok(pid);
  assert.throws(() => process.kill(pid!, 0), { code: 'ESRCH' });
});
