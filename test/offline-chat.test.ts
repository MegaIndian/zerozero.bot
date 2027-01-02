import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { chatChannel } from '../src/twitch.ts';

test('explicit profile choice takes priority over the connected account', () => {
  assert.equal(chatChannel('  ', 'creator'), 'creator');
  assert.equal(chatChannel('other', 'creator'), 'other');
  assert.equal(chatChannel(''), '');
});

// Fake the account store and upstream transports only. Exercise the actual
// Test profile, settings, IRC parsing, reconnect, log index and desk SSE.
test('offline Twitch chat follows sign-in, reconnects and isolates profile history', {timeout:25000}, async t => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = String((listener.address() as AddressInfo).port);
  listener.close();
  await once(listener, 'close');
  const base = 'http://127.0.0.1:' + port;
  const fixture = `
    import { registerHooks } from 'node:module';
    registerHooks({ load(url, ctx, next) {
      if (!url.endsWith('/secrets.ts')) return next(url,ctx);
      return {shortCircuit:true,format:'module',source:
        "export const saveSecret=async()=>{}, deleteSecret=async()=>{}, loadProtectedSecret=async()=>null, loadSecret=async key=>key==='twitch'?JSON.stringify({login:'creator',userId:'1',scopes:[]}):null;"};
    }});
    globalThis.fetch = async url => {
      if (String(url).includes('/oauth2/validate')) {
        await new Promise(r=>setTimeout(r,500));
        return Response.json({login:'creator',user_id:'1',scopes:[]});
      }
      return Response.json({data:[]});
    };
    let count = 0;
    globalThis.WebSocket = class extends EventTarget {
      constructor(url) {
        super();
        if (String(url).includes('irc-ws')) setTimeout(()=>this.dispatchEvent(new Event('open')),20);
      }
      close(){this.dispatchEvent(new Event('close'))}
      send(line) {
        if (!line.startsWith('JOIN #')) return;
        const room = line.slice(5), n = ++count;
        const receive = data=>this.dispatchEvent(new MessageEvent('message',{data}));
        receive(':tmi.twitch.tv ROOMSTATE '+room);
        receive('@id=wrong :a!a@host PRIVMSG #unrelated :wrong room');
        receive('@id=offline'+n+' :a!a@host PRIVMSG '+room+' :offline hello');
        if (n===1) receive(':tmi.twitch.tv RECONNECT');
      }
    };
  `;
  const child = spawn(process.execPath, ['--import','data:text/javascript,'+encodeURIComponent(fixture),
    'src/server.ts','--no-open','--profile','Test'], {env:{...process.env,PORT:port},windowsHide:true});
  t.after(async () => {
    if (child.exitCode === null) {
      const stopped = once(child,'exit');
      child.kill();
      await stopped;
    }
  });
  let output = '';
  child.stdout.on('data', b => output += b);
  child.stderr.on('data', b => output += b);
  for (let i=0;i<100 && child.exitCode===null && !output.includes('is running: '+base);i++) await delay(50);
  assert.ok(output.includes('is running: '+base),output);
  async function events() {
    const res = await fetch(base+'/events?recent=1',{signal:AbortSignal.timeout(10000)});
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const rows:any[] = [];
    return { rows, close:()=>reader.cancel(), async until(match:(e:any)=>boolean) {
      while (!rows.some(match)) {
        const {done,value} = await reader.read();
        assert.ok(!done,output);
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) if (line.startsWith('data: ')) rows.push(JSON.parse(line.slice(6)));
      }
    }};
  }
  const api = async (path:string,body?:unknown) => {
    const res = await fetch(base+'/api/'+path,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
    assert.ok(res.ok,path+' '+res.status);
    return res.json();
  };
  const desk = await events();
  await desk.until(e=>e.type==='chat' && e.id==='offline2');
  assert.ok(desk.rows.some(e=>e.type==='chat-settings' && e.settings.twitchChannel==='creator'));
  assert.ok(desk.rows.some(e=>e.type==='viewers' && e.platform==='twitch' && e.count===null));
  assert.ok(desk.rows.some(e=>e.type==='status' && e.platform==='twitch' && e.state==='error'));
  assert.deepEqual(desk.rows.filter(e=>e.type==='chat').map(e=>e.id),['offline1','offline2']);
  await desk.close();
  await api('settings',{twitchChannel:'other'});
  await api('profiles/create',{label:'Offline fixture'});
  assert.equal((await api('settings')).twitchChannel,'creator');
  const fresh = await events();
  await fresh.until(e=>e.type==='chat-live');
  assert.ok(!fresh.rows.some(e=>e.type==='recent-chat'));
  await fresh.close();
  await api('profiles/switch',{id:'test'});
  assert.equal((await api('settings')).twitchChannel,'other');
  const explicit = await events();
  await explicit.until(e=>e.type==='chat-live');
  assert.ok(!explicit.rows.some(e=>e.message?.id==='offline1'));
  await explicit.close();
  await api('settings',{twitchChannel:''});
  const back = await events();
  await back.until(e=>e.type==='chat-live');
  assert.deepEqual(back.rows.filter(e=>e.type==='recent-chat').map(e=>e.message.id),['offline1','offline2']);
  await back.close();
});
