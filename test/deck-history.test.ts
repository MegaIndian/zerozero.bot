import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDeckAudit, type AuditEntry } from '../src/deck-audit.ts';

const folder = () => mkdtempSync(join(tmpdir(),'deck-history-'));
const day = 86400000;
function event(fields:Partial<AuditEntry>={}):AuditEntry {
  return {time:Date.now(),session:'a'.repeat(24),name:'Tablet',audience:false,public:true,
    event:'button',control:'Bell',result:'success',...fields};
}
const forever = {privateDays:0,publicDays:0,confirm:true};

test('paged export includes all retained rows, even with identical times and new events',()=>{
  const dir = folder();
  const log = openDeckAudit(dir);
  const time = Date.now();
  // Exercise a large import without relying on the old preview limit.
  const rows = Array.from({length:603},(_,i)=>event({time,name:'Deck '+i,audience:i%2===0}));
  writeFileSync(join(dir,'deck-audit.json'),JSON.stringify(rows));
  assert.equal(log.state().audit.length,250);
  assert.equal(log.state().audit.filter(row=>row.audience).length,50);
  const restored = openDeckAudit(dir);
  let page = restored.query();
  assert.equal(page.rows.length,100);
  const all = [...page.rows];
  restored.record(event());
  while (page.nextCursor !== null) {
    page = restored.query({cursor:page.nextCursor});
    all.push(...page.rows);
  }
  assert.deepEqual(all,rows);
  assert.equal(restored.query({scope:'public'}).rows[0].name,'Deck 0');
  assert.equal(restored.query({scope:'private'}).rows[0].name,'Tablet');
  assert.deepEqual(openDeckAudit(folder()).query().rows,[]);
});

test('normal writes exceed both preview limits and survive restart',()=>{
  const dir = folder();
  const log = openDeckAudit(dir);
  log.setRetention(forever);
  for (let i=0;i<310;i++) log.record(event({audience:i<60,name:'Deck '+i}));
  const restored = openDeckAudit(dir);
  assert.equal(restored.query({scope:'public'}).rows.length,60);
  assert.equal(restored.query({q:'Deck 0'}).rows[0].name,'Deck 0');
  assert.equal(restored.query({scope:'private',q:'Deck 60'}).rows[0].name,'Deck 60');
});

test('search uses literal text and inclusive start, exclusive end',()=>{
  const log = openDeckAudit();
  const time = Date.now();
  log.record(event({time:time-1}));
  const match = event({time,name:'Operator',device:'Phone',control:'Sound 100%',result:'denied'});
  log.record(match);
  log.record(event({time:time+1}));
  for (const q of ['oPERator','phone','100%','denied','button'])
    assert.deepEqual(log.query({from:time,to:time+1,q}).rows,[match]);
  for (const input of [{cursor:0},{from:time,to:time},{q:42},{scope:'other'},{to:1.5}])
    assert.throws(()=>log.query(input as any),/Check/);
});

test('independent policies expire only audience links and never revive imported rows',t=>{
  const dir = folder();
  const file = join(dir,'deck-audit.json');
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const privateRow = event();
  const snapshot = JSON.stringify([event({audience:true}),privateRow]);
  writeFileSync(file,snapshot);
  const log = openDeckAudit(dir);
  assert.deepEqual(log.query().retention,{privateDays:90,publicDays:90});
  assert.equal(existsSync(file),false);
  now += 8*day;
  const shorter = {...forever,publicDays:7};
  assert.throws(()=>log.setRetention({...shorter,confirm:false}),/Confirm/);
  assert.throws(()=>log.setRetention({...shorter,privateDays:8}),/Choose/);
  assert.equal(log.query().rows.length,2);
  assert.deepEqual(log.setRetention(shorter).rows,[privateRow]);
  writeFileSync(file,snapshot); // Simulate a crash after COMMIT but before legacy cleanup.
  now += 500*day;
  const restarted = openDeckAudit(dir);
  assert.deepEqual(restarted.query().retention,{privateDays:0,publicDays:7});
  assert.deepEqual(restarted.setRetention(forever).rows,[privateRow]);
  assert.equal(existsSync(file),false);
  restarted.record(event({audience:true}));
  now += 600*day;
  assert.equal(openDeckAudit(dir).query().rows.length,2);
  assert.deepEqual(openDeckAudit(folder()).query().retention,{privateDays:90,publicDays:90});
});

test('default expiry runs before extending retention, even without another press',t=>{
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const log = openDeckAudit(folder());
  log.record(event());
  now += 90*day;
  assert.equal(log.state().audit.length,1);
  now++;
  assert.deepEqual(log.setRetention(forever).rows,[]);
  const lock = new DatabaseSync(join(log.dir!,'deck-audit.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    assert.deepEqual(log.state().audit,[]);
  } finally { lock.close(); }
});

test('a locked database preserves pending writes and refuses settings changes',()=>{
  const dir = folder();
  const log = openDeckAudit(dir);
  log.record(event());
  const lock = new DatabaseSync(join(dir,'deck-audit.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    log.record(event({name:'Second'}));
    assert.equal(log.state().auditSaved,false);
    assert.equal(log.state().audit.length,2);
    assert.throws(()=>log.setRetention(forever),/disk space/);
  } finally { lock.close(); }
  assert.equal(log.query().retention.privateDays,90);
  assert.deepEqual(openDeckAudit(dir).query().rows.map(r=>r.name),['Second','Tablet']);
});

test('malformed imports stay untouched and untrusted fields never enter storage',()=>{
  const dir = folder();
  const path = join(dir,'deck-audit.json');
  const snapshot = JSON.stringify([event(),event({detail:'private input'})]);
  writeFileSync(path,snapshot);
  const log = openDeckAudit(dir);
  assert.equal(log.state().auditSaved,false);
  assert.equal(readFileSync(path,'utf8'),snapshot);
  assert.throws(()=>log.query(),/disk space/);
  const other = openDeckAudit(folder());
  other.record(event({device:'token abc'}));
  other.record(event({detail:'private input'}));
  other.record({...event(),message:'private input'} as AuditEntry);
  assert.deepEqual(other.query().rows,[]);
})

test('owner loopback enforces profile and origin, paginates and saves policy',async t=>{
  const dir = folder();
  writeFileSync(join(dir,'features.json'),JSON.stringify({decks:true,onstream:true}));
  writeFileSync(join(dir,'deck-audit.json'),JSON.stringify(Array.from({length:251},()=>event())));
  const probe = createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw Error();
  const origin = 'http://127.0.0.1:'+address.port;
  probe.close();
  await once(probe,'close');
  const child = spawn(process.execPath,['src/server.ts','--no-open'],{
    env:{...process.env,PORT:String(address.port),ZEROZERO_BOT_DATA:dir,
      ZZB_SECRET_SERVICE:'DeckFixture-'+randomUUID(),ZZB_OBS_CONFIG:join(dir,'obs')},
    stdio:['ignore','pipe','pipe'],windowsHide:true
  });
  t.after(async()=>{
    if (child.exitCode===null && child.signalCode===null) {
      const closed = once(child,'exit');
      child.kill();
      await closed;
    }
  });
  let output = '';
  child.stdout.on('data',chunk=>{output+=chunk;});
  child.stderr.resume();
  // Never send requests to an unrelated listener if another process won the port.
  for (let i=0;i<150 && child.exitCode===null && !output.includes('is running: '+origin+' ');i++) await delay(100);
  assert.ok(output.includes('is running: '+origin+' '));
  const url = origin+'/api/decks';
  const post = (data:object,site=origin)=>fetch(url,{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},
    body:JSON.stringify({profile:'stream',action:'history',...data})});
  assert.equal((await post({},'https://example.invalid')).status,403);
  assert.equal((await post({profile:'test'})).status,400);
  assert.deepEqual(await (await fetch(url+'?approvals=1')).json(),{profile:'stream',approvals:[]});
  const first = await (await post({})).json();
  assert.equal(first.rows.length,100);
  const next = await (await post({cursor:first.nextCursor})).json();
  assert.equal(next.rows.length,100);
  assert.equal((await (await post({cursor:next.nextCursor})).json()).rows.length,51);
  assert.equal((await post({action:'retention',...forever,confirm:false})).status,400);
  assert.equal((await post({action:'retention',...forever})).status,200);
  assert.deepEqual(openDeckAudit(dir).query().retention,{privateDays:0,publicDays:0});
  const invite = await (await post({action:'invite',name:'Console',ids:['sound:bell']})).json();
  assert.equal(invite.audit.length,250);
  assert.equal((await fetch(invite.local+'/api/decks')).ok,false);
  assert.equal((await post({action:'stop'})).status,200);
  const filtered = await (await post({q:'Console'})).json();
  assert.deepEqual(filtered.rows.map((r:AuditEntry)=>r.event),['stopped','invite']);
})
