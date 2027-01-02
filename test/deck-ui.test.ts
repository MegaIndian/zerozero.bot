import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { type spawn } from 'node:child_process';
import { createDecks } from '../src/decks.ts';

const controls = [{id:'sound:bell',label:'Bell'}, {id:'inbox',label:'Messages'}];
function fixture(extra:typeof controls=[], press=async (_id:string)=>{}) {
  const launch = () => {
    const child = Object.assign(new EventEmitter(), {stderr:new PassThrough(), kill() {}});
    setImmediate(() => child.stderr.write('https://test.trycloudflare.com Registered tunnel connection'));
    return child;
  };
  return createDecks(() => [...controls,...extra], press, undefined, launch as unknown as typeof spawn);
}

function storage() {
  const items = new Map<string,string>();
  return {items, getItem:(k:string)=>items.get(k) ?? null, setItem:(k:string,v:string)=>items.set(k,v),
    removeItem:(k:string)=>items.delete(k)};
}

// Run the controller script against a real loopback deck. Simulate only the
// browser surface, transient connectivity and the relay's origin forwarding.
function controller(deck:ReturnType<typeof fixture>, link:string, cookies=storage(), localStorage=storage()) {
  const nodes = new Map<string,any>();
  const node = (key:string) => {
    if (!nodes.has(key)) nodes.set(key, {querySelector:node, dataset:{}, replaceChildren(...items:any[]) { this.items = items; }});
    return nodes.get(key);
  };
  const calls:string[] = [];
  let offline = false, pending:Promise<void> | undefined;
  const origin = new URL(link).origin;
  const sessionStorage = storage();
  const online:any = {};
  const timers:Array<()=>void> = [];
  const fetchDeck = async (path:string, options:RequestInit) => {
    calls.push(path);
    if (offline) return new Response('Temporary relay outage',{status:403});
    if (link.includes('#public:')) {
      assert.equal(new Headers(options.headers).has('Authorization'),false);
      assert.equal(JSON.parse(String(options.body)).audience,true);
    }
    const headers = new Headers(options.headers);
    headers.set('Origin',origin);
    if (path.startsWith('/renew') && options.credentials !== 'omit')
      headers.set('Cookie',[...cookies.items.values()].join('; '));
    const response = await fetch(deck.state().local + path, {...options,headers});
    const cookie = response.headers.get('set-cookie');
    if (cookie) {
      const key = cookie.split('=')[0];
      if (cookie.includes('Max-Age=0')) cookies.removeItem(key);
      else cookies.setItem(key,cookie.split(';')[0]);
    }
    return response;
  };
  runInNewContext(readFileSync(new URL('../public/remote.js',import.meta.url),'utf8'), {
    document:{querySelector:node,createElement:(tag:string)=>node('new-'+tag+'-'+nodes.size),addEventListener(){}},
    window:{addEventListener:(event:string,fn:()=>void)=>{online[event]=fn;}},
    location:new URL(link), fetch:(...args:Parameters<typeof fetchDeck>)=>{
      const response=fetchDeck(...args);
      pending=response.then(r=>r.clone().text()).then(()=>new Promise<void>(resolve=>setImmediate(resolve)));
      return response;
    }, sessionStorage,localStorage,AbortSignal,Date,setInterval(){},setTimeout:(fn:()=>void)=>timers.push(fn)
  });
  async function ready() {
    let previous;
    do { previous=pending; await previous; } while (previous!==pending);
  }
  return {node,calls,cookies,localStorage,sessionStorage,ready,timers, async reconnect(down=false) {
    offline=down;
    online.online();
    await ready();
  },async pair(code:string,remember=false) {
    await ready();
    node('input').value=code;
    node('#remember').checked=remember;
    await node('form').onsubmit({preventDefault(){}});
  }};
}

test('controller status is outside the hidden pairing form',()=>{
  const html=readFileSync(new URL('../public/remote.html',import.meta.url),'utf8');
  assert.match(html,/<\/form>[^]*<p role="status"><\/p>/);
  assert.equal(html.match(/role="status"/g)?.length,1);
});

test('trusted device resumes after reload and relay errors, then forgets or clears on revoke',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const grant=await deck.update({action:'invite',name:'Studio',ids:['sound:bell'],hours:0,longAccessConfirmed:true});
  assert.ok('link' in grant && 'code' in grant && grant.code);
  const first=controller(deck,grant.link);
  await first.pair(grant.code,true);
  assert.match(first.node('[role="status"]').textContent,/No time limit/);
  assert.equal(first.localStorage.items.size,0);
  assert.equal(first.cookies.items.size,1);
  assert.equal(deck.state().invites[0].trusted,true);
  assert.equal(first.sessionStorage.items.size,0);
  const reload=controller(deck,grant.link,first.cookies);
  await reload.ready();
  assert.deepEqual(reload.calls,['/renew','/state']);
  await reload.reconnect(true);
  assert.match(reload.node('[role="status"]').textContent,/Reconnecting/);
  await reload.reconnect();
  assert.equal(reload.node('section').items[0].textContent,'Bell');
  const other=await deck.update({action:'invite',name:'Studio',ids:['sound:bell']});
  assert.ok('link' in other && 'code' in other && other.code);
  const tab=controller(deck,other.link,first.cookies);
  await tab.ready();
  assert.deepEqual(tab.calls,['/renew']);
  await tab.pair(other.code);
  assert.equal(tab.sessionStorage.items.size,0);
  assert.equal(tab.localStorage.items.size,0);
  await deck.update({action:'revoke',id:grant.invites[0].id});
  await reload.reconnect();
  assert.equal(first.localStorage.items.size,0);
  assert.match(reload.node('[role="status"]').textContent,/revoked/);
  await tab.node('#forget').onclick();
  assert.equal(deck.state().invites.length,0);
  assert.equal(tab.cookies.items.size,1);
  assert.equal(tab.sessionStorage.items.size,0);
});

test('public controller loads and presses without pairing, storage or owner history',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const grant=await deck.update({action:'invite',name:'Studio',ids:['sound:bell'],public:true,audience:true,audienceConfirmed:true,hours:12});
  assert.ok('link' in grant);
  const page=controller(deck,grant.link);
  await page.ready();
  assert.match(page.node('[role="status"]').textContent,/Public deck/);
  await page.node('section').items[0].onclick();
  assert.deepEqual(page.calls,['/state','/press']);
  assert.equal(page.localStorage.items.size+page.sessionStorage.items.size,0);
  assert.equal(deck.state().audit[0].result,'success');
  assert.equal(deck.state().audit[0].control,'Bell');
  assert.equal(page.node('aside').items,undefined);
});

function ownerView(deck:ReturnType<typeof fixture>, override?:(change:any)=>any) {
  let poll!:()=>Promise<void>, confirmed=false;
  const downloads:Blob[]=[];
  class Element {
    [key:string]:any;
    children:any[]=[];
    value='';
    classList={contains:()=>false};
    add(item:any) { this.append(item); }
    append(...items:any[]) { this.children.push(...items); }
    replaceChildren(...items:any[]) { this.children=items; }
    setAttribute(key:string,value:string) { this[key]=value; }
    showModal() { this.open=true; }
    close() { this.open=false; this.onclose(); }
    click() { this.onclick?.(); }
    focus() {}
    scrollIntoView() {}
    querySelectorAll() { return this.children.map(c=>c.children[0]).filter(c=>c?.checked); }
  }
  const body=new Element(),open=Object.assign(new Element(),{hidden:false});
  const all:Element[]=[];
  const createElement=()=>{const e=new Element(); all.push(e); return e;};
  const requests:any[]=[];
  let complete:Promise<unknown>;
  runInNewContext(readFileSync(new URL('../public/decks.js',import.meta.url),'utf8'),{
    location:{search:''}, URLSearchParams, window:{addEventListener(){}},
    document:{body,createElement,getElementById:()=>open}, Option:Element,
    AbortSignal,Blob,URL:{createObjectURL:(blob:Blob)=>{downloads.push(blob);return 'blob:test';}},
    confirm:()=>confirmed,setInterval:(fn:()=>Promise<void>)=>{poll=fn;},
    setTimeout:(fn:()=>void,ms:number)=>{if(ms===200) fn();},
    MutationObserver:class {observe() {}},clearTimeout,requestAnimationFrame:(fn:()=>void)=>fn(),
    fetch:async (_url:string,options:any)=>{
      const change=options.body && JSON.parse(options.body);
      if (change) requests.push(change);
      complete=Promise.resolve(override?.(change) ?? (change?.action==='history' ? deck.history().query(change) :
        change?.action==='retention' ? deck.history().setRetention(change) : change ? deck.update(change) : deck.state()));
      const state=await complete as object;
      return {ok:true,json:async()=>({profile:'Studio',templates:[],...state})};
    }
  });
  const settle=async()=>{await complete; await new Promise<void>(resolve=>setImmediate(resolve));};
  const choice=(prefix:string)=>all.find(e=>String(e.children[1]).startsWith(prefix))!.children[0];
  const button=(title:string)=>all.find(e=>e.textContent===title)!;
  return {all,button,choice,open,poll,requests,settle,downloads,confirm:()=>{confirmed=true;}};
}

test('owner presets grant explicit controls and public access requires fresh consent',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const available=[...controls,{id:'signal:1',label:'Break'},{id:'action:1',label:'Manual'},
    {id:'count:a:1',label:'Add'},{id:'twitch:clip:1',label:'Clip'},{id:'sound:custom',label:'Custom sound'}];
  const view=ownerView(deck,()=>({...deck.state(),controls:available}));
  const {open,settle,all,choice,requests,button}=view;
  open.onclick();
  await settle();
  const role=all.find(e=>e['aria-label']==='Role preset')!;
  const list=all.find(e=>e.className==='deck-controls')!;
  const checked=()=>list.querySelectorAll().map(e=>e.value);
  assert.deepEqual(checked(),[]);
  for (const [key,ids] of Object.entries({moderator:['signal:1'],trusted:['sound:bell','inbox','signal:1'],
    owner:['sound:bell','signal:1','count:a:1'],custom:[]})) {
    role.value=key;
    role.onchange();
    assert.deepEqual(checked(),ids);
  }
  role.value='audience';
  role.onchange();
  assert.deepEqual(list.children.map(c=>c.children[0].value),['sound:bell','signal:1']);
  all.find(e=>e.placeholder==='Public deck title')!.value='Studio';
  list.children[0].children[0].checked=true;
  button('Create public link').onclick();
  assert.equal(requests.length,0);
  role.value='owner';
  role.onchange();
  all.find(e=>e.placeholder==='e.g. Chat mod 1')!.value='Studio';
  list.children[3].children[0].checked=true;
  list.onchange();
  assert.equal(role.value,'custom');
  assert.equal(choice('Ask me before').checked,true);
  button('Create local invite').onclick();
  await settle();
  assert.equal(requests[0].public,false);
  assert.equal(requests[0].confirmSensitive,true);
  assert.deepEqual(requests[0].ids,['sound:bell','signal:1','action:1','count:a:1']);
});

test('owner sees a private queue, approves or denies, edits a trusted device and revokes only its invite',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const invites=[{id:'one',paired:true,name:'Tablet',trusted:true,role:'owner',ids:['sound:bell'],expires:null}];
  const approvals=['first','second'].map(id=>({id,name:'Tablet',control:'Review',context:'<b>example</b>',expires:Date.now()+60000}));
  const {settle,poll,button,all,requests}=ownerView(deck,change=>{
    if (change?.action==='approve' || change?.action==='deny') approvals.shift();
    return {...deck.state(),invites,approvals};
  });
  await poll();
  const notice=all.find(e=>e.className==='deck-notice')!;
  assert.equal(notice.hidden,false);
  assert.equal(notice.textContent,'Review deck requests (2)');
  assert.ok(!all.some(e=>e.textContent==='<b>example</b>'));
  notice.onclick();
  await settle();
  assert.ok(all.some(e=>e.className==='deck-context' && e.textContent==='<b>example</b>'));
  button('Edit controls').onclick();
  const editing=all.findLast(e=>e['aria-label']==='Role preset')!;
  editing.value='moderator';
  button('Approve').onclick();
  await settle();
  all.findLast(e=>e.textContent==='Deny')!.onclick();
  await settle();
  assert.deepEqual(requests.map(r=>[r.action,r.id]),[['approve','first'],['deny','second']]);
  const role=all.findLast(e=>e['aria-label']==='Role preset')!;
  assert.equal(role,editing);
  assert.equal(role.value,'moderator');
  role.value='trusted';
  role.onchange();
  all.findLast(e=>e.textContent==='Apply permissions')!.onclick();
  await settle();
  assert.deepEqual(requests.at(-1),{action:'permissions',id:'one',ids:['sound:bell','inbox'],role:'trusted',confirmSensitive:true,profile:'Studio'});
  all.findLast(e=>e.textContent==='Revoke Tablet')!.onclick();
  await settle();
  assert.equal(requests.at(-1).id,'one');
  assert.equal(requests.at(-1).action,'revoke');
  assert.equal(notice.hidden,true);
});

test('owner pages and exports every match, escapes CSV formulas and confirms shorter retention',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  for (let i=0;i<101;i++) deck.history().record({name:'+SUM(1,2)',time:Date.now(),session:'a'.repeat(24),
    public:true,audience:false,event:'pair',result:'success'});
  const {all,open,settle,button,requests,downloads,confirm}=ownerView(deck);
  open.onclick();
  await settle();
  const entries=all.find(e=>e.className==='deck-entries')!;
  const scope=all.find(e=>e.textContent==='Access')!.children[0];
  scope.value='private';
  scope.onchange();
  await settle();
  assert.equal(entries.children.length,100);
  button('Older').onclick();
  await settle();
  assert.equal(entries.children.length,1);
  button('Newer').onclick();
  await settle();
  assert.equal(entries.children.length,100);
  for (const format of ['CSV','JSON']) {
    await button('Export '+format).onclick();
    assert.equal(requests.at(-1).scope,'private');
    assert.ok(requests.at(-1).cursor);
  }
  const csv=await downloads[0].text();
  assert.equal(csv.match(/"'\+SUM\(1,2\)"/g)?.length,101);
  const json=JSON.parse(await downloads[1].text());
  assert.equal(json.length,101);
  assert.equal(json[0].name,'+SUM(1,2)');
  const days=all.find(e=>e.textContent==='Private sessions')!.children[0];
  days.value='0';
  button('Save retention').onclick();
  await settle();
  assert.equal(deck.state().retention.privateDays,0);
  days.value='7';
  const count=requests.length;
  button('Save retention').onclick();
  assert.equal(requests.length,count);
  confirm();
  button('Save retention').onclick();
  await settle();
  assert.equal(deck.state().retention.privateDays,7);
});

test('owner confirms each long public grant and can search history after stopping',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const {all,button,choice,open,requests,settle}=ownerView(deck);
  open.onclick();
  await settle();
  const hours=all.find(e=>e['aria-label']==='Access after pairing')!;
  const audience=choice('Create a public');
  const long=choice('I understand these');
  const consent=choice('I understand anyone');
  const entries=all.find(e=>e.className==='deck-entries')!;
  for (const period of ['24','0']) {
    assert.equal(hours.value,'1');
    audience.checked=true;
    audience.onchange();
    const list=all.find(e=>e.className==='deck-controls')!;
    assert.equal(list.children.length,1);
    list.children[0].children[0].checked=true;
    all.find(e=>e.placeholder==='Public deck title')!.value='Studio';
    hours.value=period;
    hours.onchange();
    const invite=button('Create public link');
    const before=requests.length;
    invite.onclick();
    long.checked=true;
    invite.onclick();
    assert.equal(requests.length,before);
    consent.checked=true;
    invite.onclick();
    assert.equal(long.checked || consent.checked,false);
    await settle();
    assert.equal(requests.at(-1).role,'audience');
    assert.equal(requests.at(-1).confirmSensitive,false);
    assert.equal(requests.at(-1).hours,Number(period));
    assert.equal(requests.at(-1).audienceConfirmed,true);
    assert.equal(requests.at(-1).longAccessConfirmed,true);
    assert.ok(button('Copy public link'));
    all.findLast(e=>e.textContent==='Edit controls')!.onclick();
    const edit=all.findLast(e=>e.className==='deck-controls')!;
    assert.equal(edit.children.length,1);
    const acknowledge=all.findLast(e=>String(e.children[1]).startsWith('Anyone with this public link'))!.children[0];
    acknowledge.checked=true;
    edit.onchange();
    assert.equal(acknowledge.checked,false);
    const apply=all.findLast(e=>e.textContent==='Apply permissions')!;
    apply.onclick();
    assert.equal(requests.at(-1).action,'invite');
    acknowledge.checked=true;
    apply.onclick();
    await settle();
    assert.equal(requests.at(-1).action,'permissions');
    assert.equal(requests.at(-1).audienceConfirmed,true);
  }
  button('Stop all sharing').onclick();
  await settle();
  assert.equal(deck.state().invites.length,0);
  const filter=all.find(e=>e.type==='search')!;
  for (const query of ['studio','success','bell']) {
    filter.value=query;
    filter.oninput();
    await settle();
    assert.ok(entries.children.length>=2);
  }
  const sessions=entries.children.map(e=>e.children[0].textContent.split('Session ')[1]);
  assert.equal(new Set(sessions).size,2);
  filter.value=sessions[0];
  filter.oninput();
  await settle();
  assert.ok(entries.children.every(e=>e.children[0].textContent.includes(sessions[0])));
});

test('blocked cookies warn on the paired screen and legacy access is discarded',async t=>{
  const deck=fixture();
  t.after(()=>deck.stop());
  const grant=await deck.update({action:'invite',name:'Studio',ids:['sound:bell']});
  assert.ok('link' in grant && 'code' in grant && grant.code);
  const blocked=storage();
  blocked.setItem=()=>blocked.items;
  const page=controller(deck,grant.link,blocked);
  await page.pair(grant.code,true);
  assert.equal(page.node('form').hidden,true);
  assert.match(page.node('[role="status"]').textContent,/Keep this tab open/);
  const saved=storage();
  saved.setItem('deck-'+new URL(grant.link).hash.slice(1),JSON.stringify({token:'fixture',expires:1}));
  const expired=controller(deck,grant.link,storage(),saved);
  await expired.ready();
  assert.equal(saved.items.size,0);
  assert.deepEqual(expired.calls,['/renew']);
  assert.equal(expired.node('form').hidden,false);
});


test('a sleeping controller renews before pressing and never replays a pending or failed action',async t=>{
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const pressed:string[] = [];
  const deck = fixture([{id:'action:1',label:'Show'}],async id=>{
    pressed.push(id);
    throw Error('No confirmation');
  });
  t.after(()=>deck.stop());
  const grant = await deck.update({action:'invite',name:'Tablet',ids:['sound:bell','action:1'],confirmSensitive:true});
  assert.ok('link' in grant && 'code' in grant && grant.code);
  const page = controller(deck,grant.link);
  await page.pair(grant.code,true);
  now += 360000;
  await page.node('section').items[1].onclick();
  assert.deepEqual(page.calls.slice(-2),['/renew','/press']);
  assert.match(page.node('[role="status"]').textContent,/approval/);
  await page.reconnect();
  assert.equal(deck.pendingApprovals().length,1);
  assert.deepEqual(pressed,[]);
  now += 2000;
  await page.node('section').items[0].onclick();
  assert.match(page.node('[role="status"]').textContent,/Check before retrying/);
  await page.reconnect();
  page.timers.shift()?.();
  await page.ready();
  assert.equal(page.calls.filter(path=>path==='/press').length,2);
  assert.deepEqual(pressed,['sound:bell']);
});
