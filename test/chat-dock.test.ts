import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../public/dock.js',import.meta.url),'utf8');
function mount(search:string) {
  const elements = new Map();
  let stream:any, reloads = 0;
  function element(): any {
    return {
      children:[], dataset:{}, style:{ setProperty(k:string,v:string) { Object.assign(this,{[k]:v}); } },
      classList:{ toggle(k:string,v:boolean) { Object.assign(this,{[k]:v}); } },
      replaceChildren() { this.children.length=0; },
      append(child:any) { child.parent=this; this.children.push(child); },
      remove() { this.parent.children.splice(this.parent.children.indexOf(this),1); },
    };
  }
  const get = (id:string) => {
    if (!elements.has(id)) elements.set(id,element());
    return elements.get(id);
  };
  const body = element();
  runInNewContext(code,{
    document:{ body, createElement:element, getElementById:get },
    location:{search,reload:()=>reloads++}, URLSearchParams, requestAnimationFrame:()=>1,
    EventSource:class {
      constructor(url:string) { assert.equal(url,'/dock-events'); stream=this; }
    },
  });
  stream.onopen();
  const send = (ev:object) => stream.onmessage({data:JSON.stringify(ev)});
  send({type:'chat-live'});
  return { send, body, stream, rows:get('feed').children, reloads:()=>reloads };
}
const msg = { type:'chat',platform:'twitch',id:'1',userId:'2',user:'Viewer',parts:[{type:'text',text:'hello'}] };
const event = {type:'activity',kind:'follow',platform:'twitch',id:'1',user:'Viewer'};
test('read-only dock filters private events, respects moderation, syncs appearance and caps live rows', () => {
  const {send,body,rows,reloads} = mount('?feed=chat');
  for (const field of ['hidden','banned','otherChannel']) send({...msg,[field]:true});
  send({type:'people',user:'private'});
  send({...event,offStream:true});
  assert.equal(rows.length,0);
  send(msg); send(event); send(msg);
  assert.equal(rows.length,2);
  send({type:'moderation',platform:'twitch',action:'delete',messageId:'1'});
  assert.equal(rows.length,1);
  send({...event,offStream:true});
  assert.equal(rows.length,0);
  send({type:'dock-style',size:19,gap:7,font:'Arial',badges:false,compact:true});
  assert.equal(body.style['--size'],'19px');
  assert.equal(body.classList['hide-badges'],true);
  for (let i=0;i<400;i++) send({...msg,id:String(i)});
  assert.equal(rows.length,300);
  assert.equal(rows[0].dataset.id,'100');
  send({type:'profile',active:'stream'});
  assert.equal(rows.length,0);
  assert.equal(reloads(),1);
});
test('chat-only and arrivals docks filter mixed live traffic and handle removals', () => {
  const chat = mount('?feed=chat-only'), arrivals = mount('?feed=arrivals');
  for (const dock of [chat,arrivals]) {
    dock.send(msg);
    dock.send(event);
    dock.send({...event,id:'2',kind:'raid'});
    dock.send({...event,id:'3',kind:'timeout'});
  }
  assert.equal(chat.rows.length,1);
  assert.equal(chat.rows[0].dataset.id,'1');
  assert.deepEqual(arrivals.rows.map((row:any)=>row.children.at(-1).textContent),['Followed','Raid']);
  arrivals.send({...event,offStream:true});
  assert.equal(arrivals.rows.length,1);
  chat.send({type:'moderation',platform:'twitch',action:'delete',messageId:'1'});
  assert.equal(chat.rows.length,0);
});

test('events-only dock never renders chat, recipient details or private ban reasons', () => {
  const {send,rows} = mount('?feed=events');
  send(msg);
  send({...event,kind:'timeout',reason:'private',moderator:'helper'});
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].children.map((e:any)=>e.textContent),['twitch','Viewer','Timed out']);
});
