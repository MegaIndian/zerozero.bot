import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authState, bot, cancelLogin, DESK_SCOPES, MANAGE_REWARDS, SCOPES, startLogin } from '../src/twitch-auth.ts';

test('one approval covers selected permissions and keeps device codes out of shared state', async t => {
  const requests: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push((init.body as URLSearchParams).get('scopes')!.split(' '));
    return Response.json({ user_code: 'sample', verification_uri: 'https://invalid.example/' });
  });
  t.after(() => { cancelLogin(); bot.cancelLogin(); });
  const result = await startLogin([MANAGE_REWARDS, DESK_SCOPES.chatters, MANAGE_REWARDS]);
  assert.deepEqual(requests, [[...SCOPES, MANAGE_REWARDS, DESK_SCOPES.chatters]]);
  assert.equal(result.userCode, 'sample');
  assert.equal(result.verificationUri, 'https://www.twitch.tv/activate');
  assert.equal(authState().status, 'pending');
  assert.equal(authState().userCode, undefined);
  await bot.startLogin();
  assert.deepEqual(requests[1], ['user:write:chat']);
  assert.equal(bot.authState().userCode, undefined);
});
