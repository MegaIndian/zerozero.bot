// A separate loopback listener exposes only the mobile controller. Never proxy the app.
import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Control = { id: string; label: string; value?: string };
type Invite = { id:string; name:string; ids:string[]; code?:string; failures:number; token?:string; expires:number; last:number; busy:boolean; clipping?:boolean; hours:number };
class ControlError extends Error {}
export function tunnelAddress() {
  let tail = '', connected = false, url = '';
  return (chunk:string) => {
    if (url && connected) return url;
    tail = (tail + chunk).slice(-8192);
    url ||= tail.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0] ?? '';
    connected ||= tail.includes('Registered tunnel connection');
    return connected ? url : '';
  };
}
const random = () => randomBytes(24).toString('hex');
function matchesSecret(value:unknown, expected:string) {
  if (typeof value !== 'string') return false;
  const actual = Buffer.from(value);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual,wanted);
}
const minute = 60000;
const mobileFiles = new Map(['/','/remote.js','/remote.css'].map(path => [path, readFileSync(new URL('../public/' + (path.slice(1) || 'remote.html'), import.meta.url))]));

export function createDecks(controls: () => Control[], press: (id:string) => Promise<void>,
  expand: (ids:string[]) => Control[] = ids => controls().filter(c => ids.includes(c.id))) {
  let local = '', remote = '', child: ChildProcess | undefined;
  let generation = 0;
  let cleanup: NodeJS.Timeout | undefined;
  let listener: ReturnType<typeof createServer> | undefined;
  const invites = new Map<string, Invite>();
  const origins = new WeakMap<Invite,string>();
  const inbox = new WeakMap<Invite,{time:number;text:string}[]>();
  function notify(text:string) {
    for (const inv of invites.values()) {
      if (!inv.token || !inv.ids.includes('inbox') || inv.expires <= Date.now()) continue;
      const items = inbox.get(inv) || [];
      items.unshift({time:Date.now(),text:text.slice(0,300)});
      items.length = Math.min(items.length,12);
      inbox.set(inv,items);
    }
  }
  const activity: string[] = [];
  function note(text: string) {
    activity.unshift(new Date().toLocaleTimeString()+' · '+text);
    activity.length = Math.min(activity.length, 30);
  }
  function prune() {
    for (const inv of invites.values()) if (inv.expires <= Date.now()) {
      invites.delete(inv.id);
      note(inv.name+' expired');
    }
    if (remote && ![...invites.values()].some(inv => origins.get(inv) === remote)) {
      const old = child;
      child = undefined;
      remote = '';
      old?.kill();
    }
  }
  function state() {
    prune();
    return { local, remote, controls: controls(), activity,
      invites: [...invites.values()].map(({id,name,expires,token,ids,hours}) => ({id,name,expires,paired:!!token,ids,hours})) };
  }
  function stop(clearHistory = true) {
    generation++;
    clearInterval(cleanup);
    invites.clear();
    if (clearHistory) activity.length = 0;
    const old = child;
    child = undefined;
    old?.kill();
    listener?.close();
    listener?.closeAllConnections();
    listener = undefined;
    local = remote = '';
  }
  async function request(req: IncomingMessage) {
    const origin = req.headers.origin;
    if (req.method !== 'POST' || !origin || (origin !== local && origin !== remote) ||
        req.headers['content-type'] !== 'application/json') throw new Error();
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 2048) throw new Error(); }
    const input = JSON.parse(text);
    prune();
    const inv = invites.get(input.invite);
    if (!inv || origins.get(inv) !== origin) throw new Error();
    if (req.url === '/pair') {
      if (!inv.code) throw new Error();
      if (!matchesSecret(input.code,inv.code)) {
        if (++inv.failures >= 5) { invites.delete(inv.id); note(inv.name+' pairing locked'); }
        throw new Error();
      }
      inv.code = undefined;
      inv.token = random();
      inv.expires = Date.now() + inv.hours * 60 * minute;
      note(inv.name + ' paired');
      return { token: inv.token };
    }
    if (!inv.token || !matchesSecret(req.headers.authorization,'Bearer '+inv.token)) throw new Error();
    const allowed = expand(inv.ids);
    if (req.url === '/press') {
      const control = allowed.find(c => c.id === input.id);
      if (!control) throw new Error();
      const lock = control.id.startsWith('twitch:clip:') ? 'clipping' : 'busy';
      if (inv[lock] || Date.now() - inv.last < 1000) throw new ControlError();
      inv.last = Date.now();
      inv[lock] = true;
      try {
        try { await press(control.id); }
        catch { throw new ControlError(); }
        if (invites.get(inv.id) === inv) note(inv.name+' · '+control.label);
        if (invites.get(inv.id) !== inv || inv.expires <= Date.now()) throw new Error();
      } finally { inv[lock] = false; }
    } else if (req.url !== '/state') throw new Error();
    return { name:inv.name, controls:req.url === '/press' ? expand(inv.ids) : allowed, expires:inv.expires,
      messages:inv.ids.includes('inbox') ? inbox.get(inv) || [] : undefined };
  }
  async function listen() {
    if (local) return;
    if (listener) throw new Error('Still starting the deck.');
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()');
      res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'");
      const path = req.url || '';
      if (req.method === 'GET' && mobileFiles.has(path)) {
        res.writeHead(200, {'Content-Type':path === '/' ? 'text/html; charset=utf-8' : path.endsWith('.js') ? 'text/javascript' : 'text/css'});
        res.end(mobileFiles.get(path));
        return;
      }
      res.setHeader('Content-Type','application/json');
      try { res.end(JSON.stringify(await request(req))); }
      catch (err) { res.writeHead(err instanceof ControlError ? 409 : 403).end('{"error":"Access denied or control unavailable."}'); }
    });
    listener = server;
    server.requestTimeout = 10000;
    try {
      await new Promise<void>((resolve,reject) => {
        server.once('error',reject);
        server.listen(0,'127.0.0.1',resolve);
      });
      const addr = server.address();
      if (!addr || typeof addr === 'string' || listener !== server) throw new Error('Sharing stopped.');
      local = 'http://127.0.0.1:'+addr.port;
    } catch (err) {
      if (listener === server) listener = undefined;
      server.close();
      throw err;
    }
    cleanup = setInterval(() => {
      prune();
      if (!invites.size && !child) stop(false);
    }, minute);
    cleanup.unref();
  }
  async function tunnel() {
    if (remote) return;
    if (child) throw new Error('Still connecting.');
    await new Promise<void>((resolve,reject) => {
      const installed = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'zerozero.bot', 'tools', 'cloudflared.exe');
      const binary = process.env.ZZB_CLOUDFLARED || (installed && existsSync(installed) ? installed : 'cloudflared');
      const proc = spawn(binary, ['tunnel','--no-autoupdate','--protocol','http2','--url',local], {windowsHide:true,stdio:['ignore','ignore','pipe']});
      child = proc;
      const timer = setTimeout(() => { proc.kill(); fail(); }, 30000);
      function fail() {
        clearTimeout(timer);
        if (child === proc) {
          child = undefined;
          for (const inv of invites.values()) if (origins.get(inv) === remote) invites.delete(inv.id);
          remote = '';
          note('Public relay disconnected. Create a new remote invite to reconnect.');
        }
        reject(new Error('Tunnel unavailable. Check cloudflared and your connection.'));
      }
      proc.once('exit',fail);
      proc.once('error',fail);
      const parse = tunnelAddress();
      proc.stderr?.on('data', b => {
        if (remote || child !== proc) return;
        const assigned = parse(String(b));
        if (assigned) {
          remote = assigned; clearTimeout(timer); resolve();
        }
      });
    });
  }
  async function update(input:any) {
    prune();
    if (input.action === 'stop') { stop(false); note('Sharing stopped'); }
    else if (input.action === 'revoke') {
      const inv = invites.get(input.id);
      if (!inv) throw new Error('Invite no longer active.');
      invites.delete(input.id);
      note(inv.name+' revoked');
      if (!invites.size) stop(false);
    }
    else if (input.action === 'invite') {
      const ids = controls().filter(c => Array.isArray(input.ids) && input.ids.includes(c.id)).map(c => c.id);
      const name = String(input.name ?? '').trim().slice(0,50);
      if (!ids.length || !name || invites.size >= 20) throw new Error('Choose controls and a deck name. Up to 20 active invites.');
      const started = generation;
      await listen();
      if (generation !== started) throw new Error('Deck stopped.');
      if (input.public === true) await tunnel();
      if (generation !== started) throw new Error('Deck stopped.');
      if (invites.size >= 20) { prune(); throw new Error('Up to 20 active invites.'); }
      const id = random();
      const code = String(randomInt(10000000,100000000));
      const hours = [1,2,4,8].includes(input.hours) ? input.hours : 8;
      invites.set(id,{id,code,name,ids,failures:0,expires:Date.now()+10*minute,last:0,busy:false,hours});
      note(name+' invited · '+hours+'h');
      origins.set(invites.get(id)!,input.public === true ? remote : local);
      return {...state(), link:(input.public === true ? remote : local)+'/#'+id, code};
    } else throw new Error('Unknown deck action.');
    return state();
  }
  return {state,update,stop,notify};
}
