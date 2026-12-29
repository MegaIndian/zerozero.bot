import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { pluginStore, validateManifest } from '../src/plugins.ts';
import { dataDir } from '../src/settings.ts';

const example = {
  version: 1 as const, name: 'Questions', match: { contains: '?' },
  style: { accent: '#12ab34', label: 'Question' },
  widget: { title: 'Questions', metric: 'matches' as const },
  command: { trigger: '!help', response: 'Hello {user}' },
};

test('plugins start disabled, activate per profile and survive reloads', () => {
  const dir = join(dataDir(), 'plugin-life');
  const store = pluginStore(dir, 'first');
  const start = store.state();
  const saved = store.update({ ...start, action: 'save', manifest: example, enabled: true });
  assert.equal(saved.plugins[0].enabled, false);
  assert.deepEqual(store.commands(), []);
  const id = saved.plugins[0].id;
  assert.throws(() => store.update({ ...start, action: 'toggle', id, enabled: true }), /refresh/);
  assert.throws(() => store.update({ ...saved, profile: 'second', action: 'toggle', id, enabled: true }), /refresh/);
  store.update({ ...saved, action: 'toggle', id, enabled: true });
  const next = pluginStore(dir, 'first');
  assert.equal(next.commands()[0].trigger, '!help');
  assert.equal(next.commands()[0].id, store.commands()[0].id);
  const duplicate = next.update({ ...next.state(), action: 'save', manifest: example });
  assert.throws(() => next.update({ ...duplicate, action: 'toggle', id: duplicate.plugins[1].id, enabled: true }), /already used/);
  next.update({ ...duplicate, action: 'remove', id });
  assert.deepEqual(next.commands(), []);
  assert.equal(pluginStore(dir, 'first').state().plugins.length, 1);
});

test('rejects executable fields, invalid colors, unexpected permissions and unsupported versions', () => {
  for (const change of [
    { script: 'untrusted' }, { version: 2 }, { style: { accent: 'url(example)' } },
    { command: { ...example.command, permission: 'admin' } }, { widget: { title: 'Test', metric: 'keys' } },
    { match: { regex: '.*' } }, { command: { ...example.command, cooldownSeconds: -1 } },
  ]) assert.throws(() => validateManifest({ ...example, ...change } as any));
});
