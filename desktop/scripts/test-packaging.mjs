// Check both consumers of the temporary glob 7 compatibility layer.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
const rimraf = require('rimraf');
const root = await mkdtemp(join(tmpdir(), 'zzb-pack-'));
try {
  const src = join(root, 'in');
  const archive = join(root, 'sample.asar');
  await mkdir(src);
  await writeFile(join(src, 'example.txt'), 'example');
  await writeFile(join(src, '.included'), 'dot');
  await asar.createPackage(src, archive);
  assert.equal(asar.extractFile(archive, 'example.txt').toString(), 'example');
  assert.equal(asar.extractFile(archive, '.included').toString(), 'dot');
  const pattern = src.replaceAll('\\', '/') + '/*.txt';
  await promisify(rimraf)(pattern);
  assert.deepEqual(await readdir(src), ['.included']);
  rimraf.sync(src);
  console.log('ASAR and temporary file cleanup passed.');
} finally {
  await rm(root, { recursive: true, force: true });
}
