// A separate loopback listener exposes only the mobile controller. Never proxy the app.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { auditLabel, openDeckAudit, type AuditEntry } from './deck-audit.ts';

import { pairDevice, type DeckDevice } from './deck-devices.ts';
import { createDeckApprovals, deckRole, type DeckRole } from './deck-approvals.ts';

type Control = { id: string; label: string; value?: string };
type Invite = { id:string; name:string; ids:string[]; code?:string; failures:number; device?:DeckDevice; role:DeckRole; confirmSensitive:boolean; expires:number|null;
  audit:ReturnType<typeof openDeckAudit>; session:string; audience:boolean; public:boolean; deniedUntil:number;
  labels:string[]; last:number; busy:boolean; clipping?:boolean; hours:number };
const audienceButtons = new Set(['sound:bell','sound:chime','sound:pop','sound:success','signal:0','signal:1','signal:2','signal:3']);
const expired = (inv:Invite) => inv.expires !== null && inv.expires <= Date.now();
const expiry = (hours:number) => hours ? Date.now() + hours * 3600000 : null;
const duration = (hours:number) => hours ? hours+'h' : 'No time limit';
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

function relayBinary() {
  const installed = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'zerozero.bot', 'tools', 'cloudflared.exe');
  return process.env.ZZB_CLOUDFLARED || (installed && existsSync(installed) ? installed : 'cloudflared');
}

export function createDecks(controls: () => Control[], press: (id:string) => Promise<void>,
  expand: (ids:string[]) => Control[] = ids => controls().filter(c => ids.includes(c.id)),
  launch = spawn, auditDirectory?:()=>string) {
  let nextAudiencePress = 0;
  let current:ReturnType<typeof openDeckAudit> | undefined;
  // An action can outlive its grant and even a switch away and back.
  const running = new Map<symbol,Invite>();
  function history() {
    const dir = auditDirectory?.();
    if (!current || current.dir !== dir)
      current = [...running.values()].find(inv => inv.audit.dir === dir)?.audit ?? openDeckAudit(dir);
    return current;
  }
  function record(inv:Invite,event:AuditEntry['event'],result:AuditEntry['result']='success',detail?:string,control?:string) {
    inv.audit.record({time:Date.now(),session:inv.session,name:auditLabel(inv.name),public:inv.public,
      device:inv.device?.trusted ? auditLabel(inv.name) : undefined,
      audience:inv.audience,event,result,detail:detail?.slice(0,512),control});
  }
  const approvals = createDeckApprovals<Invite>((inv,detail,label) =>
    record(inv,'button',detail==='Approved' || detail==='Approval requested' ? 'success' : 'denied',detail,label));
  let local = '', remote = '', child: ChildProcess | undefined;
  let generation = 0;
  let cleanup: NodeJS.Timeout | undefined;
  let listener: ReturnType<typeof createServer> | undefined;
  const invites = new Map<string, Invite>();
  const origins = new WeakMap<Invite,string>();
  const inbox = new WeakMap<Invite,{time:number;text:string}[]>();
  function notify(text:string) {
    for (const inv of invites.values()) {
      if (!inv.device || !inv.ids.includes('inbox') || expired(inv)) continue;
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
  function remove(inv:Invite) {
    approvals.clear(inv);
    invites.delete(inv.id);
  }
  function prune() {
    approvals.prune();
    for (const inv of invites.values()) if (expired(inv)) {
      record(inv,'expired','success',inv.device || inv.audience ? 'Session' : 'Pending invite');
      remove(inv);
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
    const binary = relayBinary();
    const relay = remote ? 'connected' : child ? 'connecting' : binary === 'cloudflared' ? 'path' :
      existsSync(binary) ? 'found' : 'missing';
    return { local, remote, relay, controls: controls(), approvals:approvals.list(), activity, ...history().state(),
      invites: [...invites.values()].map(inv => ({
        id:inv.id, name:inv.name, expires:inv.expires, paired:!!inv.device, ids:[...inv.ids],
        trusted:!!inv.device?.trusted, role:inv.role, confirmSensitive:inv.confirmSensitive,
        hours:inv.hours, public:inv.public, audience:inv.audience
      })) };
  }
  function stop(clearHistory = true) {
    generation++;
    clearInterval(cleanup);
    for (const inv of invites.values()) record(inv,'stopped');
    approvals.clear();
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
  async function request(req: IncomingMessage, res:ServerResponse) {
    const origin = req.headers.origin;
    if (req.method !== 'POST' || !origin || (origin !== local && origin !== remote) ||
        req.headers['content-type'] !== 'application/json') throw new Error();
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 2048) throw new Error(); }
    const input = JSON.parse(text);
    prune();
    const inv = invites.get(input.invite);
    if (!inv || origins.get(inv) !== origin || inv.audience !== (input.audience === true)) throw new Error();
    if (req.url === '/pair') {
      if (inv.audience || !inv.code) throw new Error();
      if (!matchesSecret(input.code,inv.code)) {
        record(inv,'pair','denied',++inv.failures >= 5 ? 'Pairing locked' : 'Incorrect code');
        if (inv.failures >= 5) { remove(inv); note(inv.name+' pairing locked'); }
        throw new Error();
      }
      inv.code = undefined;
      inv.expires = expiry(inv.hours);
      const paired = pairDevice(inv.id,inv.public,input.remember === true,inv.expires);
      inv.device = paired.device;
      res.setHeader('Set-Cookie',paired.cookie);
      record(inv,'pair','success',duration(inv.hours));
      note(inv.name + ' paired');
      return paired.initial;
    }
    if (req.url === '/renew' || req.url === '/renew/forget') {
      if (inv.audience || !inv.device) throw new Error();
      const cookie = inv.device.matches(req.headers.cookie);
      if (req.url === '/renew') {
        if (!cookie) throw new Error();
        return inv.device.renew();
      }
      if (!cookie && !inv.device.valid(req.headers.authorization)) throw new Error();
      res.setHeader('Set-Cookie',inv.device.clearCookie);
      remove(inv);
      record(inv,'revoked','success','Forgot device');
      note(inv.name+' disconnected');
      return {forgotten:true};
    }
    if (inv.audience ? req.headers.authorization !== undefined :
        !inv.device?.valid(req.headers.authorization)) throw new Error();
    let pending = false;
    const buttons = () => inv.audience
      ? controls().filter(c => audienceButtons.has(c.id) && inv.ids.includes(c.id)).map(({id,label})=>({id,label}))
      : expand(inv.ids);
    if (req.url === '/press') {
      const deny = (reason:string,label?:string) => {
        if (!inv.audience || Date.now() >= inv.deniedUntil) {
          record(inv,'button','denied',reason,label ? auditLabel(label) : 'Unavailable button');
          inv.deniedUntil = Date.now()+3000;
        }
      }
      if (inv.audience && Date.now() < nextAudiencePress) {
        deny('Try again later',inv.labels[inv.ids.indexOf(input.id)]);
        throw new ControlError();
      }
      let control:Control|undefined;
      try { control = buttons().find(c => c.id === input.id); }
      catch { deny('Control unavailable'); throw new ControlError(); }
      if (!control) {
        let known:Control|undefined;
        try { known = controls().find(c => c.id === input.id); } catch {}
        deny('Not granted or unavailable',known?.label);
        throw new Error();
      }
      const label = auditLabel(control.label);
      const lock = control.id.startsWith('twitch:clip:') ? 'clipping' : 'busy';
      if (inv[lock] || Date.now() - inv.last < 1000) {
        deny(inv[lock] ? 'Busy' : 'Try again later',label);
        throw new ControlError();
      }
      inv.last = Date.now();
      if (inv.audience) nextAudiencePress = inv.last+3000;
      pending = !inv.audience && approvals.request(inv,control);
      if (!pending) await execute(inv,control);
    } else if (req.url !== '/state') throw new Error();
    return { ...(pending && {pending:true}), name:inv.name, controls:buttons(), expires:inv.expires,
      messages:!inv.audience && inv.ids.includes('inbox') ? inbox.get(inv) || [] : undefined };
  }
  async function execute(inv:Invite,control:Control) {
    const label = auditLabel(control.label);
    const lock = control.id.startsWith('twitch:clip:') ? 'clipping' : 'busy';
    if (invites.get(inv.id) !== inv || expired(inv) || inv[lock]) throw new ControlError('Control unavailable.');
    const start = Date.now();
    inv[lock] = true;
    const job = Symbol();
    running.set(job,inv);
    record(inv,'button','started',undefined,label);
    const elapsed = () => Math.max(0,Date.now()-start)+' ms';
    try {
      try { await press(control.id); }
      catch { record(inv,'button','failed',elapsed(),label); throw new ControlError(); }
      record(inv,'button','success',elapsed(),label);
      if (invites.get(inv.id) !== inv || expired(inv)) throw new Error();
      note(inv.name+' · '+control.label);
    } finally { running.delete(job); inv[lock] = false; }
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
      try { res.end(JSON.stringify(await request(req,res))); }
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
      const proc = launch(relayBinary(), ['tunnel','--no-autoupdate','--protocol','http2','--url',local], {windowsHide:true,stdio:['ignore','ignore','pipe']});
      child = proc;
      const timer = setTimeout(() => { proc.kill(); fail(); }, 30000);
      function fail() {
        clearTimeout(timer);
        if (child === proc) {
          child = undefined;
          for (const inv of invites.values()) if (origins.get(inv) === remote) {
            remove(inv);
            record(inv,'relay disconnected','failed');
          }
          remote = '';
          note('Public relay disconnected. Create a new remote invite to reconnect.');
        }
        reject(new Error('Could not connect. Install cloudflared on PATH or set ZZB_CLOUDFLARED to its executable, then restart the bot and check your connection.'));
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
  function permissions(input:any,audience:boolean) {
    const selected = controls().filter(c => (!audience || audienceButtons.has(c.id))
      && Array.isArray(input.ids) && input.ids.includes(c.id));
    const ids = selected.map(c => c.id);
    if (!ids.length || ids.length !== input.ids.length)
      throw new Error('Select available controls or revoke access. Refresh if controls have changed.');
    return {ids,labels:selected.map(c => auditLabel(c.label))};
  }
  async function update(input:any) {
    prune();
    if (input.action === 'stop') { stop(false); note('Sharing stopped'); }
    else if (input.action === 'approve' || input.action === 'deny') {
      await approvals.decide(input.id,input.action === 'approve',
        inv => invites.get(inv.id) === inv && inv.device && !expired(inv) ? expand(inv.ids) : [],execute);
    }
    else if (input.action === 'revoke') {
      const inv = invites.get(input.id);
      if (!inv) throw new Error('Invite no longer active.');
      remove(inv);
      record(inv,'revoked');
      note(inv.name+' revoked');
      if (!invites.size) stop(false);
    }
    else if (input.action === 'permissions') {
      const inv = invites.get(input.id);
      if (!inv) throw new Error('Invite no longer active.');
      const {ids,labels} = permissions(input,inv.audience);
      const added = labels.filter((_,i)=>!inv.ids.includes(ids[i]));
      const removed = inv.labels.filter((_,i)=>!ids.includes(inv.ids[i]));
      const role = input.role === undefined ? inv.role : deckRole(input.role,inv.audience);
      approvals.clear(inv);
      inv.role = role;
      if (typeof input.confirmSensitive === 'boolean') inv.confirmSensitive = !inv.audience && input.confirmSensitive;
      inv.ids = ids;
      inv.labels = labels;
      record(inv,'permissions','success','Added: '+(added.join(', ') || 'None').slice(0,240)
        +'. Removed: '+(removed.join(', ') || 'None').slice(0,240));
      if (!inv.ids.includes('inbox')) inbox.delete(inv);
      note(inv.name+' permissions updated');
    }
    else if (input.action === 'invite') {
      const audience = input.audience === true;
      if (audience && (input.public !== true || input.audienceConfirmed !== true))
        throw new Error('Confirm that anyone with the link can use these buttons.');
      const role = deckRole(input.role,audience);
      const hours = [1,2,4,8,12,24,0].includes(input.hours) ? input.hours : 1;
      if ((hours === 24 || hours === 0) && input.longAccessConfirmed !== true)
        throw new Error('Confirm the risk before sharing for 24 hours or without a time limit.');
      const {ids,labels} = permissions(input,audience);
      const name = String(input.name ?? '').trim().slice(0,50);
      if (!name || invites.size >= 20) throw new Error('Enter a person or device name. Up to 20 active invites.');
      const started = generation;
      await listen();
      if (generation !== started) throw new Error('Deck stopped.');
      if (input.public === true) {
        try { await tunnel(); }
        catch (err) {
          if (generation === started && !invites.size && !child) stop(false);
          throw err;
        }
        if (!remote) throw new Error('Relay closed. Try again.');
      }
      if (generation !== started) throw new Error('Deck stopped.');
      if (invites.size >= 20) { prune(); throw new Error('Up to 20 active invites.'); }
      const id = random();
      const code = audience ? undefined : String(randomInt(10000000,100000000));
      const inv:Invite = {id,code,name,ids,labels,failures:0,last:-Infinity,busy:false,hours,
        expires:audience ? expiry(hours) : Date.now()+10*minute,public:input.public === true,
        role,confirmSensitive:!audience && input.confirmSensitive === true,
        audience,deniedUntil:0,audit:history(),session:randomBytes(12).toString('hex')};
      invites.set(id,inv);
      note(name+' invited · '+duration(hours));
      const origin = inv.public ? remote : local;
      origins.set(inv,origin);
      record(inv,'invite','success',duration(hours)+'. Granted: '+labels.join(', '));
      if (audience) return {...state(),link:origin+'/#public:'+id};
      return {...state(),link:origin+'/#'+id,code:code!};
    } else throw new Error('Unknown deck action.');
    return state();
  }
  return {state,update,stop,notify,history,pendingApprovals:() => approvals.list()};
}
