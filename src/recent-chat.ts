import { currentRetention, cutoffFor, locked, registerRecent } from './retention.ts';
// An index into retained chat, never a second copy of chat text. One per profile.
import { createHash } from 'node:crypto';
import { mkdir, appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toLogged, recentLogLines, type LoggedMessage } from './chat-log.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import type { Settings } from './settings.ts';
import type { ChatMessage, ModerationEvent, Platform } from './types.ts';

const key = (m: LoggedMessage) => createHash('sha256').update(JSON.stringify(m)).digest('base64url');
const channels = (s: Settings) => ({ twitch:normalizeTwitchChannel(s.twitchChannel || ''), youtube:s.youtubeChannel, kick:s.kickChannel, tiktok:s.tiktokChannel });
type Entry = { id:string; p:Platform; t:number; channel:string; key:string; uid?:string; scoped?:boolean };
const limit = 200;
// The rolling index is the only channel evidence for some older chat. Preserve
// just the references, once, when a saved message would start displacing them.
// A proof cannot produce a row without the exact retained chat line.
async function preserve(entries: Entry[], root: string, profile: string) {
  const cutoff = cutoffFor(currentRetention()) ?? 0;
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    if (e.scoped || e.p !== 'twitch' || !e.channel || e.t < cutoff || e.t > Date.now()) continue;
    const day = new Date(e.t).toISOString().slice(0, 10) + '.jsonl';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(e);
  }
  for (const [day, group] of groups) await locked(async () => {
    const path = join(root, 'chat-presence');
    const lines = await readFile(join(root, 'chat-history', day), 'utf8').catch(() => '');
    const keys = new Set(group.map(e => e.key));
    const matched = new Set<string>();
    for (const line of lines.split('\n')) {
      try {
        const row = JSON.parse(line);
        if (row.directory || row.p !== 'twitch') continue;
        const hash = key(row);
        if (keys.has(hash)) matched.add(hash);
      } catch { /* Incomplete line. */ }
    }
    const proofs = group.filter(e => matched.has(e.key)).map(({ t, id, p, channel, key }) =>
      JSON.stringify({ t, profile, proof: { t, id, p, channel, key } }));
    if (proofs.length) {
      await mkdir(path, { recursive: true });
      await appendFile(join(path, day), proofs.join('\n') + '\n', { mode: 0o600 });
    }
  });
}

export async function openRecent(dir:string, scope?: { root: string; profile: string }) {

  return locked(() => loadRecent(dir, scope));
}

async function loadRecent(dir: string, scope?: { root: string; profile: string }) {
  const file = join(dir, 'recent-chat.json');
  let entries:Entry[] = [];
  try {
    const saved = JSON.parse(await readFile(file,'utf8'));
    if (Array.isArray(saved)) entries = saved.slice(-limit).filter(e => e && typeof e.id === 'string' && typeof e.key === 'string' && Number.isFinite(e.t));
  } catch { /* First run or damaged index. */ }
  for (const e of entries) if (e.p === 'twitch')
    e.channel = typeof e.channel === 'string' ? normalizeTwitchChannel(e.channel) : '';
  let legacy = entries.filter(e => !e.scoped && e.p === 'twitch');
  let dirty = false;
  let writing:Promise<void> | undefined;
  function save() {
    dirty = true;
    if (writing) return;
    writing = (async () => {
      try {
        await mkdir(dir,{recursive:true});
        if (scope && legacy.length && entries.some(e => e.scoped)) {
          await preserve(legacy, scope.root, scope.profile);
          legacy = [];
          for (const e of entries) e.scoped = true;
        }
        while (dirty) {
          await locked(async () => {
            dirty = false;
            await writeFile(file+'.tmp', JSON.stringify(entries), {mode:0o600});
            await rename(file+'.tmp',file);
          });
        }
      } catch { console.error('Could not update recent chat index.'); }
      finally { writing = undefined; }
    })();
  }
  function track(msg:ChatMessage | ModerationEvent, settings:Settings) {
    const channel = channels(settings)[msg.platform] || '';
    if (msg.platform === 'twitch' && !channel) return;
    if (msg.type === 'chat') {
      if (msg.otherChannel || msg.kind !== 'message' || msg.event || msg.rewardId || msg.hidden || msg.banned) return;
      entries = entries.filter(e => e.p !== msg.platform || e.channel !== channel || e.id !== msg.id);
      entries.push({scoped:!!scope,id:msg.id,p:msg.platform,t:msg.time,uid:msg.userId,channel,key:key(toLogged(msg))});
      if (entries.length > limit) entries.shift();
    } else {
      if (msg.action === 'unban') return;
      const kept = entries.filter(e => e.p !== msg.platform || e.channel !== channel ||
        !(msg.action === 'clear' || (msg.messageId && e.id === msg.messageId) ||
          (msg.action !== 'delete' && msg.userId && e.uid === msg.userId)));
      if (kept.length === entries.length) return;
      entries = kept;
    }
    save();
  }
  async function restore(settings:Settings, now = Date.now()) {
    const result:ChatMessage[] = [];
    if (!entries.length) return result;
    const logs = new Map((await recentLogLines(now)).map(m => [key(m),m]));
    const current = channels(settings);
    for (const e of entries) {
      const m = logs.get(e.key);
      if ((e.p === 'twitch' && !current.twitch) || !m || m.p !== e.p || m.t !== e.t || !Object.hasOwn(current,e.p) || (current[e.p] || '') !== e.channel) continue;
      result.push({type:'chat',id:e.id,platform:e.p,user:m.u,userId:m.uid,time:m.t,badges:m.b ?? [],
        kind:'message',parts:[{type:'text',text:m.m}]});
    }
    return result;
  }
  const index = {
    track, restore, flush: () => writing,
    forget(matches: (time: number) => boolean) {
      entries = entries.filter(e => !matches(e.t));
      legacy = legacy.filter(e => !matches(e.t));
    },
  };
  registerRecent(index);
  return index;
}
