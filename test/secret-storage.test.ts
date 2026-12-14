import './setup.ts';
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

for (const role of ['main', 'bot']) {
  test('Twitch ' + role + ' stays signed out if the Linux keyring cannot save', { skip: process.platform !== 'linux', timeout: 5000 }, async (t) => {
    const { bot, initAuth, startLogin, signedInUser } = await import('../src/twitch-auth.ts');
    const account = role === 'main' ? { init: initAuth, startLogin, signedInUser } : bot;
    const path = process.env.PATH;
    t.after(() => { process.env.PATH = path; });
    process.env.PATH = dataDir();
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/device')) return Response.json({ interval: 1, device_code: 'sample' });
      if (url.endsWith('/token')) return Response.json({ access_token: 'dummy', refresh_token: 'dummy' });
      if (url.endsWith('/validate')) return Response.json({ login: 'viewer', user_id: '1', scopes: [] });
      throw new Error('Unexpected request');
    });
    const finished = Promise.withResolvers<any>();
    await account.init((event: any) => { if (event.error) finished.resolve(event); });
    assert.equal((await account.startLogin()).status, 'pending');
    const state = await finished.promise;
    assert.equal(state.status, 'signed-out');
    assert.match(state.error, /keyring/);
    assert.equal(account.signedInUser(), null);
  });
}

test('a refreshed Twitch session stays usable with a warning when storage fails', { skip: process.platform !== 'linux' }, async (t) => {
  const { initAuth, authState, signedInUser } = await import('../src/twitch-auth.ts');
  const { writeFile, readFile } = await import('node:fs/promises');
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = dataDir();
  const file = join(dataDir(), 'twitch-token.json');
  const old = JSON.stringify({ login: 'viewer', accessToken: 'expired', refreshToken: 'example', scopes: [] });
  await writeFile(file, old);
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/token')) return Response.json({ access_token: 'new', refresh_token: 'new' });
    if (url.endsWith('/validate') && ++checks === 1) return new Response(null, { status: 401 });
    return Response.json({ login: 'viewer', user_id: '1', scopes: [] });
  });
  await initAuth(() => {});
  assert.equal(authState().status, 'signed-in');
  assert.match(authState().error ?? '', /session only/);
  assert.equal(signedInUser()?.login, 'viewer');
  assert.equal(await readFile(file, 'utf8'), old);
});
