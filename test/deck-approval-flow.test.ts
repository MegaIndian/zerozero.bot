import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecks } from '../src/decks.ts';

test('only the local owner can decide requests from a paired deck',async t=>{
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const pressed:string[] = [];
  const review = 'twitch:review:1';
  const held = {id:'twitch:allow:1',label:'Allow',value:'held message'};
  const sound = {id:'sound:bell',label:'Bell'};
  const ids = [review,sound.id];
  let live = true;
  const deck = createDecks(()=>[{id:review,label:'Review'},sound,{id:'action:other',label:'Other'}],
    async id=>{ pressed.push(id); },
    selected=>[...(selected.includes(review) && live ? [held] : []),sound]);
  t.after(()=>deck.stop());
  const result = await deck.update({action:'invite',name:'Tablet',ids,role:'owner',confirmSensitive:true});
  if (!('link' in result) || !('code' in result)) throw Error();
  const invite = new URL(result.link).hash.slice(1);
  const post = (path:string,body:object,token='')=>fetch(result.local+path,{
    method:'POST', headers:{Origin:result.local,'Content-Type':'application/json',Connection:'close',
      ...(token ? {Authorization:'Bearer '+token} : {})},
    body:JSON.stringify({invite,...body}),signal:AbortSignal.timeout(3000)
  });
  const {token} = await (await post('/pair',{code:result.code})).json();
  const request = async ()=>{
    now += 1001;
    const state = await (await post('/state',{},token)).json();
    const remote = await (await post('/press',{id:held.id},token)).json();
    assert.deepEqual(remote,{...state,pending:true});
    assert.equal('approvals' in remote,false);
    const owner = deck.state();
    assert.equal(owner.approvals.length,1);
    assert.equal(owner.approvals[0].context,held.value);
    assert.ok(!JSON.stringify(owner.audit).includes(held.value));
    return owner.approvals[0].id;
  };
  assert.equal((await post('/press',{id:'action:other'},token)).status,403);
  await post('/press',{id:sound.id},token);
  const id = await request();
  assert.equal((await post('/approve',{id},token)).status,403);
  assert.deepEqual(pressed,[sound.id]);
  await deck.update({action:'approve',id});
  await assert.rejects(deck.update({action:'approve',id}));
  const denied = await request();
  await deck.update({action:'deny',id:denied});
  await assert.rejects(deck.update({action:'approve',id:denied}));
  const stale = await request();
  live = false;
  await assert.rejects(deck.update({action:'approve',id:stale}));
  live = true;
  const edited = await request();
  await deck.update({action:'permissions',id:invite,ids,role:'trusted'});
  await assert.rejects(deck.update({action:'approve',id:edited}));
  assert.equal(deck.state().invites[0].confirmSensitive,true);
  const expired = await request();
  now += 60000;
  await assert.rejects(deck.update({action:'approve',id:expired}));
  const decisions = deck.state().audit.map(row=>row.detail);
  for (const detail of ['Approved','Denied','Approval expired','Control unavailable','Approval cancelled'])
    assert.ok(decisions.includes(detail));
  const revoked = await request();
  // Keep a second invite alive to test revocation independently of stop.
  await deck.update({action:'invite',name:'Backup',ids});
  await deck.update({action:'revoke',id:invite});
  await assert.rejects(deck.update({action:'approve',id:revoked}));
  assert.deepEqual(deck.state().approvals,[]);
  assert.deepEqual(pressed,[sound.id,held.id]);
});
