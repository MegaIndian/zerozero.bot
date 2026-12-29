import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { initBanned, saveBanned } from '../src/banned-words.ts';
import { kickAccount } from '../src/kick-account.ts';
import type { KickContext } from '../src/kick-tools.ts';

const id = 'kick-cc48011e-cb0f-4811-9283-c9f8cfb1120a';
const main = {
  profile: 'test', channel: 'https://kick.com/channel', send: true,
  messages: [{ type: 'chat', user: 'viewer', userId: '77', id, platform: 'kick', kind: 'message', time: 1, badges: [], parts: [] }],
} satisfies KickContext;
function fixture() {
  let current: KickContext = { ...main };
  let saved: string | null = null;
  let expires = 3600, sent = true, slug = 'channel';
  let credentials: URLSearchParams | undefined;
  const calls: any[] = [];
  const account = kickAccount({
    loadSecret: async () => saved,
    saveSecret: async (name, data) => { assert.equal(name, 'kick-owner'); saved = data; },
    deleteSecret: async () => { saved = null; },
    fetch: async (url, options) => {
      assert.equal(options?.redirect, 'error');
      if (String(url) === 'https://id.kick.com/oauth/token') {
        credentials = options?.body as URLSearchParams;
        return Response.json({ access_token: 'sample-access', refresh_token: 'sample-refresh', expires_in: expires,
          scope: 'channel:read chat:write moderation:ban moderation:chat_message:manage' });
      }
      assert.equal((options?.headers as any).Authorization, 'Bearer sample-access');
      const path = String(url).replace(/^https:\/\/api\.kick\.com\/public\/v1/, '');
      if (path === '/channels') return Response.json({ data: [{ slug, broadcaster_user_id: 123 }] });
      calls.push({ path, method: options?.method, body: options?.body ? JSON.parse(String(options.body)) : null });
      if (path.startsWith('/chat/')) return new Response(null, { status: 204 });
      return Response.json({ data: { is_sent: sent } });
    },
  });
  const context = () => current;
  let session = '';
  const request = (action: string, fields = {}): Promise<any> =>
    account.request({ action, profile: 'test', sender: 'channel', destination: 'channel', session, ...fields }, context, 49000);
  const status = async () => {
    const result = await request('status');
    session = result.session;
    return result;
  };
  const begin = async (moderate = false) => {
    const { redirect } = await status();
    const url = new URL((await request('connect', { clientId: 'sample-id', secret: 'sample-secret', moderate })).url);
    const callback = new URL(redirect);
    callback.searchParams.set('state', url.searchParams.get('state')!);
    callback.searchParams.set('code', 'sample-code');
    return { url, callback };
  };
  const finish = (callback: URL) => account.callback(callback, context);
  const connect = async (moderate = false) => {
    await finish((await begin(moderate)).callback);
    return status();
  };
  return { calls, request, begin, finish, connect, status, store: () => saved,
    grant: () => credentials!, switch: (update: Partial<KickContext>) => { current = { ...current, ...update }; },
    deny: () => { sent = false; }, expire: () => { expires = 30; }, other: () => { slug = 'unrelated'; } };
}

test('Kick uses single-use OAuth state, PKCE and a fixed callback without returning secrets to the page', async () => {
  const d = fixture();
  const { url, callback } = await d.begin();
  assert.equal(url.origin, 'https://id.kick.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:49000/kick/callback');
  assert.equal(url.searchParams.get('scope'), 'channel:read chat:write');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.doesNotMatch(url.href, /sample-secret|code_verifier/);
  await assert.rejects(d.finish(new URL('http://127.0.0.1/kick/callback?code=sample&state=other')));
  await d.finish(callback);
  await assert.rejects(d.finish(callback));
  assert.equal(createHash('sha256').update(d.grant().get('code_verifier')!).digest('base64url'), url.searchParams.get('code_challenge'));
  const status = await d.status();
  assert.equal(status.connected, true);
  assert.equal(status.moderate, false);
  assert.doesNotMatch(JSON.stringify(status), /sample-secret|sample-access|sample-refresh/);
  await d.request('disconnect');
  assert.equal(d.store(), null);
  assert.equal((await d.status()).connected, false);
});

test('Kick rejects a foreign account, changed channel and disabled profile during authorization', async () => {
  const d = fixture();
  const first = await d.begin();
  d.switch({ profile: null });
  await assert.rejects(d.finish(first.callback));
  d.switch({ profile: 'test' });
  const second = await d.begin();
  d.switch({ channel: 'elsewhere' });
  await assert.rejects(d.finish(second.callback));
  d.switch({ channel: 'channel' });
  d.other();
  await assert.rejects(d.connect(), /owner/);
  assert.equal(d.store(), null);
});

test('Kick checks the banned list before posting', async () => {
  await initBanned(() => {}, () => true);
  const d = fixture();
  await d.connect();
  await saveBanned({ terms: ['blockedword'] });
  try {
    await assert.rejects(d.request('send', { message: 'a blockedword here' }), /banned list/);
    assert.deepEqual(d.calls, []);
  } finally {
    await saveBanned({ terms: [] });
  }
});

test('Kick only sends as the signed-in owner on the active channel and requires API confirmation', async () => {
  const d = fixture();
  d.expire();
  await d.connect();
  for (const fields of [{ session: 'old' }, { destination: 'elsewhere' }, { profile: 'new' }, { sender: 'another' },
    { message: 'x'.repeat(501) }, { message: 'line\nbreak' }, { replyTo: 'wrong' }]) {
    await assert.rejects(d.request('send', { message: 'test', ...fields }));
  }
  d.switch({ send: false });
  await assert.rejects(d.request('send', { message: 'test' }));
  d.switch({ send: true });
  assert.deepEqual(await d.request('send', { message: ' hello ', broadcaster_user_id: 999 }), { sent: true });
  assert.equal(d.grant().get('grant_type'), 'refresh_token');
  assert.deepEqual(d.calls, [{ path: '/chat', method: 'POST', body: { type: 'user', broadcaster_user_id: 123, content: 'hello' } }]);
  d.deny();
  await assert.rejects(d.request('send', { message: 'test' }), /did not confirm/);
});

test('Kick moderation requires a recent verified message, opt-in scopes and a bounded timeout', async () => {
  const d = fixture();
  const target = { id, viewer: 'viewer' };
  await d.connect();
  await assert.rejects(d.request('ban', target));
  await d.connect(true);
  await assert.rejects(d.request('ban', { ...target, id: 'kick-unknown' }));
  await assert.rejects(d.request('delete', { ...target, viewer: 'other' }));
  await assert.rejects(d.request('timeout', { ...target, minutes: 10081 }));
  await d.request('timeout', { ...target, minutes: 10, user_id: 55 });
  await d.request('ban', target);
  await d.request('unban', target);
  await d.request('delete', target);
  assert.deepEqual(d.calls, [
    { path: '/moderation/bans', method: 'POST', body: { broadcaster_user_id: 123, user_id: 77, duration: 10 } },
    { path: '/moderation/bans', method: 'POST', body: { broadcaster_user_id: 123, user_id: 77 } },
    { path: '/moderation/bans', method: 'DELETE', body: { broadcaster_user_id: 123, user_id: 77 } },
    { path: '/chat/' + id.slice(5), method: 'DELETE', body: null },
  ]);
});

test('Kick controls stay off stream and out of pop-outs', () => {
  const js = readFileSync(new URL('../public/kick-tools.js', import.meta.url), 'utf8');
  for (const search of ['?overlay=1', '?popout=activity', '?chat=another']) {
    runInNewContext(js, { location: { search }, URLSearchParams });
  }
});
