import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  cleanCommand, flushCommands, handleChat, initCommands, listCommands, setCounterHook,
  setPluginCommands, upsertCommand, type Command, type CommandEvent,
} from '../src/commands.ts';
import { profileDataDir } from '../src/settings.ts';
import type { ChatMessage } from '../src/types.ts';

let last: CommandEvent | undefined;
let plugins: Command[] = [];
await initCommands(event => {
  if (event.type === 'command') last = event as CommandEvent;
}, () => 'test_channel');
setPluginCommands(() => plugins);
const file = join(profileDataDir(), 'commands.json');

function say(text: string, overrides: Partial<ChatMessage> = {}): CommandEvent | undefined {
  last = undefined;
  handleChat({
    type: 'chat', kind: 'message', platform: 'youtube', user: 'viewer', id: 'example',
    badges: [], parts: [{ type: 'text', text }], time: Date.now(), ...overrides,
  });
  return last;
}

test('plugins use normal chat rules and never save usage to the native list', async () => {
  const command = cleanCommand({
    trigger: '!wave', aliases: ['!hi'], permission: 'subs', response: '{user} waves at {target} #{count}',
    cooldownSeconds: 60, platforms: ['youtube'],
  });
  plugins = [command];
  assert.equal(say('!wave')?.result, 'not-allowed');
  assert.equal(say('!wave', { platform: 'twitch' }), undefined);
  assert.equal(say('!HI @friend', { badges: ['Member'] })?.reply, 'viewer waves at friend #1');
  assert.equal(say('!wave', { badges: ['Member'] })?.result, 'cooldown');
  assert.equal(say('!wave', { badges: ['Mod'] })?.reply, 'viewer waves at viewer #2');
  assert.equal(say('!wave', { badges: ['Mod'], otherChannel: true }), undefined);
  plugins = [];
  assert.equal(say('!wave', { badges: ['Mod'] }), undefined);
  await flushCommands();
  assert.deepEqual(listCommands(), []);
  assert.equal(existsSync(file), false);
});

test('plugin replies use the same disconnected Twitch account check as native commands', () => {
  plugins = [cleanCommand({ trigger: '!hello', response: 'Hello {user}!' })];
  const event = say('!hello', { platform: 'twitch' });
  assert.equal(event?.result, 'not-connected');
  assert.equal(event?.reply, 'Hello viewer!');
});

test('native commands and counters keep their words, including disabled aliases', async () => {
  const plugin = cleanCommand({ trigger: '!test', aliases: ['!score', '!off', '!mute'], response: 'plugin' });
  plugins = [plugin];
  await upsertCommand({ trigger: '!native', aliases: ['!test'], response: 'native' });
  await upsertCommand({ trigger: '!mute', response: 'disabled', enabled: false });
  setCounterHook({
    values: () => ({}),
    run: (_, [word]) => word === '!score' ? { trigger: word, result: 'reply', detail: '', template: 'counter' } : null,
    using: words => words.includes('!off') ? 'disabled' : undefined,
  });
  assert.equal(say('!test')?.reply, 'native');
  assert.equal(say('!score')?.reply, 'counter');
  assert.equal(say('!off'), undefined);
  assert.equal(say('!mute'), undefined);
  assert.equal(plugin.uses, 0);
  await flushCommands();
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).commands, listCommands());
  assert.equal(listCommands().length, 2);
});
