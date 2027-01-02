// Private, on-demand projection. Never copy chat text, moderation details or IDs to the desk.
import { open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

type Row = { name: string; login: string; first: number; last: number; messages: number;
  observed: boolean; sources: Set<string> };
type Query = { dir: string; profileDir: string; profile: string; channel: string;
  cutoff: number; now: number; unassigned: boolean; save: boolean };
const kinds = new Map(Object.entries({
  follow: 'Follow', sub: 'Subscription', resub: 'Resubscription', gift: 'Gifter',
  'gift-bomb': 'Gifter', 'gift-upgrade': 'Gift upgrade', raid: 'Raid', cheer: 'Cheer',
  ban: 'Moderation', timeout: 'Moderation', unban: 'Moderation',
}));
const valid = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 128;
const identity = (v: unknown) => valid(v) && /^\d+$/.test(v) ? v : '';
const loginOf = (v: unknown) => valid(v) && /^\w+$/.test(v) ? v.toLowerCase() : '';
const channelOf = (v: unknown) => valid(v) ?
  loginOf(v.trim().replace(/^(?:https?:\/\/)?(?:www\.)?twitch\.tv\/|^[#@]/i, '').replace(/\/$/, '')) : '';

function merge(row: Row, next: Row) {
  for (const source of next.sources) row.sources.add(source);
  row.messages += next.messages;
  // A later follow must never extend the last observation.
  if (row.observed && !next.observed) return;
  if (next.observed && !row.observed) {
    row.first = next.first;
    row.last = next.last;
    row.observed = true;
  }
  if (next.last >= row.last) {
    row.name = next.name;
    row.login = next.login || row.login;
    row.last = next.last;
  }
  row.first = Math.min(row.first, next.first);
}

export async function allTime(q: Query) {
  if (!q.channel || !q.profile) return { rows: [], warning: 'Choose a Twitch channel first.' };
  const known = new Map<string, Row>(), unnamed = new Map<string, Row>();
  const aliases = new Map<string, string>();
  const messages = new Set<string>();
  const proofs = new Map<number, Map<string, string>>();
  let skipped = false, damaged = false;
  function add(t: number, name: string, login: string, uid: string, source: string, id?: string) {
    if (!valid(name) || /^ananonymousgifter$/i.test(name) ||
        (!identity(uid) && /^(?:anonymous|someone)$/i.test(name))) return;
    const account = loginOf(login) || loginOf(name);
    const alias = account || name.toLowerCase();
    const byId = identity(uid);
    // Older presence rows had only logins. An exact message match can supply
    // the missing ID without counting the chat line twice.
    if (id && messages.has(id)) {
      if (byId && unnamed.has(alias) && !aliases.has(alias)) {
        const prior = unnamed.get(alias)!;
        unnamed.delete(alias);
        const existing = known.get(byId);
        if (existing) merge(existing, prior);
        else known.set(byId, prior);
        aliases.set(alias, byId);
      }
      return;
    }
    if (id) messages.add(id);
    if (byId) {
      for (const key of [alias, name.toLowerCase()]) {
        aliases.set(key, aliases.has(key) && aliases.get(key) !== byId ? '' : byId);
      }
    }
    const table = byId ? known : unnamed;
    const key = byId || alias;
    const row: Row = { name, login: account, first: t, last: t, sources: new Set([source]),
      observed: source === 'Chat' || source === 'Chat snapshot' || source === 'Archived chat',
      messages: source === 'Chat' || source === 'Archived chat' ? 1 : 0 };
    const prev = table.get(key);
    if (prev) merge(prev, row);
    else table.set(key, row);
  }

  const retained = (t: number) => Number.isSafeInteger(t) && t > 0 && t >= q.cutoff && t <= q.now;
  async function scan(folder: string, visit: (r: any) => void) {
    const path = join(q.dir, folder);
    const files = await readdir(path, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') damaged = true;
      return [];
    });
    for (const file of files) {
      if (!file.isFile() || !/^\d{4}-\d\d-\d\d\.jsonl$/.test(file.name)) continue;
      if (Date.parse(file.name.slice(0, 10)) + 86400000 <= q.cutoff) continue;
      try {
        const handle = await open(join(path, file.name), 'r');
        try {
          for await (const line of handle.readLines()) {
            if (!line) continue;
            try {
              const r = JSON.parse(line);
              if (retained(folder === 'activity' ? r.time : r.t)) visit(r);
            } catch { damaged = true; }
          }
        } finally { await handle.close(); }
      } catch { damaged = true; }
    }
  }

  function proof(e: any) {
    if (e?.p !== 'twitch' || !retained(e.t) || !valid(e.id) || !valid(e.key) || channelOf(e.channel) !== q.channel) return;
    if (!proofs.has(e.t)) proofs.set(e.t, new Map());
    proofs.get(e.t)!.set(e.key, e.id);
  }
  if (!q.unassigned) {
    try {
      const index = JSON.parse(await readFile(join(q.profileDir, 'recent-chat.json'), 'utf8'));
      for (const e of index) proof(e);
    } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') damaged = true; }
    await scan('chat-presence', r => {
      if (r.proof && r.profile === q.profile && r.proof.t === r.t) return proof(r.proof);
      if (!r.key) return;
      const key = JSON.parse(r.key);
      if (!Array.isArray(key) || key.length !== 4 || key[0] !== q.profile || key[1] !== q.channel ||
          !valid(key[2]) || !valid(key[3]) || !Array.isArray(r.accounts)) return;
      if (r.id !== undefined && (!valid(r.id) || r.accounts.length !== 1)) return;
      const source = !r.id ? 'Chat snapshot' : r.source === 'archive' ? 'Archived chat' : 'Chat';
      for (const a of r.accounts) {
        if (loginOf(a?.login)) add(r.t, a.name || a.login, a.login, a.uid, source, r.id);
      }
    });
  }
  function include(r: any, id?: string) {
    const scope = r.directory ?? r;
    if (r.otherChannel || (r.profile && r.profile !== q.profile) || (r.channel && channelOf(r.channel) !== q.channel) ||
        (scope.channel && channelOf(scope.channel) !== q.channel) ||
        (scope.profile && scope.profile !== q.profile)) return false;
    if (scope.profile && scope.channel) return !q.unassigned;
    if (r.directory !== undefined) return false;
    if (q.unassigned || id) return true;
    skipped = true;
    return false;
  }
  await scan('chat-history', r => {
    if (r.p !== 'twitch' || !valid(r.u) || typeof r.m !== 'string') return;
    const id = !r.directory ? proofs.get(r.t)?.get(createHash('sha256').update(JSON.stringify(r)).digest('base64url')) : undefined;
    if (!include(r, id)) return;
    // USERNOTICE is a generated announcement, even if it lacks a typed event.
    if (r.e !== 'bits' && (r.e || r.h)) {
      const source = kinds.get(r.e);
      if (source && !r.anonymous && r.u !== 'Twitch') add(r.t, r.u, '', r.uid, source);
      return;
    }
    const messageId = r.directory?.id ?? r.id ?? id;
    add(r.t, r.u, r.directory?.login, r.uid, 'Chat', valid(messageId) ? messageId : undefined);
  });
  await scan('activity', r => {
    const source = kinds.get(r.kind);
    if (r.platform !== 'twitch' || !source || !include(r)) return;
    const uid = r.directory?.uid || r.userId || /^twitch-(?:follow|clear)-(\d+)-/.exec(r.id)?.[1];
    if (!r.anonymous) add(r.time, r.user, r.directory?.login, uid, source);
    if (r.kind === 'gift') add(r.time, r.recipient, '', r.directory?.recipientId, 'Gift recipient');
    if (r.kind === 'gift-upgrade') add(r.time, r.recipient, '', '', 'Gifter');
  });

  // Join name-only evidence only when a single stable account used that alias.
  for (const [alias, row] of unnamed) {
    const uid = aliases.get(alias);
    if (uid) { merge(known.get(uid)!, row); unnamed.delete(alias); }
  }
  const rows = [...known.values(), ...unnamed.values()].map(row => ({ ...row, sources: [...row.sources].sort() }));
  const warning = [
    skipped && 'Older records without a verified channel and profile are available in Unassigned history.',
    !q.save && 'Save chat is off. New chat and snapshots are not saved. Activity is recorded separately.',
    damaged && 'Some history could not be read.',
  ].filter(Boolean).join(' ');
  return { rows, warning };
}
