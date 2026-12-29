import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Codex, codex, codexEnvironment, disabled } from '../src/codex.ts';
import { ask, loadAiSettings, saveAiSettings, aiStatus } from '../src/ask.ts';
import { autoState, onVoiceForAuto, saveAutoSettings, setTestDeps, tick } from '../src/auto-predictions.ts';
import { activeDir, createProfile, deleteProfile, setActive } from '../src/profiles.ts';

const schema = { type: 'object', required: ['source'], properties: { source: { type: 'integer' } }, additionalProperties: false };

function fixture(mode = '', accounts?: Set<string>) {
  const calls: any[] = [];
  const client = new Codex(cwd => {
    const stdin = new PassThrough(), stdout = new PassThrough();
    const push = (m: any) => stdout.write(JSON.stringify(m) + '\n');
    stdin.on('data', line => {
      const { id, method, params } = JSON.parse(String(line));
      calls.push({ method, params, cwd });
      if (!id) return;
      const result: Record<string, unknown> = {
        initialize: { codexHome: cwd },
        'config/read': { config: {
          model_provider: 'openai', forced_login_method: 'chatgpt', web_search: 'disabled',
          cli_auth_credentials_store: mode === 'file' ? 'file' : 'keyring', chatgpt_base_url: 'https://chatgpt.com/backend-api/',
          features: Object.fromEntries(disabled.map(k => [k, false])),
          model_providers: mode === 'custom' ? { custom: {} } : {},
        } },
        'account/read': { account: accounts && !accounts.has(cwd) ? null : { type: mode === 'key' ? 'apiKey' : 'chatgpt' }, requiresOpenaiAuth: true },
        'account/login/start': { type: 'chatgpt', authUrl: 'https://auth.openai.com/example' },
        'thread/start': { thread: { id: 'thread', ephemeral: true }, cwd, modelProvider: mode === 'wrong' ? 'other' : 'openai',
          approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, instructionSources: [] },
        'mcpServerStatus/list': { data: mode === 'mcp' ? [{}] : [] },
        'turn/start': { turn: { id: 'turn' } },
      };
      queueMicrotask(() => {
        if (method === 'account/read' && mode === 'locked') return push({ id, error: { message: 'private detail' } });
        if (method === 'account/logout' && mode !== 'stuck') accounts?.delete(cwd);
        if (method === 'account/login/start') accounts?.add(cwd);
        push({ id, result: result[method] ?? {} });
        if (method !== 'turn/start') return;
        if (mode === 'approval') push({ id: 123, method: 'item/commandExecution/requestApproval' });
        const item = { type: mode === 'tool' ? 'fileChange' : 'agentMessage', text: mode === 'extra' ? '{"source":1,"extra":1}' : mode === 'bad' ? 'invalid' : '{"source":1}' };
        push({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item } });
        push({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: mode === 'expired' ? 'failed' : 'completed', error: mode === 'expired' ? { codexErrorInfo: 'unauthorized' } : null } } });
      });
    });
    return Object.assign(new EventEmitter(), { stdin, stdout, stderr: new PassThrough(), kill() {} }) as any;
  });
  return { client, calls };
}

test('managed login, isolated ephemeral thread and correlated JSON turn', async () => {
  const { client, calls } = fixture();
  assert.deepEqual(await client.json('Test', 'synthetic', schema), { source: 1 });
  const thread = calls.find(c => c.method === 'thread/start').params;
  assert.deepEqual(thread.environments, []);
  assert.deepEqual(thread.dynamicTools, []);
  assert.equal(thread.ephemeral, true);
  assert.equal(thread.modelProvider, 'openai');
  assert.equal(thread.sandbox, 'read-only');
  assert.equal(thread.approvalPolicy, 'never');
  assert.deepEqual(calls.find(c => c.method === 'turn/start').params.outputSchema, schema);
  client.close();
  assert.equal(client.ready, false);
  const login = fixture('key');
  assert.equal(await login.client.login(), 'https://auth.openai.com/example');
  assert.deepEqual(login.calls.at(-1).params, { type: 'chatgpt' });
  login.client.close();
});

for (const mode of ['file', 'key', 'custom', 'wrong', 'mcp', 'approval', 'tool', 'bad', 'extra']) {
  test('fail closed on ' + mode, async () => {
    const { client, calls } = fixture(mode);
    await assert.rejects(client.json('Test', 'synthetic', schema));
    if (['key', 'custom', 'wrong', 'mcp'].includes(mode)) assert.ok(!calls.some(c => c.method === 'turn/start'));
    client.close();
  });
}

test('Codex selection overrides prediction provider, never falls back, denies chat writes even for mods', async t => {
  setActive('test');
  await saveAiSettings({ provider: 'codex' });
  assert.equal(aiStatus().ready, false);
  assert.equal(autoState().provider, 'codex');
  await assert.rejects(ask('test'), /ChatGPT/);
  codex.ready = true;
  const mock = t.mock.method(codex, 'json', async () => ({ tool: 'create_command', args: '{}', answer: '' }));
  await assert.rejects(ask('create a command', { asker: 'viewer', canBuild: true }), /narrower/);
  assert.ok(!mock.mock.calls[0].arguments[2].properties.tool.enum.includes('create_command'));
  mock.mock.mockImplementationOnce(async () => ({ tool: 'get_live_now', args: '{}', answer: '' }));
  mock.mock.mockImplementation(async () => ({ tool: '', args: '{}', answer: 'Offline.' }));
  assert.equal((await ask('Am I live?')).answer, 'Offline.');
  assert.equal(mock.mock.callCount(), 3);
  codex.close();
});

test('automatic predictions use structured Codex decisions even with a saved Claude override', async t => {
  setActive('test');
  await saveAiSettings({ provider: 'codex' });
  codex.ready = true;
  setTestDeps({ signedIn: () => true, currentPrediction: () => null, save: async () => {},
    startPrediction: async () => assert.fail('unexpected Twitch operation') });
  const mock = t.mock.method(codex, 'json', async () => ({ action: 'none', reason: 'synthetic' }));
  try {
    await saveAutoSettings({ enabled: true, provider: 'anthropic' });
    onVoiceForAuto({ stage: 'final', t: Date.now(), sentence: 'a', text: 'Synthetic example.', tts: false });
    await tick(true);
    assert.equal(mock.mock.callCount(), 1);
    assert.match(mock.mock.calls[0].arguments[1], /Synthetic example/);
    assert.ok(mock.mock.calls[0].arguments[2].required.includes('evidence'));
    assert.match(autoState().status, /synthetic/);
  } finally {
    await saveAutoSettings({ enabled: false });
    setTestDeps(null);
    codex.close();
  }
});


test('the CLI environment is isolated from ambient authentication and configuration', () => {
  const env = codexEnvironment('isolated');
  for (const key of ['HOME', 'USERPROFILE', 'CODEX_HOME']) assert.equal(env[key], 'isolated');
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'CODEX_AUTH_JSON', 'APPDATA', 'XDG_CONFIG_HOME']) {
    assert.equal(Object.hasOwn(env, key), false);
  }
});

test('restart restores only this profile and logout survives a fresh process', async () => {
  const accounts = new Set<string>();
  setActive('test');
  const first = fixture('', accounts);
  assert.equal(await first.client.status(), false);
  assert.equal(first.client.checked, true);
  await first.client.login();
  first.client.close();
  assert.ok(!first.calls.some(c => c.method === 'account/logout'));
  const { client, calls } = fixture('', accounts);
  assert.equal(await client.status(), true);
  assert.equal(calls.at(-1).params.refreshToken, true);
  assert.equal(calls[0].cwd, first.calls[0].cwd);
  assert.equal(await client.login(), null);
  assert.ok(!calls.some(c => c.method === 'account/login/start'));
  assert.ok(calls[0].cwd.startsWith(activeDir()));
  const copy = createProfile({ label: 'Temporary', copyFrom: 'test', newFeaturesOn: true });
  setActive(copy.id);
  assert.equal(await client.status(), false);
  assert.notEqual(calls.at(-1).cwd, calls[0].cwd);
  await client.login();
  client.close();
  setActive('test');
  await client.logout();
  assert.deepEqual(calls.slice(-2).map(c => c.method), ['account/logout', 'account/read']);
  assert.equal(client.ready, false);
  const restart = fixture('', accounts).client;
  assert.equal(await restart.status(), false);
  setActive(copy.id);
  assert.equal(await restart.status(), true);
  restart.close();
  setActive('test');
  deleteProfile(copy.id);
  setActive(createProfile({ label: 'Temporary', newFeaturesOn: true }).id);
  assert.equal(await restart.status(), false);
  restart.close();
  setActive('test');
});

test('closing during startup cannot restore a stale account in another profile', async () => {
  setActive('test');
  const { client, calls } = fixture();
  const pending = client.status();
  client.close();
  setActive('stream');
  await assert.rejects(pending);
  assert.equal(client.ready, false);
  assert.equal(client.problem, '');
  assert.ok(!calls.some(c => c.method === 'account/read'));
  setActive('test');
});

test('locked store, unconfirmed logout and expired turns never report ready', async () => {
  const locked = fixture('locked').client;
  await assert.rejects(locked.status(), /password store/);
  assert.doesNotMatch(locked.problem, /private detail/);
  assert.equal(locked.ready, false);
  assert.equal(locked.checked, false);
  locked.close();
  const stuck = fixture('stuck').client;
  assert.equal(await stuck.status(), true);
  await assert.rejects(stuck.logout(), /confirm sign-out/);
  assert.equal(stuck.ready, false);
  const expired = fixture('expired').client;
  await assert.rejects(expired.json('test', 'test', schema));
  assert.equal(expired.ready, false);
  assert.match(expired.problem, /expired/);
  expired.close();
});

test('loading selected Codex restores readiness, and a locked store leaves the app usable', async t => {
  setActive('test');
  await saveAiSettings({ provider: 'codex' });
  const probe = t.mock.method(codex, 'status', async () => (codex.ready = true));
  await loadAiSettings();
  assert.equal(aiStatus().ready, true);
  probe.mock.mockImplementationOnce(async () => { throw new Error('locked'); });
  await loadAiSettings();
  assert.equal(aiStatus().ready, false);
  await saveAiSettings({ provider: 'local' });
  await loadAiSettings();
  assert.equal(probe.mock.callCount(), 2);
});
