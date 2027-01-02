import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { convertExport, maxBytes, review } from '../public/migration.js';
import { saveSelection } from '../public/setup-wizard.js';
import { validateAutomation } from '../src/automations.ts';
import { cleanCommand } from '../src/commands.ts';

// Reduced native shapes with synthetic values. See docs/migration.md for example exports.
const native = (value: unknown) => Buffer.concat([Buffer.from('SBAE'), gzipSync(JSON.stringify(value))]).toString('base64');
const command = { id: 'c1', command: '!Rules', sources: [0], permittedUsers: [], permittedGroups: [],
  mode: 0, location: 0, grantType: 0, globalCooldown: 15, userCooldown: 0 };
const action = { name: 'Chat rules', triggers: [{ commandId: 'c1', type: 401, enabled: true }],
  actions: [{ type: 10, enabled: true, preferredAccount: 0, text: 'Keep it friendly!' }] };
const button = { button_id: 'b1', text: 'Break', release_list: [], switch_deck: '', triggers: [],
  command_list: [{ cmd: 4, b0: 'Editor note' }, { cmd: 148, ms: 0, dis: false, b0: 'Back in five!', b1: '' }] };
const chat = { ...button, triggers: [{ trg: 0, message: '!break', case_sensitive: false, moderator: false }] };
const deck = (...buttons: unknown[]) => JSON.stringify({ deck_data: JSON.stringify({ sammi_version: '2025.2.0', button_list: buttons }) });

test('native Streamer.bot export links command ID to one Twitch message and accounts for other entries', async () => {
  const input = { version: 3, importVersion: 2, data: { commands: [command, { id: 'orphan' }],
    actions: [action, { ...action, actions: [...action.actions, { type: 99999, byteCode: 'ignored' }] }],
    timers: [{ name: 'Schedule' }], queues: [] } };
  const result = await convertExport(native(input));
  assert.deepEqual(result, await convertExport(JSON.stringify(input)));
  assert.equal(result.source, 'Streamer.bot');
  assert.equal(result.rows.length, 4);
  const saved = cleanCommand(result.rows[0].command);
  assert.equal(saved.enabled, false);
  assert.equal(saved.trigger, '!rules');
  assert.equal(saved.response, 'Keep it friendly!');
  assert.equal(saved.cooldownSeconds, 15);
  assert.deepEqual(saved.platforms, ['twitch']);
  assert.ok(result.rows.slice(1).every(r => r.reason));
  assert.ok(!JSON.stringify(result).includes('byteCode'));
});

test('SAMMI nested deck, raw deck and single button use the same safe mapping', async () => {
  const result = await convertExport(deck(button, chat));
  assert.equal(result.source, 'SAMMI');
  assert.deepEqual(result, await convertExport(JSON.stringify({ button_list: [button, chat] })));
  assert.deepEqual(result.rows[0], (await convertExport(JSON.stringify(button))).rows[0]);
  assert.deepEqual(result.rows[1], (await convertExport(JSON.stringify({ button_data: JSON.stringify(chat) }))).rows[0]);
  const draft = validateAutomation(result.rows[0].draft);
  assert.equal(draft.trigger.type, 'manual');
  assert.deepEqual(draft.steps, [{ type: 'draft', text: 'Back in five!' }]);
  assert.equal(result.rows[1].command.enabled, false);
  assert.equal(result.rows[1].command.trigger, '!break');
});

test('skip unsafe or ambiguous conversions as a whole', async () => {
  for (const change of [{ permittedGroups: ['mods'] }, { sources: [1] }, { command: '!foo !bar' }, { caseSensitive: true }]) {
    const result = await convertExport(native({ data: { commands: [{ ...command, ...change }], actions: [action] } }));
    assert.ok(result.rows.every(row => row.reason));
  }
  const { rows } = await convertExport(deck(null, { ...chat, release_list: [{}] },
    { ...chat, triggers: [{ ...chat.triggers[0], moderator: true }] },
    { ...chat, command_list: [...chat.command_list, { cmd: 999 }] },
    ...['/ban viewer', 'Hi /$user$/', 'Hi %user%', '{random:a|b}', 'x'.repeat(501)].map(b0 =>
      ({ ...chat, command_list: [{ cmd: 148, b0 }] }))));
  assert.ok(rows.every(r => r.reason && !r.command && !r.draft));
});

test('reject bad headers, corrupt data, oversize gzip and oversized lists', async () => {
  for (const input of ['', 'U0JBRQ==', 'U0JB!', '{}', '{"deck_data":"bad"}', 'not JSON'])
    await assert.rejects(convertExport(input), /Choose a Streamer/);
  await assert.rejects(convertExport(native('x'.repeat(maxBytes))), /smaller/);
  await assert.rejects(convertExport(deck(...Array(501).fill(button))), /smaller/);
});

test('review checks aliases, counters, plugins, repeated selections, existing drafts and feature gates', async () => {
  const { rows } = await convertExport(deck(chat, button, chat, button));
  const empty = { actions: [], commands: [] };
  assert.deepEqual(review(rows, empty).map(r => !!r.conflict), [false, false, true, true]);
  const used = { trigger: '!other', aliases: ['!break'] };
  for (const current of [{ commands: [used] }, { counters: [used] }, { plugins: [{ manifest: { command: { trigger: '!break' } } }] }])
    assert.ok(review(rows, { ...empty, ...current, actions: [{ name: 'BREAK' }] }).every(r => r.conflict));
  assert.ok(review(rows, { ...empty, actions: [{ name: 'Other', trigger: { type: 'command', value: '!BREAK' } }] })[0].conflict);
  assert.ok(review(rows, {}).every(r => r.reason));
});

test('save sends one profile-bound selection and reports an uncertain response', async t => {
  const { rows } = await convertExport(deck(chat, button));
  const writes: any[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/api/migration');
    writes.push(JSON.parse(String(options.body)));
    throw new TypeError('offline');
  });
  await assert.rejects(saveSelection('test', rows, 'v1'), /preview again/i);
  assert.deepEqual(writes, [{ profile: 'test', rows, revision: 'v1' }]);
});

test('automation capacity counts entries even if their names match', async () => {
  const { rows } = await convertExport(deck(button));
  assert.match(review(rows, { actions: Array(50).fill({ name: 'Other' }) })[0].reason, /50/);
});
