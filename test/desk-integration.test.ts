import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { dataDir } from '../src/settings.ts';
import { profileDir } from '../src/profiles.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadChat, logChat, recentByUser } from '../src/chat-log.ts';

test('bursts preserve write order across batches, pending reads and UTC midnight', async () => {
  const midnight = Date.UTC(2025, 0, 2);
  const messages = Array.from({ length: 600 }, (_, i) => String(i));
  for (const [i, text] of messages.entries()) {
    logChat({ type:'chat', id:text, time:midnight + i - 300, platform:'twitch', userId:'burst', user:'sample',
      kind:'message', badges:[], parts:[{type:'text',text}] });
    if (i === 100) await Promise.resolve();
  }
  assert.deepEqual((await loadChat(midnight - 300, midnight + 299)).map(m => m.m), messages);
  assert.deepEqual((await recentByUser('twitch','burst','sample',midnight + 299)).map(m => m.m), messages.slice(-200).reverse());
});

test('chat history keeps same-name accounts and platforms separate', async () => {
  const time = Date.now();
  for (const [platform,userId] of [['twitch','1'],['twitch','2'],['kick','1']] as const) {
    logChat({ type:'chat', id:platform+userId, time, platform, userId, user:'example', kind:'message',
      badges:[], parts:[{type:'text',text:platform+userId}] });
  }
  assert.deepEqual((await recentByUser('twitch','1','example',time)).map(m => m.m),['twitch1']);
});

test('running bot isolates automation API, MCP drafts, local deck and profile access', {timeout:45000}, async t => {
  const probe = createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const addr = probe.address();
  if (!addr || typeof addr === 'string') throw new Error();
  probe.close();
  await once(probe,'close');
  const base = 'http://127.0.0.1:'+addr.port;
  const child = spawn(process.execPath,['src/server.ts','--no-open','--profile','Test'],{
    env:{...process.env, PORT:String(addr.port), ZEROZERO_BOT_DATA:dataDir(), ZZB_SECRET_SERVICE:'DeskTest-'+process.pid},
    windowsHide:true, stdio:['ignore','pipe','pipe']
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let ready = false;
  child.stdout.on('data',b=>{if(String(b).includes('zerozero.bot is running: '+base))ready=true;});
  for(let n=0;n<160 && !ready && child.exitCode===null;n++) await delay(100);
  assert.ok(ready);
  const post = (path:string,body:object,origin=base) => fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
  const get = async (path:string) => (await fetch(base+path)).json();
  const send = async (path:string,body:object) => {
    const response = await post(path,body);
    assert.equal(response.status,200,path);
    return response.json();
  };
  for (const path of ['/','/stage.html','/overlays.html','/dock.html']) {
    const response = await fetch(base+path);
    assert.equal(response.status,200);
    const policy = response.headers.get('content-security-policy') || '';
    assert.match(policy,/script-src 'self';/);
    assert.match(policy,/frame-ancestors 'self'/);
    assert.match(policy,/connect-src 'self';/);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');
    assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
    assert.doesNotMatch(await response.text(),/<script(?![^>]*\bsrc=)[^>]*>/i);
  }
  const speech = await fetch(base+'/stt-worker.js');
  assert.match(speech.headers.get('content-security-policy') || '',/wasm-unsafe-eval/);
  await speech.arrayBuffer();
  for (const path of ['/api/profiles','/events','/onstream-events','/dock-events']) {
    const response = await fetch(base+path,{headers:{Origin:'http://127.0.0.1:1'}});
    assert.equal(response.status,403,path);
    assert.equal(response.headers.get('cache-control'),'no-store');
  }
  const page = await (await fetch(base)).text();
  for (const match of page.matchAll(/(?:src|href)="(\/[\w.-]+\.(?:css|js))"/g)) {
    const res = await fetch(base+match[1]);
    assert.equal(res.status,200,match[1]);
    await res.arrayBuffer();
    const tag = res.headers.get('etag');
    assert.ok(tag);
    const cached = await fetch(base+match[1], { headers: { 'If-None-Match': tag } });
    assert.equal(cached.status,304);
    assert.equal(await cached.text(),'');
  }
  const api = '/api/v1/automations/';
  const draft = { name:'Demo', trigger:{type:'manual'}, steps:[{type:'add',key:'total',value:1}] };
  assert.equal((await post(api+'draft',{draft},'https://unrelated.invalid')).status,403);
  assert.equal((await post('/api/chat/send',{},'https://unrelated.invalid')).status,403);
  assert.equal((await send(api+'test',{draft})).changes.total,1);
  assert.equal((await get('/api/automations')).variables.total,undefined);
  const build = {jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'automation_draft',arguments:{draft}}};
  assert.equal((await post('/mcp',build,'https://unrelated.invalid')).status,403);
  assert.equal((await fetch(base+'/mcp',{method:'POST',body:JSON.stringify(build)})).status,415);
  const initial = await send('/mcp',{jsonrpc:'2.0',id:3,method:'tools/list'});
  assert.ok(!initial.result.tools.some((tool:any)=>tool.name==='automation_draft'));
  await send('/api/ai/settings',{mcpCanBuild:false});
  const catalog = await send('/mcp',{jsonrpc:'2.0',id:2,method:'tools/list'});
  assert.ok(!catalog.result.tools.some((tool:any)=>tool.name==='automation_draft'));
  assert.equal((await send('/mcp',build)).error.code,-32602);
  assert.equal((await get(api+'list')).actions.length,0);
  await send('/api/ai/settings',{mcpCanBuild:true});
  const result = await send('/mcp',build);
  assert.equal(result.result.isError,false);
  const state = await get(api+'list');
  const {profile} = state;
  assert.equal((await get('/api/v1/events/schema')).profile,profile);
  assert.equal((await get('/api/studio/health')).profile,profile);
  const event = {type:'external',value:'test.event'};
  assert.deepEqual(await send('/api/studio/rehearse',{profile,event}),{runs:[]});
  assert.deepEqual(await send(api+'rehearse',{event}),{runs:[]});
  const incoming = {platform:'kick',user:'guest',message:'hello',eventId:'sample-1'};
  assert.equal((await post('/api/v1/events/chat',{...incoming,profile:'wrong'})).status,400);
  assert.equal((await post('/api/v1/events/chat',{...incoming,profile})).status,202);
  assert.deepEqual(await send('/api/v1/events/chat',{...incoming,profile}),{accepted:false,duplicate:true});
  async function replay(cursor='') {
    const response = await fetch(base+'/events',{headers:{'Last-Event-ID':cursor},signal:AbortSignal.timeout(4000)});
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      while (!buffer.includes('data: {"type":"chat-live"}')) {
        const part = await reader.read();
        if (part.done) throw Error('Incomplete replay');
        buffer += part.value;
      }
    } finally { await reader.cancel(); }
    return buffer;
  }
  const snapshot = await replay();
  assert.equal(JSON.parse(snapshot.split('\n')[0].slice(6)).active,profile);
  const cursor = snapshot.match(/^id: (.+)\ndata: \{"type":"chat",/m)?.[1];
  assert.ok(cursor);
  assert.equal((await post('/api/v1/events/chat',{...incoming,profile,eventId:'sample-2',message:'missed'})).status,202);
  const resumed = await replay(cursor);
  assert.doesNotMatch(resumed,/"text":"hello"/);
  assert.match(resumed,/"text":"missed"/);
  assert.deepEqual(await send('/api/studio/alerts',{profile,operation:'pause'}),{paused:true});
  assert.equal((await get('/api/onstream')).paused,true);
  assert.deepEqual(await send('/api/studio/alerts',{profile,operation:'resume'}),{paused:false});
  assert.equal((await post('/api/tip-feeds',{action:'status',profile:'wrong'})).status,400);
  const {sounds} = await send('/api/studio/sounds',{profile,action:'upload',name:'ding',mime:'audio/wav',data:Buffer.from('RIFF1234WAVE').toString('base64')});
  const hasSound = async () => (await get('/api/decks')).controls.some((c:any)=>c.id==='sound:'+sounds[0].id);
  assert.ok(await hasSound());
  await send('/api/studio/sounds',{profile,action:'remove',id:sounds[0].id});
  assert.ok(!await hasSound());
  const id = state.actions[0].id;
  assert.equal(state.actions[0].enabled,false);
  assert.ok(!(await get('/api/decks')).controls.some((c:any)=>c.id.startsWith('action:')));
  await send('/api/automations',{profile:state.profile,revision:state.revision,id,action:'toggle',enabled:true});
  const invite = await send('/api/decks',{profile:state.profile,action:'invite',ids:['action:'+id],name:'Demo'});
  const url = new URL(invite.link);
  assert.equal(url.hostname,'127.0.0.1');
  const call = async (path:string,body:object,token='') => fetch(url.origin+path,{method:'POST',
    headers:{Origin:url.origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({invite:url.hash.slice(1),...body})});
  const {token} = await (await call('/pair',{code:invite.code})).json();
  assert.equal((await post('/api/profiles/switch',{id:'missing-profile'})).status,400);
  assert.equal((await (await call('/state',{},token)).json()).messages,undefined);
  assert.ok(!(await call('/press',{id:'alerts:toggle'},token)).ok);
  assert.equal((await call('/press',{id:'action:'+id},token)).status,200);
  assert.equal((await get('/api/automations')).variables.total,1);
  await send('/api/profiles/switch',{id:'stream'});
  await assert.rejects(call('/state',{},token));
  assert.equal((await post('/api/decks',{profile:state.profile,action:'stop'})).status,400);
  assert.equal((await post('/api/profiles/feature',{profile,feature:'decks',on:false})).status,409);
  for (const file of ['automations.json','deck-templates.json','sounds.json'])
    writeFileSync(join(profileDir(profile),file),'{broken');
  await send('/api/profiles/switch',{id:profile});
  const damaged = await get('/api/decks');
  assert.ok(damaged.templateError);
  assert.ok(!damaged.controls.some((c:any)=>c.id.startsWith('action:')));
  const grant = () => send('/api/decks',{profile,action:'invite',name:'Review',ids:['inbox']});
  const first = await grant();
  await grant();
  const revoked = await send('/api/decks',{profile,action:'revoke',id:new URL(first.link).hash.slice(1)});
  assert.equal(revoked.invites.length,1);
  const stopped = await send('/api/decks',{profile,action:'stop'});
  assert.equal(stopped.local,'');
  assert.equal(stopped.invites.length,0);
});
