import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDecks } from '../src/decks.ts';
import { openDeckAudit } from '../src/deck-audit.ts';

const folder = () => mkdtempSync(join(tmpdir(),'deck-test-'));
const controls = () => [
  {id:'sound:bell',label:'Play bell',value:'private value'},
  {id:'signal:0',label:'Mark highlight'}, {id:'inbox',label:'Inbox'},
  {id:'action:1',label:'https://private.invalid'}, {id:'twitch:clip:1',label:'Clip'},
  {id:'sound:custom',label:'Custom'}, {id:'signal:4',label:'Other'}
];
const invite = {action:'invite',name:'Tablet',ids:['sound:bell']};
const audience = {...invite,public:true,audience:true,audienceConfirmed:true};
function fixture(t:TestContext, press = async (_id:string)=>{}, dir = folder()) {
  const proc = Object.assign(new EventEmitter(),{stderr:new PassThrough(),kill(){}});
  const launch = (() => {
    queueMicrotask(()=>proc.stderr.write('https://mock.trycloudflare.com Registered tunnel connection'));
    return proc;
  }) as unknown as typeof spawn;
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const profile = {dir};
  const deck = createDecks(controls,press,undefined,launch,()=>profile.dir);
  t.after(()=>deck.stop());
  async function grant(input:object) {
    const response = await deck.update(input);
    if (!('link' in response)) throw Error();
    const {origin,hash} = new URL(response.link);
    const id = hash.replace(/^#(public:)?/,'');
    const post = (path:string,fields:object={},token='')=>fetch(response.local+path,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Connection:'close',
        ...(token ? {Authorization:'Bearer '+token} : {})},
      body:JSON.stringify({invite:id,...fields}),signal:AbortSignal.timeout(3000)});
    return {id,response,post,async pair() {
      if (!('code' in response)) throw Error();
      return (await (await post('/pair',{code:response.code})).json()).token as string;
    }};
  }
  return {deck,grant,proc,profile,advance:(ms:number)=>{now+=ms;}};
}

test('long access requires consent and starts at pairing, never extending the invite',async t=>{
  const {deck,grant,advance} = fixture(t);
  for (const hours of [0,24]) {
    for (const longAccessConfirmed of [undefined,'true',1,false])
      await assert.rejects(grant({...invite,hours,longAccessConfirmed}),/Confirm/);
  }
  assert.equal(deck.state().local,'');
  for (const hours of [12,24,0]) {
    const item = await grant({...invite,hours,longAccessConfirmed:hours!==12});
    assert.equal(item.response.invites[0].expires,Date.now()+600000);
    advance(599999);
    const token = await item.pair();
    const expires = hours ? Date.now()+hours*3600000 : null;
    assert.equal(deck.state().invites[0].expires,expires);
    assert.equal((await (await item.post('/state',{},token)).json()).expires,expires);
    advance((hours || 1000)*3600000);
    if (hours) {
      assert.equal((await item.post('/state',{},token)).status,403);
      assert.equal(deck.state().audit[0].event,'expired');
    } else {
      assert.equal((await item.post('/state',{},token)).status,403);
      assert.equal(deck.state().invites[0].expires,null);
      await deck.update({action:'revoke',id:item.id});
      assert.equal(deck.state().audit[0].event,'revoked');
    }
  }
});

test('audience grants have separate consent, safe controls, shared cooldown and no pairing',async t=>{
  const pressed:string[] = [];
  const {deck,grant,advance,proc} = fixture(t,async id=>{pressed.push(id);});
  for (const change of [{public:false},{audienceConfirmed:'true'},{hours:0},{hours:24}])
    await assert.rejects(grant({...audience,...change}),/Confirm/);
  const unsafe = controls().slice(2);
  for (const c of unsafe) await assert.rejects(grant({...audience,ids:[c.id]}));
  const a = await grant(audience);
  const b = await grant({...audience,hours:0,longAccessConfirmed:true});
  assert.equal(a.response.link,a.response.remote+'/#public:'+a.id);
  assert.ok(!('code' in a.response));
  assert.equal(a.response.invites[0].audience,true);
  const privateDeck = await grant({...invite,public:true});
  const token = await privateDeck.pair();
  const fields = {audience:true,id:'sound:bell'};
  assert.equal((await privateDeck.post('/state',fields)).status,403);
  assert.equal((await a.post('/state',{},token)).status,403);
  assert.equal((await a.post('/pair',fields)).status,403);
  const state = await (await a.post('/state',fields)).json();
  assert.deepEqual(state.controls,[{id:'sound:bell',label:'Play bell'}]);
  assert.deepEqual(Object.keys(state).sort(),['controls','expires','name']);
  for (const c of unsafe) {
    await assert.rejects(deck.update({action:'permissions',id:a.id,ids:[c.id]}));
    assert.equal((await a.post('/press',{...fields,id:c.id})).status,403);
  }
  assert.equal((await a.post('/press',fields)).status,200);
  assert.equal((await b.post('/press',fields)).status,409);
  assert.equal(deck.state().audit.filter(e=>e.result==='denied').length,2);
  advance(3000);
  await deck.update({action:'permissions',id:b.id,ids:['signal:0']});
  assert.equal((await b.post('/press',{...fields,id:'signal:0'})).status,200);
  assert.deepEqual(pressed,['sound:bell','signal:0']);
  // Each POST closes its connection. A reconnect to the same relay keeps the original token.
  proc.stderr.write('Retrying connection');
  proc.stderr.write('Registered tunnel connection');
  assert.equal((await privateDeck.post('/state',{},token)).status,200);
  advance(3600000);
  assert.equal((await a.post('/state',fields)).status,403);
  assert.equal((await b.post('/state',fields)).status,200);
  proc.emit('exit',1);
  assert.equal(deck.state().audit[0].event,'relay disconnected');
  assert.equal(deck.state().invites.length,0);
});

test('owner history survives restart with distinct sessions and no private payloads',async t=>{
  const {deck,grant,advance,profile} = fixture(t,async id=>{
    advance(30);
    if (id==='action:1') throw Error('private error');
  });
  const a = await grant({...invite,ids:['sound:bell','inbox']});
  const b = await grant(invite);
  const token = await a.pair();
  deck.notify('private chat');
  assert.equal((await a.post('/press',{id:'private request'},token)).status,403);
  const view = await (await a.post('/press',{id:'sound:bell'},token)).json();
  assert.equal(view.audit,undefined);
  assert.equal(view.messages[0].text,'private chat');
  assert.equal((await a.post('/press',{id:'sound:bell'},token)).status,409);
  advance(1000);
  await deck.update({action:'permissions',id:a.id,ids:['action:1']});
  assert.equal((await a.post('/press',{id:'action:1'},token)).status,409);
  deck.stop();
  const audit = openDeckAudit(profile.dir).state().audit;
  assert.deepEqual(JSON.parse(JSON.stringify(deck.state().audit)),audit);
  assert.equal(new Set(audit.map(e=>e.session)).size,2);
  assert.equal(audit[0].event,'stopped');
  assert.match(audit.find(e=>e.event==='permissions')!.detail!,/Removed: Play bell, Inbox/);
  const presses = audit.filter(e=>e.event==='button');
  assert.deepEqual(presses.map(e=>e.result),['failed','started','denied','success','started','denied']);
  assert.equal(presses[3].control,'Play bell');
  assert.equal(presses[3].detail,'30 ms');
  assert.equal(presses[3].time,presses[4].time+30);
  const disk = readFileSync(join(profile.dir,'deck-audit.sqlite'),'utf8');
  for (const value of [a.id,b.id,token,'private chat','private request','private value','private error','https://',
    'code' in a.response ? a.response.code : '']) assert.ok(!disk.includes(value));
});

test('late completions and stop stay with the original profile',async t=>{
  const started = Promise.withResolvers<void>(), done = Promise.withResolvers<void>();
  const {deck,grant,profile} = fixture(t,async()=>{started.resolve();await done.promise;});
  const dir = profile.dir;
  const a = await grant(invite);
  const pending = a.post('/press',{id:'sound:bell'},await a.pair()).catch(()=>null);
  await started.promise;
  profile.dir = folder();
  deck.stop();
  assert.deepEqual(deck.state().audit,[]);
  done.resolve();
  await pending;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(deck.state().audit,[]);
  assert.deepEqual(openDeckAudit(dir).state().audit.slice(0,3).map(e=>e.result),['success','success','started']);
  assert.equal(openDeckAudit(dir).state().audit[1].event,'stopped');
});

test('disk failures preserve live history and allow revocation and recovery',async t=>{
  const dir = folder();
  const path = join(dir,'deck-audit.json');
  writeFileSync(path,'incomplete');
  const {deck,grant} = fixture(t,async()=>{},dir);
  const a = await grant(invite);
  assert.equal(deck.state().auditSaved,false);
  await deck.update({action:'revoke',id:a.id});
  assert.equal(deck.state().invites.length,0);
  assert.equal(readFileSync(path,'utf8'),'incomplete');
  renameSync(path,path+'.broken');
  await grant(invite);
  assert.equal(deck.state().auditSaved,true);
  assert.deepEqual(openDeckAudit(dir).state().audit.map(e=>e.event),['invite','revoked','invite']);
});

test('audience events cannot displace the most recent 200 private entries',()=>{
  const log = openDeckAudit();
  const start = Date.now()-600;
  for (let time=0;time<600;time++) log.record({time:start+time,name:'Test',session:'a'.repeat(24),public:true,
    audience:time>=300,event:'button',result:'success'});
  const {audit} = log.state();
  assert.equal(audit.length,250);
  assert.equal(audit.filter(e=>e.audience).length,50);
  assert.equal(audit.at(-1)?.time,start+100);
});
