import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import type { ChatMessage } from './types.ts';

// Docks may appear on stream. Use an allowlist instead of relaying the desk's private feed.
export function dockEvent(e:any) {
  const {type,id,platform,userId,user,time} = e;
  if (type === 'chat' && !e.hidden && !e.banned && !e.otherChannel)
    return {type,id,platform,userId,user,time,badges:e.badges,parts:e.parts.map((p:any) =>
      p.type === 'text' ? {type:'text',text:p.text} : {type:'emote',alt:p.alt})};
  if (type === 'activity') return e.offStream ? {type,id,platform,offStream:true} :
    {type,id,platform,user:e.anonymous ? undefined : user,time,kind:e.kind,anonymous:e.anonymous,amount:e.amount,count:e.count,fromBomb:e.fromBomb};
  if (type === 'moderation') return {type,platform,userId,action:e.action,messageId:e.messageId};
  if (type === 'profile') return {type,active:e.active};
  if (type === 'dock-style') return e;
}

// Public API subscribers receive only selected, screened event fields.
export function eventHub() {
  const listeners = new Map<ServerResponse, Set<string>>();
  const kinds = ['chat', 'activity', 'viewers', 'status', 'obs', 'reward', 'external'];
  function subscribe(res: ServerResponse, filter: string) {
    const selected = new Set(filter ? filter.split(',') : kinds);
    if (listeners.size >= 12 || [...selected].some(x => !kinds.includes(x))) throw new Error('Unknown event filter or too many subscribers.');
    res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-store'});
    res.write(': connected\n\n');
    listeners.set(res, selected);
    res.once('close', () => listeners.delete(res));
  }
  function publish(e: any) {
    if (!listeners.size || !kinds.includes(e.type) || e.hidden || e.banned || e.otherChannel || e.offStream) return;
    const {type,platform,time,kind,count,amount,state,streaming,recording,rewardId,value} = e;
    const user = e.anonymous ? undefined : e.user;
    const message = type === 'chat' ? e.parts.map((p:any) => p.text ?? p.alt).join('') : undefined;
    const line = 'data: '+JSON.stringify({type,platform,time,user,kind,count,amount,state,streaming,recording,rewardId,value,message})+'\n\n';
    for (const [res, wanted] of listeners) {
      if (!wanted.has(type)) continue;
      if (res.writableLength > 256 * 1024) { listeners.delete(res); res.destroy(); }
      else res.write(line);
    }
  }
  function close() {
    for (const res of listeners.keys()) res.end();
    listeners.clear();
  }
  return { subscribe, publish, close, kinds };
}

export function bridgeMessage(input: any): ChatMessage {
  if (!['kick','tiktok'].includes(input?.platform) || typeof input.user !== 'string' || !input.user.trim() ||
      typeof input.message !== 'string' || !input.message.trim() || input.message.length > 500) throw new Error('Provide platform, user and up to 500 characters.');
  return { type:'chat', platform:input.platform, time:Date.now(), id:'bridge-'+randomUUID(),
    user:input.user.trim().slice(0,50), kind:'message', badges:[], parts:[{type:'text',text:input.message}] };
}

// No credentials or session data belong in a saved layout.
type Template = { name:string; ids:string[] };
export function templates(dir: string, controls: string[], change?: any) {
  const path = join(dir,'deck-templates.json');
  let presets:Template[] = existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) : [];
  if (!Array.isArray(presets) || !presets.every(p => typeof p?.name === 'string' &&
      Array.isArray(p.ids) && p.ids.every((id:unknown) => typeof id === 'string')))
    throw new Error('Check the saved deck templates before editing.');
  if (!change) return presets;
  const name = String(change.name ?? '').trim().slice(0,50);
  if (!name) throw new Error('Name your template.');
  if (change.createOnly && presets.some(p => p.name === name)) throw new Error('That template already exists.');
  const ids = controls.filter(id => Array.isArray(change.ids) && change.ids.includes(id));
  presets = presets.filter(p => p.name !== name);
  if (change.action === 'saveTemplate') {
    if (!ids.length || presets.length >= 30) throw new Error('Select controls. Up to 30 templates.');
    presets.push({name,ids});
  } else if (change.action !== 'removeTemplate') throw new Error('Unknown template action.');
  mkdirSync(dir,{recursive:true});
  writeFileSync(path+'.tmp', JSON.stringify(presets));
  renameSync(path+'.tmp',path);
  return presets;
}

type Clip = {id:string; name:string; mime:string; data:string};
// A paired controller polls for changes. Keep only the active bank's labels between presses.
let catalog: {path:string; stamp:string; labels:{id:string;name:string}[]} | undefined;
export function soundBank(dir:string) {
  const path = join(dir,'sounds.json');
  function read(): Clip[] {
    return existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) : [];
  }
  function list(clips?:Clip[]) {
    const file = statSync(path,{throwIfNoEntry:false});
    if (!file) return [];
    const stamp = file.ino+'-'+file.mtimeMs+'-'+file.size;
    if (!clips && catalog?.path === path && catalog.stamp === stamp) return catalog.labels;
    const labels = (clips ?? read()).map(({id,name}) => ({id,name}));
    catalog = {path,stamp,labels};
    return labels;
  }
  function change(input:any) {
    const clips = read();
    if (input.action === 'remove') {
      const index = clips.findIndex(c => c.id === input.id);
      if (index < 0) throw new Error('Unknown sound.');
      clips.splice(index,1);
    } else {
      const {data, mime} = input;
      const name = String(input.name ?? '').trim().slice(0,50);
      if (input.action !== 'upload' || !name || !['audio/mpeg','audio/wav','audio/x-wav','audio/ogg'].includes(mime) ||
          typeof data !== 'string' || data.length > 1_400_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
          clips.length >= 12) throw new Error('Choose an MP3, WAV or Ogg file up to 1 MiB. Limit 12 sounds.');
      const bytes = Buffer.from(data,'base64');
      const header = bytes.toString('ascii',0,4);
      const valid = mime === 'audio/mpeg' ? header.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)
        : mime === 'audio/ogg' ? header === 'OggS' : header === 'RIFF' && bytes.toString('ascii',8,12) === 'WAVE';
      if (!valid || bytes.length > 1024*1024 || bytes.toString('base64') !== data)
        throw new Error('Choose a valid sound up to 1 MiB matching the file format.');
      clips.push({id:'clip-'+randomUUID(),name,mime,data});
    }
    mkdirSync(dir,{recursive:true});
    writeFileSync(path+'.tmp',JSON.stringify(clips));
    renameSync(path+'.tmp',path);
    return list(clips);
  }
  return { list, change, get: (id:string) => read().find(c => c.id === id) };
}
