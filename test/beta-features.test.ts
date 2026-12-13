import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { backupSettings, createProfile, profileDir } from '../src/profiles.ts';
import { featureOn, setFeature } from '../src/settings.ts';

test('Beta turns new features on, unless you switched one off', async () => {
  delete process.env.ZZB_BETA;
  assert.equal(featureOn('tts'), false);
  process.env.ZZB_BETA = '1';
  assert.equal(featureOn('tts'), true);
  await setFeature('tts', false);
  assert.equal(featureOn('tts'), false);
  assert.equal(featureOn('counters'), true);
  delete process.env.ZZB_BETA;
});

test('the backup holds every profile, with nothing else from the app folder', () => {
  mkdirSync(profileDir('stream'), { recursive: true });
  writeFileSync(join(profileDir('stream'), 'commands.json'), '{"a":1}');
  writeFileSync(join(profileDir('stream'), 'chat-history.json'), 'private');
  const other = createProfile({ label: 'Horror', newFeaturesOn: false });
  writeFileSync(join(profileDir(other.id), 'commands.json'), '{"b":2}');
  const dir = backupSettings('before-beta');
  assert.equal(readFileSync(join(dir, 'commands.json'), 'utf8'), '{"a":1}');
  assert.equal(readFileSync(join(dir, 'profiles', other.id, 'commands.json'), 'utf8'), '{"b":2}');
  assert.ok(existsSync(join(dir, 'profiles.json')));
  assert.ok(!existsSync(join(dir, 'chat-history.json')));
});
