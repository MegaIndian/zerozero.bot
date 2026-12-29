import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeProfile, baseDir, profileDir, setActive } from '../src/profiles.ts';
import { flushCommands, handleChat, listCommands, reloadCommands, upsertCommand } from '../src/commands.ts';
import { flushTimers, postNow, listTimers, noteChat, reloadTimers, upsertTimer } from '../src/timers.ts';
import type { ChatMessage } from '../src/types.ts';

const line: ChatMessage = {
  type: 'chat', platform: 'youtube', kind: 'message', user: 'viewer', id: 'example',
  badges: [], parts: [{ type: 'text', text: '!hello' }], time: Date.now(),
};

test('loaded timers count chat and elapsed time after switching back midstream', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  await upsertTimer({ message: 'Welcome', intervalMinutes: 1, minChatLines: 1 });
  setActive('test');
  await reloadTimers();
  assert.deepEqual(listTimers(), []);
  setActive('stream');
  await reloadTimers();
  noteChat(line);
  t.mock.timers.tick(60000);
  assert.equal(listTimers()[0].linesSince, 1);
  assert.equal(listTimers()[0].nextInSeconds, 0);
});

test('switching before the delayed save keeps command counts in the original profile', async () => {
  await reloadCommands();
  await upsertCommand({ trigger: '!hello', response: 'Hi', cooldownSeconds: 0 });
  handleChat(line);
  assert.equal(listCommands()[0].uses, 1);
  setActive('test');
  await reloadCommands();
  assert.deepEqual(listCommands(), []);
  assert.equal(existsSync(join(profileDir('test'), 'commands.json')), false);
  await upsertCommand({ trigger: '!other', response: 'Other' });
  setActive('stream');
  await reloadCommands();
  assert.equal(listCommands()[0].uses, 1);
  assert.equal(listCommands()[0].trigger, '!hello');
  setActive('test');
  await reloadCommands();
  assert.equal(listCommands()[0].trigger, '!other');
  assert.equal(listCommands()[0].uses, 0);
});

test('a failed registry write leaves the active profile unchanged for retry', () => {
  const before = activeProfile().id;
  const next = before === 'stream' ? 'test' : 'stream';
  const file = join(baseDir(), 'profiles.json');
  setActive(before);
  renameSync(file, file + '.original');
  mkdirSync(file);
  try {
    assert.throws(() => setActive(next));
    assert.equal(activeProfile().id, before);
  } finally {
    rmdirSync(file);
    renameSync(file + '.original', file);
  }
  setActive(next);
  assert.equal(activeProfile().id, next);
});

test('a failed usage flush is retried before leaving the profile', async () => {
  setActive('stream');
  await reloadCommands();
  await upsertCommand({ trigger: '!retry', response: 'Hi' });
  handleChat({ ...line, parts: [{ type: 'text', text: '!retry' }] });
  const file = join(profileDir('stream'), 'commands.json');
  renameSync(file, file + '.original');
  mkdirSync(file);
  try {
    await assert.rejects(flushCommands());
  } finally {
    rmdirSync(file);
    renameSync(file + '.original', file);
  }
  await flushCommands();
  await reloadCommands();
  assert.equal(listCommands().find((c) => c.trigger === '!retry')?.uses, 1);
});

test('an in-flight post keeps the timer attached until its count is saved', async () => {
  setActive('stream');
  await reloadTimers();
  const timer = await upsertTimer({ message: 'Still sending' });
  const delivery = Promise.withResolvers<void>();
  const pending = postNow(timer.id, () => delivery.promise);
  await assert.rejects(flushTimers(), /still sending/);
  delivery.resolve();
  await pending;
  await flushTimers();
  setActive('test');
  await reloadTimers();
  assert.equal(listTimers().some((t) => t.id === timer.id), false);
  setActive('stream');
  await reloadTimers();
  assert.equal(listTimers().find((t) => t.id === timer.id)?.posts, 1);
});
