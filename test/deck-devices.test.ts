import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { spawn } from 'node:child_process';
import { createDecks } from '../src/decks.ts';

function setup(t:TestContext) {
  const relay = Object.assign(new EventEmitter(),{stderr:new PassThrough(),kill() {}});
  const launch = (() => {
    queueMicrotask(()=>relay.stderr.write('https://fixture.trycloudflare.com Registered tunnel connection'));
    return relay;
  }) as unknown as typeof spawn;
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const pressed:string[] = [];
  const deck = createDecks(()=>[{id:'action:1',label:'Show'},{id:'sound:bell',label:'Bell'}],
    async id=>{pressed.push(id);},undefined,launch);
  t.after(()=>deck.stop());
  async function invite(options:object={}) {
    const grant = await deck.update({action:'invite',name:'Tablet',ids:['action:1'],...options});
    assert.ok('link' in grant);
    const {origin,hash} = new URL(grant.link);
    const id = hash.replace(/^#(public:)?/,'');
    function post(path:string, fields:object={}, cookie='', token='', source=origin) {
      return fetch(grant.local+path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json',
        ...(cookie && {Cookie:cookie}),...(token && {Authorization:'Bearer '+token})},
        body:JSON.stringify({invite:id,...fields}),signal:AbortSignal.timeout(3000)});
    }
    async function pair(remember=true) {
      assert.ok('code' in grant);
      const response = await post('/pair',{code:grant.code,remember});
      const header = response.headers.get('set-cookie')!;
      const data = await response.json();
      assert.equal(response.status,200);
      assert.match(header,/; Path=\/renew; HttpOnly; SameSite=Strict/);
      assert.equal(header.includes('; Secure'),origin.startsWith('https:'));
      assert.equal(header.includes('Max-Age='),remember);
      assert.equal(data.ttl,300000);
      const cookie = header.split(';')[0];
      assert.ok(!JSON.stringify(data).includes(cookie.split('=')[1]));
      return {cookie,token:data.token};
    }
    return {post,pair,id,grant};
  }
  return {deck,relay,invite,pressed,advance:(ms:number)=>{now+=ms;}};
}

test('short access renews only through the matching browser cookie, without extending the owner deadline',async t=>{
  const {deck,invite,advance,pressed} = setup(t);
  const a = await invite(), b = await invite();
  const {cookie,token} = await a.pair();
  const other = await b.pair(false);
  const deadline = deck.state().invites[0].expires;
  assert.equal((await a.post('/renew',{},other.cookie)).status,403);
  assert.equal((await b.post('/renew',{},cookie)).status,403);
  assert.equal((await a.post('/renew',{},'',token)).status,403);
  assert.equal((await a.post('/state',{},cookie)).status,403);
  assert.equal((await a.post('/renew',{},cookie,'','https://other.invalid')).status,403);
  assert.equal((await b.post('/renew',{},other.cookie)).status,200);
  advance(300000);
  assert.equal((await a.post('/press',{id:'action:1'},cookie,token)).status,403);
  assert.deepEqual(pressed,[]);
  const renewed = await (await a.post('/renew',{},cookie)).json();
  assert.ok(renewed.remembered && renewed.token !== token);
  assert.deepEqual(deck.state().invites.map(i=>i.trusted),[true,false]);
  await deck.update({action:'permissions',id:a.id,ids:['sound:bell']});
  assert.equal((await a.post('/press',{id:'action:1'},'',renewed.token)).status,403);
  assert.equal((await a.post('/press',{id:'sound:bell'},'',renewed.token)).status,200);
  assert.deepEqual(pressed,['sound:bell']);
  assert.equal(deck.state().invites[0].expires,deadline);
  const snapshot = JSON.stringify(deck.state());
  for (const value of [cookie.split('=')[1],token,renewed.token]) assert.ok(!snapshot.includes(value));
  advance(3300000-1000);
  const last = await (await a.post('/renew',{},cookie)).json();
  assert.equal(last.ttl,1000);
  advance(1000);
  assert.equal((await a.post('/renew',{},cookie)).status,403);
  assert.equal((await a.post('/state',{},'',last.token)).status,403);
});

test('forget and owner revoke invalidate all tabs and pending decisions for only one grant',async t=>{
  const {deck,invite,pressed} = setup(t);
  const a = await invite({role:'moderator',confirmSensitive:true}), b = await invite();
  const {cookie,token} = await a.pair();
  const second = await (await a.post('/renew',{},cookie)).json();
  const other = await b.pair();
  const response = await (await a.post('/press',{id:'action:1'},'',token)).json();
  assert.ok(response.pending && response.controls.length);
  const request = deck.pendingApprovals()[0];
  assert.equal((await a.post('/renew/forget',{},other.cookie,other.token)).status,403);
  const forget = await a.post('/renew/forget',{},cookie);
  assert.match(forget.headers.get('set-cookie')!,/Max-Age=0/);
  assert.equal(deck.state().audit[0].device,'Tablet');
  assert.deepEqual(deck.pendingApprovals(),[]);
  await assert.rejects(deck.update({action:'approve',id:request.id}));
  assert.deepEqual(pressed,[]);
  for (const access of [token,second.token]) assert.equal((await a.post('/state',{},'',access)).status,403);
  assert.equal((await a.post('/renew',{},cookie)).status,403);
  assert.equal((await b.post('/renew',{},other.cookie)).status,200);
  await invite();
  await deck.update({action:'revoke',id:b.id});
  assert.equal((await b.post('/renew',{},other.cookie)).status,403);
  assert.equal((await b.post('/state',{},'',other.token)).status,403);
});

test('simulated HTTPS relay isolates audience, private and local grants and drops trust on exit',async t=>{
  const {deck,invite,relay,advance} = setup(t);
  const local = await invite();
  const privateDeck = await invite({public:true,hours:0,longAccessConfirmed:true});
  const audience = await invite({public:true,audience:true,audienceConfirmed:true,ids:['sound:bell']});
  const {cookie} = await privateDeck.pair();
  const session = await local.pair();
  assert.equal((await privateDeck.post('/renew',{},cookie,'',privateDeck.grant.local)).status,403);
  for (const path of ['/pair','/renew','/renew/forget'])
    assert.equal((await audience.post(path,{audience:true,remember:true},cookie)).status,403);
  advance(600000);
  assert.equal((await privateDeck.post('/renew',{},cookie)).status,200);
  relay.emit('exit',1);
  assert.equal((await privateDeck.post('/renew',{},cookie)).status,403);
  assert.equal((await local.post('/renew',{},session.cookie)).status,200);
  deck.stop();
  assert.equal(deck.state().invites.length,0);
  assert.equal(deck.state().local,'');
});
