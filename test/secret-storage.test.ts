import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../src/settings.ts';
import { saveSecret } from '../src/secrets.ts';

test('a missing Linux keyring refuses a new save without writing plaintext', { skip: process.platform !== 'linux' }, async (t) => {
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = dataDir();
  await assert.rejects(saveSecret('sample', 'dummy-test-value'), /Linux keyring/);
  assert.equal(existsSync(join(dataDir(), 'sample-token.json')), false);
});
