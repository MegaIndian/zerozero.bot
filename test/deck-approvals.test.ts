import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeckApprovals, deckRole } from '../src/deck-approvals.ts';

const grant = () => ({name:'Tablet',audience:false,confirmSensitive:true,expires:null as number|null});
const button = {id:'action:1',label:'Start'};
const fail = async () => { throw new Error('Unexpected execution'); };

function fixture() {
  const log:string[][] = [];
  const queue = createDeckApprovals<ReturnType<typeof grant>>((_,detail,label)=>log.push([detail,label]));
  return {queue,log};
}

test('only opted-in private grants queue sensitive controls, regardless of role',()=>{
  const {queue} = fixture();
  assert.equal(deckRole('owner',false),'owner');
  assert.equal(deckRole('owner',true),'audience');
  assert.equal(deckRole(['owner'],false),'custom');
  const device = grant();
  for (const id of ['sound:bell','sound:clip-1','signal:0','inbox'])
    assert.equal(queue.request(device,{...button,id}),false);
  for (const id of ['action:1','count:1:-1','alerts:clear','alerts:toggle','twitch:allow:1','twitch:deny:1','twitch:clip:1']) {
    const control = {...button,id};
    assert.equal(queue.request({...device,confirmSensitive:false},control),false);
    assert.equal(queue.request({...device,audience:true},control),false);
    assert.equal(queue.request(device,control),true);
  }
  assert.equal(queue.list().length,7);
});

test('requests belong to grant objects, repeated taps keep the deadline and expiry consumes them',async t=>{
  let now = 1000;
  t.mock.method(Date,'now',()=>now);
  const {queue,log} = fixture();
  const first = grant(), second = grant();
  queue.request(first,button);
  const [original] = queue.list();
  assert.equal(original.expires,61000);
  now++;
  queue.request(first,button);
  queue.request(second,button);
  assert.deepEqual(queue.list()[0],original);
  const other = queue.list()[1];
  queue.clear(second);
  assert.deepEqual(queue.list(),[original]);
  await assert.rejects(queue.decide(other.id,true,()=>[button],fail),/pending/);
  now = original.expires;
  await assert.rejects(queue.decide(original.id,true,()=>[button],fail),/pending/);
  assert.deepEqual(log.map(row=>row[0]),['Approval requested','Approval requested','Approval cancelled','Approval expired']);
  queue.request({...first,expires:now+100},button);
  assert.equal(queue.list()[0].expires,now+100);
  queue.clear();
  assert.deepEqual(queue.list(),[]);
});

test('owner sees bounded context and decisions require the same current target',async ()=>{
  const {queue,log} = fixture();
  const device = grant();
  const held = {id:'twitch:allow:1',label:'Allow',value:'held text'.repeat(50)};
  const other = {...held,id:'twitch:allow:2',value:'other'};
  queue.request(device,held);
  queue.request(device,other);
  const [first,second] = queue.list();
  assert.deepEqual(first,{id:first.id,name:'Tablet',control:'Allow',expires:first.expires,context:held.value.slice(0,300)});
  assert.equal(second.context,'other');
  await assert.rejects(queue.decide(first.id,true,()=>[other,{...held,value:'changed'}],fail),/available/);
  await queue.decide(second.id,false,()=>assert.fail(),fail);
  await assert.rejects(queue.decide(second.id,true,()=>[other],fail),/pending/);
  assert.deepEqual(log.slice(-2),[['Control unavailable','Allow'],['Denied','Allow']]);
  assert.doesNotMatch(JSON.stringify(log),/held text|other|twitch:/);
});

test('reauthorization fails closed and failed or concurrent executions cannot replay',async ()=>{
  const {queue,log} = fixture();
  const device = grant();
  function enqueue() {
    queue.request(device,button);
    return queue.list()[0].id;
  }
  for (const available of [()=>[],()=>[{...button,label:'Changed'}],()=>{throw Error('private');}]) {
    const id = enqueue();
    await assert.rejects(queue.decide(id,true,available,fail),/available/);
    await assert.rejects(queue.decide(id,true,()=>[button],fail),/pending/);
  }
  const id = enqueue();
  let presses = 0;
  const run = queue.decide(id,true,g=>{
    assert.equal(g,device);
    return [button];
  },async (g,c)=>{
    assert.equal(g,device);
    assert.equal(c,button);
    presses++;
    await assert.rejects(queue.decide(id,true,()=>[button],fail),/pending/);
    throw Error('failed press');
  });
  await assert.rejects(run,/failed press/);
  await assert.rejects(queue.decide(id,true,()=>[button],fail),/pending/);
  assert.equal(presses,1);
  assert.deepEqual(log.at(-1),['Approved','Start']);
});
