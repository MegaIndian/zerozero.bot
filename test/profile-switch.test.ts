import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { profileDir, setActive } from '../src/profiles.ts';
import { handleChat, listCommands, reloadCommands, upsertCommand } from '../src/commands.ts';
import { listTimers, noteChat, reloadTimers, upsertTimer } from '../src/timers.ts';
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
