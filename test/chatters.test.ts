import test from 'node:test';
import assert from 'node:assert/strict';
import { getChatters } from '../src/chatters.ts';
import { DESK_SCOPES, TwitchApiError, startLogin, startDeskLogin } from '../src/twitch-auth.ts';

function mock(...pages: any[]) {
  const calls: string[] = [];
  const api = {
    signedInUser: () => ({ userId: '123', login: 'example' }),
    hasScope: (scope: string) => scope === 'moderator:read:chatters',
    helix: async (method: string, path: string) => {
      calls.push(method + ' ' + path);
      const next = pages.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { api, calls };
}

const first = { data: [{ user_login: 'one', user_name: 'One' }], pagination: { cursor: 'a+b=' } };
const empty = { data: [], pagination: {} };

test('Get Chatters reads every page with the signed-in moderator, deduplicating silent accounts', async () => {
  const { api, calls } = mock(first, { data: [{ user_login: 'ONE', user_name: 'One' }, { user_login: 'two' }], pagination: {} });
  assert.deepEqual(await getChatters('456', api), [{ login: 'one', name: 'One' }, { login: 'two', name: 'two' }]);
  const url = 'GET /chat/chatters?broadcaster_id=456&moderator_id=123&first=1000';
  assert.deepEqual(calls, [url, url + '&after=a%2Bb%3D']);
  assert.deepEqual(await getChatters('123', mock(empty).api), []);
});

test('no chatter requests without the optional scope, and no results after an account change', async () => {
  assert.equal(DESK_SCOPES.chatters, 'moderator:read:chatters');
  const { api, calls } = mock(first, empty);
  await assert.rejects(getChatters('456', { ...api, hasScope: () => false }), /Access/);
  await assert.rejects(getChatters('456', { ...api, signedInUser: () => null }), /Access/);
  assert.equal(calls.length, 0);
  const pending = getChatters('456', api);
  api.signedInUser = () => ({ userId: '789', login: 'other' });
  await assert.rejects(pending, /Access/);
  assert.equal(calls.length, 1);
});

test('failed, malformed or looping pages cannot expose partial lists or raw error details', async () => {
  for (const bad of [first, {}, { data: [] }, { data: [{}], pagination: {} }, new Error('private'),
    ...[401, 403, 429, 500].map(status => new TwitchApiError(status, 'private'))]) {
    const { api, calls } = mock(first, bad);
    await assert.rejects(getChatters('456', api), err => err instanceof Error && !err.message.includes('private'));
    assert.equal(calls.length, 2);
  }
});

test('only explicit Desk opt-in requests the read-chatters scope from Twitch', async t => {
  const scopes: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    scopes.push((init.body as URLSearchParams).get('scopes')!.split(' '));
    return Response.json({}, { status: 400 }); // No device code or polling.
  });
  await startLogin();
  await startDeskLogin(true, true, true);
  await startDeskLogin(false, false, false, true);
  assert.deepEqual(scopes.map(list => list.includes(DESK_SCOPES.chatters)), [false, false, true]);
});
