// Real loopback HTTP and SSE on an isolated Test profile. No desktop or microphone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test('profile isolation, local access and live-only, text-free forbidden events', { timeout: 30000 }, async t => {
  const portPick = createServer().listen(0, '127.0.0.1');
  await once(portPick, 'listening');
  const addr = portPick.address();
  assert(addr && typeof addr === 'object');
  const base = 'http://127.0.0.1:' + addr.port;
  await new Promise<void>(resolve => portPick.close(() => resolve()));
  const dir = mkdtempSync(join(tmpdir(), 'zzb-forbidden-api-'));
  const child = spawn(process.execPath, ['src/server.ts', '--no-open', '--profile', 'test'], {
    env: { ...process.env, PORT: String(addr.port), ZEROZERO_BOT_DATA: dir,
      ZZB_SECRET_SERVICE: 'ZeroZeroBotTest-' + process.pid, ZZB_BETA: '0' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const disconnect: (() => Promise<void>)[] = [];
  t.after(async () => {
    await Promise.allSettled(disconnect.map(close => close()));
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  for (let i = 0; i < 200 && !output.includes('zerozero.bot is running: ' + base); i++) {
    assert.equal(child.exitCode, null, 'The isolated server exited.');
    await delay(50);
  }
  assert(output.includes('zerozero.bot is running: ' + base));

  const api = '/api/forbidden', overlay = api + '/overlay';
  async function request(path: string, body?: object, status = 200, origin = base) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, path);
    return response.json();
  }
  async function stream() {
    const response = await fetch(base + '/events', { signal: AbortSignal.timeout(12000) });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    disconnect.push(() => reader.cancel());
    const decode = new TextDecoder();
    let buffer = '';
    return async (until: string) => {
      const received: any[] = [];
      while (true) {
        const index = buffer.indexOf('\n\n');
        if (index < 0) {
          const chunk = await reader.read();
          assert(!chunk.done, 'The event stream closed.');
          buffer += decode.decode(chunk.value, { stream: true });
          continue;
        }
        const data = buffer.slice(0, index).split('\n').find(line => line.startsWith('data: '));
        buffer = buffer.slice(index + 2);
        if (!data) continue;
        const event = JSON.parse(data.slice(6));
        received.push(event);
        if (event.type === until) return received;
      }
    };
  }
  const start = { action: 'start' };
  const list = ['sunset valley | surprise', 'morning light | surprise'];
  const state = (running: boolean) => ({ type: 'forbidden-state', running });
  const live = await stream();
  const initial = await live('chat-live');
  assert.equal(initial[0].type, 'profile');
  assert.deepEqual(initial[1], state(false));
  assert.deepEqual((await request(api)).list, []);
  await request(overlay, undefined, 403, 'https://example.invalid');
  await request(api, start, 403, 'https://example.invalid');
  await request(overlay, start, 405);
  await request(api, { action: 'save', profile: 'stream', list, intervalSeconds: 60 }, 409);
  const full = Array.from({ length: 5000 }, (_, i) => ('sample ' + i).padEnd(120, '"') + ' | demo');
  assert.equal((await request(api, { action: 'save', list: full, intervalSeconds: 5 })).count, 5000);
  await request(api, { action: 'save', list, intervalSeconds: 60 });
  await request(api, start, 400);
  await request('/api/voice/settings', { on: true });
  await request(api, start, 400);
  const mic = (body: object) => request('/api/voice/heard', { clientId: 'testmic', ...body });
  await mic({});
  const triggers = '/api/voice/triggers';
  await request('/api/voice/actions/switch', { on: true });
  const { plan, revision } = await request(triggers + '?edit');
  plan.lists = [{ id: 'pool', name: 'Seeds', entries: ['red', 'green', 'blue', 'white', 'gold'] }];
  plan.challenge.pool = 'pool';
  await request(triggers, { op: 'save', plan, revision });
  const control = async (op: string, status = 200) =>
    request(triggers, { op, revision: (await request(triggers)).revision }, status);
  const playing = await request(api, start);
  assert.equal('list' in playing || 'word' in playing || 'trigger' in playing, false);
  assert.deepEqual((await live('forbidden-state')).at(-1), state(true));
  assert.match((await control('start', 400)).error, /Stop Forbidden words/);
  const view = await request(overlay);
  assert(list.some(entry => entry === view.word + ' | ' + view.trigger));
  await delay(5);
  const final = { sentence: 10, text: view.word, stage: 'final', spokenAt: Date.now() };
  await mic({ ...final, spokenAt: undefined });
  await mic({ ...final, spokenAt: Date.now() + 10000 });
  await mic({ ...final, tts: true });
  await mic({ ...final, replay: true });
  await mic({ ...final, stage: 'talking' });
  await mic({ ...final, stage: 'pause' });
  assert.equal((await request(api)).hits, 0);
  await mic(final);
  const sent = await live('forbidden-hit');
  const line = sent.findLast(event => event.type === 'voice-line');
  assert.equal(line.stage, 'final');
  assert.equal(line.sentence, 'testmic:10');
  assert.equal(line.text, final.text);
  assert.equal(line.t, final.spokenAt);
  assert.deepEqual(sent.at(-1), { type: 'forbidden-hit', sentence: line.sentence, t: line.t, trigger: 'surprise' });
  await mic(final);
  assert.equal((await request(api)).hits, 1);
  assert.notEqual((await request(overlay)).word, view.word);
  const reconnect = await stream();
  const snapshot = await reconnect('chat-live');
  assert.deepEqual(snapshot[1], state(true));
  assert.equal(snapshot.some(event => event.type === 'forbidden-hit'), false);
  await mic({ bye: true });
  assert.deepEqual((await live('forbidden-state')).at(-1), state(false));
  await mic({});
  assert.equal((await request(api)).running, false);
  await request(api, start);
  await request('/api/profiles/feature', { feature: 'forbidden', on: false });
  await request(overlay, undefined, 404);
  await request('/api/profiles/feature', { feature: 'forbidden', on: true });
  assert.equal((await request(api)).running, false);
  await request(api, start);
  await request('/api/voice/settings', { on: false });
  assert.equal((await request(api)).running, false);
  await request('/api/voice/settings', { on: true });
  await mic({});
  await control('start');
  assert.match((await request(api, start, 400)).error, /Voice triggers/);
  assert.equal((await request(api)).running, false);
  await control('end');
  await request(api, start);
  await request('/api/profiles/switch', { id: 'stream' });
  await request(api, undefined, 404);
  await request('/api/profiles/feature', { feature: 'forbidden', on: true });
  assert.deepEqual((await request(api)).list, []);
  await request('/api/profiles/switch', { id: 'test' });
  const restored = await request(api);
  assert.deepEqual(restored.list, list);
  assert.equal(restored.running, false);
  assert.equal((await request(overlay)).word, '');
  assert(!output.includes('sunset valley') && !output.includes('morning light'));
});
