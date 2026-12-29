import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import processes from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createWithAI, cleanDigest } from '../src/chat-creator.ts';
import { onChat, saveAiSettings } from '../src/ask.ts';
import { AI_TOOLS } from '../src/ai-tools.ts';

const draft = { name: 'Test', trigger: { type: 'manual' }, steps: [{ type: 'notify', text: 'Ready' }] };
const create = (data: any) => createWithAI({ profile: 'test', configured: 'local', ...data }, 'test');

test('manual handoff never runs or saves generated steps', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Manual mode should not contact any provider.'));
  const { prompt } = await create({ action: 'prompt', request: 'Show a welcome notice' });
  assert.ok(prompt?.includes('Show a welcome notice'));
  assert.match(prompt, /"type":"draft".*never sends chat automatically.*"type":"moderators"/);
  assert.deepEqual(await create({ action: 'import', json: JSON.stringify(draft) }), { draft });
  await assert.rejects(create({ action: 'import', json: JSON.stringify({ ...draft, enabled: true }) }), /Unsupported/);
  await assert.rejects(create({ action: 'import', json: JSON.stringify({ ...draft, steps: [{ type: 'shell' }] }) }), /supported/);
  await assert.rejects(create({ action: 'draft', request: 'test', profile: 'old' }), /Profile changed/);
  await assert.rejects(create({ action: 'catchup', configured: 'local', lines: ['test'] }), /provider changed/);
  await assert.rejects(create({ action: 'catchup', configured: 'anthropic', lines: Array(61).fill('a') }), /60/);
  await assert.rejects(create({ action: 'catchup', provider: 'codex', lines: ['one'] }), /Confirm sharing/);
  await assert.rejects(create({ action: 'assistant', provider: 'model', lines: ['one'] }), /provider changed/);
});

test('catch-up removes invalid citations and refuses ungrounded text', () => {
  const items = [{ text: 'Hello', sources: [2, -1, 2, 3, 'invalid'] }, { text: 'Wrong', sources: [] }];
  assert.deepEqual(cleanDigest({ items }, 2), [{ text: 'Hello', sources: [2] }]);
  assert.throws(() => cleanDigest({ items }, 1), /No supported summary/);
});

test('CLI drafts and opt-in summaries pass only selected data and disable tool use', async t => {
  const calls: { args: string[]; input: string }[] = [];
  const items = [{ text: 'Question about the map.', sources: [1] }];
  const mock = t.mock.method(processes, 'execFile', (exe: string, args: string[], options: any, done: Function) => {
    const claude = exe.startsWith('claude');
    assert.ok(!options.shell && !options.env.OPENAI_API_KEY && !options.env.ANTHROPIC_API_KEY);
    return { stdin: { on() {}, end(input?: string) {
      if (!input) return done(null, claude ? '{"loggedIn":true,"authMethod":"claude.ai"}' : 'Logged in using ChatGPT', '');
      calls.push({ args, input });
      done(null, claude ? JSON.stringify(draft) : JSON.stringify({
        type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ items }) },
      }), '');
    } } };
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  assert.deepEqual(await create({ action: 'draft', request: 'Hello!', provider: 'claude' }), { draft });
  assert.equal(calls[0].args[calls[0].args.indexOf('--tools') + 1], '');
  assert.ok(calls[0].args.includes('--strict-mcp-config') && calls[0].args.includes('--no-session-persistence'));
  assert.deepEqual(JSON.parse(calls[0].input), { request: 'Hello!' });
  assert.deepEqual(await create({ action: 'catchup', provider: 'codex', lines: ['Map?'], notes: 'Private example', confirmText: true }), { items });
  assert.match(calls[1].input, /Map\?/);
  assert.doesNotMatch(calls[1].input, /Private example/);
  assert.ok(calls[1].args.includes('read-only') && calls[1].args.includes('--ignore-user-config'));
});

test('configured local model receives a tool-free schema with only the selected content', async t => {
  await saveAiSettings({ provider: 'local', localModel: 'test', localUrl: 'http://127.0.0.1:11434/v1' });
  const requests: any[] = [];
  const items = [{ text: 'Someone asks about the map.', sources: [1] }];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
    const data = JSON.parse(String(options.body));
    requests.push(data);
    const reply = requests.length !== 2 ? { items } : { json: JSON.stringify(draft) };
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  });
  assert.deepEqual(await create({ action: 'catchup', lines: ['What map?'], notes: 'secret' }), { items });
  assert.deepEqual(JSON.parse(requests[0].messages[1].content), [{ number: 1, text: 'What map?' }]);
  assert.deepEqual(await create({ action: 'draft', request: 'Notify me', provider: 'model' }), { draft });
  assert.deepEqual(await create({ action: 'assistant', lines: ['What map?'], provider: 'model' }), { items });
  assert.match(requests[2].messages[0].content, /clip moments/);
  assert.match(requests[1].messages[0].content, /branch/);
  assert.ok(requests.every(r => !r.tools && r.response_format.type === 'json_schema'));
});

test('viewer questions and restricted moderators receive only the stats tool catalog', async t => {
  const offered:string[][] = [];
  t.mock.method(globalThis,'fetch',async (_url: string, opts:RequestInit) => {
    const payload = JSON.parse(String(opts.body));
    offered.push(payload.tools.map((tool:any)=>tool.function.name));
    return Response.json({choices:[{message:{content:'Sample answer'}}]});
  });
  for (const [user,badges,chatBuilders] of [
    ['viewer',[],'mods'],['subscriber',['Sub'],'mods'],['moderator',['Mod'],'streamer'],['owner',['Streamer'],'nobody']
  ] as const) {
    await saveAiSettings({provider:'local',localModel:'test',localUrl:'http://127.0.0.1:11434/v1',
      chatCommand:true,whoCanAsk:'everyone',chatBuilders,replyInTwitchChat:false});
    onChat({type:'chat',platform:'twitch',user,id:user,time:Date.now(),kind:'message',
      badges:[...badges],parts:[{type:'text',text:'!ask How many viewers?'}]});
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.equal(offered.length,4);
  for (const catalog of offered) assert.deepEqual(catalog,AI_TOOLS.map(tool=>tool.name));
});

test('Stream assistant requires Codex consent and excludes partner chat', async () => {
  const nodes = new Map<string,any>();
  function node():any {
    return {children:[],classList:{contains:()=>false},dataset:{},addEventListener(){},setAttribute(){},
      append(...kids:any[]){this.children.push(...kids);}, replaceChildren(){this.children=[];},
      showModal(){this.open=true;}, querySelector:byId};
  }
  function byId(id:string) {
    if (!nodes.has(id)) nodes.set(id,node());
    return nodes.get(id);
  }
  let consent = false;
  const calls:any[] = [];
  const chatRowData = new WeakMap();
  const window = {chatProfile:'test',chatRowData,addEventListener(){},dispatchEvent(){},confirm:()=>consent};
  for (const otherChannel of [true,false]) {
    const row = node();
    chatRowData.set(row,{msg:{otherChannel},text:otherChannel?'private':'hello'});
    byId('chat').append(row);
  }
  runInNewContext(readFileSync(new URL('../public/studio-tools.js',import.meta.url),'utf8'),{
    window,document:{body:node(),createElement:node,getElementById:byId},location:{search:''},URLSearchParams,Event,
    fetch:async (_path:string,opts:any)=>{
      if (!opts.body) return Response.json({profile:'test',codex:true});
      calls.push(JSON.parse(opts.body));
      return Response.json({items:[]});
    }
  });
  byId('open-studio-tools').onclick();
  await byId('nav').children.find((b:any)=>b.textContent==='AI insights').onclick();
  const analyze = byId('section').children.find((b:any)=>b.textContent==='Analyze with Codex');
  await analyze.onclick();
  assert.equal(calls.length,0);
  consent = true;
  await analyze.onclick();
  assert.deepEqual(calls,[{action:'assistant',provider:'codex',confirmText:true,profile:'test',lines:['hello']}]);
});

test('creator filters private and moderated rows, keeping source links in the browser', async () => {
  const nodes = new Map<string, any>();
  function element() {
    return { classList: { contains: () => false }, isConnected: true, children: [] as any[], open: true,
      setAttribute() {}, showModal() {}, replaceChildren() { this.children = []; },
      append(...args: any[]) { this.children.push(...args); }, add() {} };
  }
  function byId(id: string) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const document = { body: element(), getElementById: byId, createElement: element };
  const chatRowData = new WeakMap();
  const sent: any[] = [];
  const listeners = new Map();
  const window = { chatRowData, addEventListener(name: string, handler: any) { listeners.set(name, handler); } };
  runInNewContext(readFileSync(new URL('../public/chat-creator.js', import.meta.url), 'utf8'), {
    window, document, location: { search: '' }, URLSearchParams, TextEncoder, Option: function () {},
    fetch: async (_url: string, opts: any) => {
      if (!opts) return Response.json({ profile: 'test', ready: true, model: 'Local model' });
      sent.push(JSON.parse(opts.body));
      return Response.json({ items: [{ text: 'Hello', sources: [1] }] });
    },
  });
  for (const flag of ['normal', 'ignored', 'hidden', 'removed', 'from', 'otherChannel', 'banned', 'normal']) {
    const row = element();
    row.classList.contains = (name?: string) => name === 'removed' && flag === name;
    const detail = { row, text: flag, ignored: flag === 'ignored', from: flag === 'from',
      msg: { id: flag, platform: 'twitch', user: 'Private name', privateNotes: 'notes', otherChannel:flag === 'otherChannel', hidden: flag === 'hidden', banned: flag === 'banned' } };
    chatRowData.set(row, detail);
    byId('chat').children.push(row);
    listeners.get('chat-row')({ detail });
  }
  await byId('open-chat-creator').onclick();
  await byId('creator-summary').onclick();
  assert.deepEqual(sent, [{ action: 'catchup', lines: ['normal'], profile: 'test' }]);
  assert.equal(byId('creator-results').children[0].children[1].textContent, '#1');
});
