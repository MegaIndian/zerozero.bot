import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecks, tunnelAddress } from '../src/decks.ts';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { type spawn } from 'node:child_process';
import { Server } from 'node:http';

test('relay readiness survives split logs and preserves the paired address', () => {
  const parse = tunnelAddress();
  assert.equal(parse('https://test.trycloud'),'');
  assert.equal(parse('flare.com/ Registered tunnel con'),'');
  assert.equal(parse('nection'),'https://test.trycloudflare.com');
  assert.equal(parse('https://new.trycloudflare.com Registered tunnel connection'),'https://test.trycloudflare.com');
});

test('a failed bind permits a retry and concurrent invites respect the limit', async t => {
  const deck = createDecks(()=>[{id:'inbox',label:'Inbox'}],async()=>{});
  t.after(()=>deck.stop());
  const invite = () => deck.update({action:'invite',name:'Review',ids:['inbox']});
  const bind = t.mock.method(Server.prototype,'listen',()=>{throw Error('bind failed');});
  await assert.rejects(invite(),/bind failed/);
  bind.mock.restore();
  await invite();
  const results = await Promise.allSettled(Array.from({length:21},invite));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,19);
  assert.equal(deck.state().invites.length,20);
});

test('pending Twitch clip confirmation leaves other authorized buttons available', async t => {
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const clip = 'twitch:clip:sample';
  const pressed:string[] = [];
  const deck = createDecks(()=>[clip,'review'].map(id=>({id,label:id})),async id=>{
    pressed.push(id);
    if (id === clip) { started.resolve(); await pending.promise; }
  });
  t.after(()=>{pending.resolve(); deck.stop();});
  const grant = await deck.update({action:'invite',ids:[clip,'review'],name:'Test',hours:2});
  if (!('link' in grant)) throw new Error('Missing invite');
  assert.equal(grant.invites[0].hours,2);
  const {origin,hash} = new URL(grant.link);
  const post = (path:string,body:object,token='') => fetch(origin+path,{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({invite:hash.slice(1),...body}),signal:AbortSignal.timeout(4000)});
  const {token} = await (await post('/pair',{code:grant.code})).json();
  const now = Date.now();
  let offset = 0;
  t.mock.method(Date,'now',()=>now+offset);
  const finishing = post('/press',{id:clip},token);
  await Promise.race([started.promise,finishing.then(()=>assert.fail('Clip did not wait'))]);
  offset += 1100;
  assert.equal((await post('/press',{id:clip},token)).status,409);
  assert.equal((await post('/press',{id:'review'},token)).status,200);
  pending.resolve();
  assert.equal((await finishing).status,200);
  assert.deepEqual(pressed,[clip,'review']);
});

test('local deck enforces invitation expiry, lockout, inbox consent and paired session expiry', async t => {
  const deck = createDecks(()=>[{id:'demo',label:'Demo'},{id:'inbox',label:'Inbox'}],async()=>{});
  t.after(()=>deck.stop());
  const now = Date.now();
  let elapsed = 0;
  t.mock.method(Date,'now',()=>now+elapsed);
  const invite = async (ids=['demo']) => {
    const grant = await deck.update({action:'invite',name:'Review',ids,hours:1});
    if (!('link' in grant)) throw new Error('Missing invitation.');
    const {origin,hash} = new URL(grant.link);
    const post = (path:string,fields:object,token='')=>fetch(origin+path,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({invite:hash.slice(1),...fields}),signal:AbortSignal.timeout(4000)});
    return {
      pair:(code=grant.code)=>post('/pair',{code}),
      state:(token:string)=>post('/state',{},token),
      page:()=>fetch(origin)
    };
  };
  const expired = await invite();
  const page = await expired.page();
  assert.equal(page.headers.get('cache-control'),'no-store');
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.equal(page.headers.get('x-frame-options'),'DENY');
  assert.match(page.headers.get('permissions-policy') || '',/microphone=\(\)/);
  assert.match(page.headers.get('permissions-policy') || '',/camera=\(\)/);
  assert.equal(page.headers.get('x-content-type-options'),'nosniff');
  assert.match(page.headers.get('content-security-policy') || '',/frame-ancestors 'none'/);
  await page.text();
  elapsed += 10*60_000;
  assert.equal((await expired.pair()).status,403);
  const locked = await invite();
  for (let n=0;n<5;n++) assert.equal((await locked.pair('invalid')).status,403);
  assert.equal((await locked.pair()).status,403);
  const reader = await invite(['inbox']);
  const operator = await invite();
  deck.notify('Before pairing');
  const readerToken = (await (await reader.pair()).json()).token;
  const operatorToken = (await (await operator.pair()).json()).token;
  assert.ok(readerToken && operatorToken);
  deck.notify('After pairing');
  const inbox = await (await reader.state(readerToken)).json();
  assert.deepEqual(inbox.messages.map((m:any)=>m.text),['After pairing']);
  assert.equal((await (await operator.state(operatorToken)).json()).messages,undefined);
  assert.equal((await reader.state(operatorToken)).status,403);
  assert.ok(deck.state().invites.every(i=>!('code' in i) && !('token' in i)));
  elapsed += 60*60_000;
  assert.equal((await reader.state(readerToken)).status,403);
  assert.equal(deck.state().invites.length,0);
});

test('isolated deck pairs once, restricts controls, then revokes', {timeout:80000}, async t => {
  let calls = 0;
  const deck = createDecks(() => [{id:'demo',label:'Test'},{id:'private',label:'Private'}],async id => { assert.equal(id,'demo'); calls++; });
  t.after(() => deck.stop());
  const result = await deck.update({action:'invite', public:process.env.ZZB_TEST_TUNNEL === 'yes',name:'Test',ids:['demo']});
  if (!('link' in result)) throw new Error('No link.');
  const {origin,hash} = new URL(result.link);
  if (process.env.ZZB_TEST_TUNNEL === 'yes') assert.ok(origin.endsWith('.trycloudflare.com'));
  if (process.env.ZZB_TEST_TUNNEL === 'yes') await new Promise(resolve => setTimeout(resolve,8000));
  const call = (path:string, args:object, token = '') => fetch(origin + path, {
    method:'POST', headers:{ Origin:origin, 'Content-Type':'application/json',Authorization:'Bearer '+token },
    body:JSON.stringify({invite:hash.slice(1),...args}),signal:AbortSignal.timeout(6000)
  });
  let ready = false, reason = '';
  for (let i=0; i<30; i++) {
    try {
      const page = await fetch(origin,{signal:AbortSignal.timeout(3500)});
      reason = 'HTTP '+page.status;
      if (page.ok && (await page.text()).includes('Pair this device')) { ready=true; break; }
    } catch (err:any) { reason = err.cause?.code ?? err.name; }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.ok(ready, 'Deck page unavailable: '+reason);
  assert.equal((await call('/state',{})).status,403);
  assert.equal((await call('/pair',{code:'wrong'})).status,403);
  const token = (await (await call('/pair',{code:result.code})).json()).token;
  assert.ok(token);
  assert.equal((await call('/pair',{code:result.code})).status,403);
  assert.equal((await call('/api/settings',{},token)).status,403);
  assert.equal((await call('/mcp',{},token)).status,403);
  const state = await (await call('/state',{},token)).json();
  assert.deepEqual(state.controls.map((c:any)=>c.id),['demo']);
  assert.equal((await call('/press',{id:'private'},token)).status,403);
  assert.equal((await call('/press',{id:'demo'},token)).status,200);
  assert.equal(calls,1);
  await deck.update({action:'revoke',id:hash.slice(1)});
  const revoked = await call('/state',{},token).catch(() => null);
  assert.ok(!revoked || !revoked.ok);
  deck.stop();
  assert.equal(deck.state().remote,'');
  await assert.rejects(fetch(result.local));
});

test('mock tunnel shares only the controller and edits each paired grant independently', async t => {
  const remote = 'https://fixture.trycloudflare.com';
  const stderr = new PassThrough();
  let destination = '', stopped = false;
  const proc = Object.assign(new EventEmitter(), {stderr, kill() { stopped = true; }});
  const launch = ((_file:string, args:string[]) => {
    assert.equal(args.at(-2),'--url');
    destination = args.at(-1)!;
    queueMicrotask(() => stderr.write(remote + ' Registered tunnel connection'));
    return proc;
  }) as unknown as typeof spawn;
  const pressed:string[] = [];
  const deck = createDecks(() => ['review','break','inbox'].map(id=>({id,label:id})),
    async id => { pressed.push(id); }, undefined, launch);
  t.after(()=>deck.stop());
  async function pair(name:string, ids:string[], online = true) {
    const grant = await deck.update({action:'invite',name,ids,public:online});
    if (!('link' in grant)) throw Error('Missing link');
    const {origin,hash} = new URL(grant.link);
    assert.equal(origin,online ? remote : grant.local);
    assert.equal(destination,grant.local);
    assert.match(destination,/^http:\/\/127\.0\.0\.1:\d+$/);
    const invite = hash.slice(1);
    const post = (path:string, fields:object, token='', source=origin) => fetch(grant.local+path,{
      method:'POST',headers:{Origin:source,Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({invite,...fields}),signal:AbortSignal.timeout(3000)});
    assert.equal((await post('/pair',{code:grant.code},'',online ? grant.local : remote)).status,403);
    const {token} = await (await post('/pair',{code:grant.code})).json();
    assert.ok(token);
    return {invite, state:()=>post('/state',{},token), press:(id:string)=>post('/press',{id},token),
      change:(ids:string[])=>deck.update({action:'permissions',id:invite,ids})};
  }
  const owner = await pair('My iPad',['break']);
  const mod = await pair('Chat mod',['review','inbox']);
  const local = await pair('Local',['inbox'],false);
  assert.equal(deck.state().relay,'connected');
  assert.deepEqual(deck.state().invites.map(i=>[i.name,i.public,i.paired]),
    [['My iPad',true,true],['Chat mod',true,true],['Local',false,true]]);
  assert.equal((await fetch(destination+'/api/decks')).status,403);
  deck.notify('First');
  const before = await (await mod.state()).json();
  assert.equal(before.messages.length,1);
  await assert.rejects(mod.change([]));
  await assert.rejects(mod.change(['unknown']));
  await mod.change(['break']);
  assert.equal((await mod.press('review')).status,403);
  assert.equal((await mod.press('break')).status,200);
  assert.equal((await owner.press('review')).status,403);
  assert.equal((await owner.press('break')).status,200);
  assert.deepEqual(pressed,['break','break']);
  await mod.change(['inbox']);
  const after = await (await mod.state()).json();
  assert.equal(after.expires,before.expires);
  assert.deepEqual(after.messages,[]);
  await deck.update({action:'revoke',id:mod.invite});
  assert.equal((await mod.state()).status,403);
  assert.equal((await owner.state()).status,200);
  assert.equal(stopped,false);
  await deck.update({action:'revoke',id:owner.invite});
  assert.equal(stopped,true);
  assert.equal(deck.state().remote,'');
  assert.equal((await local.state()).status,200);
  await deck.update({action:'stop'});
  assert.equal(deck.state().local,'');
  await assert.rejects(fetch(destination));
});

test('failed relay startup closes the unused listener and permits local retry', async t => {
  const launch = (() => {
    const proc = new EventEmitter();
    queueMicrotask(() => proc.emit('error', new Error('missing')));
    return proc;
  }) as unknown as typeof spawn;
  const deck = createDecks(()=>[{id:'review',label:'Review'}],async()=>{},undefined,launch);
  t.after(()=>deck.stop());
  const invite = {action:'invite',name:'Tablet',ids:['review']};
  await assert.rejects(deck.update({...invite,public:true}),/cloudflared/);
  assert.equal(deck.state().local,'');
  assert.equal(deck.state().invites.length,0);
  const result = await deck.update(invite);
  assert.equal(result.invites[0].hours,1);
  assert.equal(result.invites[0].public,false);
});
