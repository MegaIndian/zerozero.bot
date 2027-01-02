import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setActive } from '../src/profiles.ts';
import { handleAiRoutes } from '../src/ai-routes.ts';
import { codex } from '../src/codex.ts';
import { loginUrl, openLogin } from '../src/chatgpt-login.ts';

test('only exact trusted HTTPS origins can leave the bot', async () => {
  const credentials = new URL('https://chatgpt.com/');
  credentials.username = 'example';
  for (const url of ['https://chatgpt.com.evil.example/', credentials.href,
    'http://auth.openai.com/', 'https://chatgpt.com:81/', 'file:///test', 'invalid']) {
    assert.equal(loginUrl(url), null);
    assert.equal(await openLogin(url, () => assert.fail()), false);
  }
});

test('desktop and web preserve the authorization URL and report launcher failure', async () => {
  const urls: string[] = [];
  for (const host of ['auth.openai.com', 'chatgpt.com']) {
    const url = 'https://' + host + '/authorize?test=one&second=a%20b';
    assert.equal(await openLogin(url, (value: string) => urls.push(value)), true);
    assert.equal(urls.pop(), url);
    assert.equal(await openLogin(url, async () => { throw new Error(); }), false);
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const launch = (cmd: string, args: string[], options: any) => {
        assert.ok(!options.shell);
        assert.equal(platform === 'win32' ? options.env.ZZB_LOGIN_URL : args[0], url);
        assert.notEqual(cmd, 'cmd');
        const child = new EventEmitter();
        queueMicrotask(() => child.emit('exit', 0));
        return child;
      };
      assert.equal(await openLogin(url, null, launch as any, platform), true);
    }
  }
});

test('Ask AI launches only on login and returns a noncached fallback on failure', async t => {
  setActive('test');
  const link = 'https://chatgpt.com/authorize?test=1';
  const login = t.mock.method(codex, 'login', async () => link);
  t.mock.method(codex, 'status', async () => false);
  const opened: string[] = [];
  const host = globalThis as any;
  host.__zzbLoginBrowser = (url: string) => { opened.push(url); throw new Error('blocked'); };
  t.after(() => { delete host.__zzbLoginBrowser; });
  async function call(action: string) {
    let result: any;
    const res = { setHeader(name: string, value: string) {
      assert.equal(name, 'Cache-Control');
      assert.equal(value, 'no-store');
    } };
    await handleAiRoutes({ method: 'POST' } as any, res as any, new URL('http://localhost/api/ai/codex'), {
      allowedChange: true, sameOrigin: true, readBody: async () => JSON.stringify({ action }),
      sendJson: (_, status, body) => { assert.equal(status, 200); result = body; },
    });
    return result;
  }
  const result = await call('login');
  assert.equal(result.authUrl, link);
  assert.equal(result.opened, false);
  assert.equal((await call('status')).authUrl, null);
  assert.deepEqual(opened, [link]);
  assert.equal(login.mock.callCount(), 1);
});
