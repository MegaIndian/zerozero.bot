import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FEATURES, backupBeforeBeta, baseDir, createProfile, profileDir, type Feature } from '../src/profiles.ts';
import { featureOn, setFeature } from '../src/settings.ts';

test('Beta turns new features on, unless you switched one off', async () => {
  // Made 'new' here, so marking real features 'ready' never breaks this test.
  const feature: Feature = FEATURES.tts;
  const stage = feature.stage;
  feature.stage = 'new';
  try {
    delete process.env.ZZB_BETA;
    assert.equal(featureOn('tts'), false);
    process.env.ZZB_BETA = '1';
    assert.equal(featureOn('tts'), true);
    await setFeature('tts', false);
    assert.equal(featureOn('tts'), false);
  } finally {
    feature.stage = stage;
    delete process.env.ZZB_BETA;
  }
});

test('the first start on Beta backs up every profile, once per move to Beta', () => {
  mkdirSync(profileDir('stream'), { recursive: true });
  writeFileSync(join(profileDir('stream'), 'commands.json'), '{"a":1}');
  writeFileSync(join(profileDir('stream'), 'chat-history.json'), 'private');
  const other = createProfile({ label: 'Horror', newFeaturesOn: false });
  writeFileSync(join(profileDir(other.id), 'commands.json'), '{"b":2}');

  assert.equal(backupBeforeBeta(false), null);
  const dir = backupBeforeBeta(true)!;
  assert.equal(readFileSync(join(dir, 'commands.json'), 'utf8'), '{"a":1}');
  assert.equal(readFileSync(join(dir, 'profiles', other.id, 'commands.json'), 'utf8'), '{"b":2}');
  assert.ok(existsSync(join(dir, 'profiles.json')));
  assert.ok(!existsSync(join(dir, 'chat-history.json')));

  assert.equal(backupBeforeBeta(true), null); // still on Beta: the copy from before stays
});

test('only the newest five backups are kept', async () => {
  let last = '';
  for (let i = 0; i < 7; i++) {
    backupBeforeBeta(false);
    last = backupBeforeBeta(true)!;
    await new Promise((r) => setTimeout(r, 3));
  }
  const kept = readdirSync(join(baseDir(), 'backups')).filter((n) => n.startsWith('before-beta-'));
  assert.equal(kept.length, 5);
  assert.ok(existsSync(last));
});
