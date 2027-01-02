// Private observations only. No events, overlay data, chat text or token state.
import { appendFile, mkdir, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { locked, currentRetention, cutoffFor } from './retention.ts';
import { VIEWER_POLL_MS } from './types.ts';
import { getChatters } from './chatters.ts';

export type Broadcast = { stream: string; since: number; owner: string };
type Account = { login: string; name: string; uid?: string };
type Message = Account & { t: number; id: string };
type Row = Account & { first: number; last: number; messages: number };
type Observation = { t: number; accounts: Account[]; id?: string };
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const waiting = 'Waiting for a confirmed Twitch broadcast.';
const expired = 'Twitch has not confirmed a fresh chat list yet.';

export function viewerList(dir: string, profile: string, channel: string, save: () => boolean,
    recent: () => Promise<Message[]>, fetchList = getChatters, clock = Date.now) {
  const folder = join(dir, 'chat-presence');
  let pending: (Message & { volatile?: boolean })[] = [];
  let reason = channel ? waiting : 'Choose a Twitch channel first.';
  let active: ReturnType<typeof session> | undefined;
  // Freeze only the last completed observations. Never keep a live poll or a
  // writable session attached to the offline view.
  let last: ReturnType<ReturnType<typeof session>['read']> | undefined;
  function session(b: Broadcast) {
    const key = JSON.stringify([profile, channel, b.owner, b.stream]);
    const rows = new Map<string, Row>();
    const ids = new Set<string>();
    let snapshot: Observation | undefined;
    let checked = 0, busy = false, fresh = false, storageError = false;
    function apply(o: Observation) {
      if (o.t < b.since || !Number.isFinite(o.t) || !Array.isArray(o.accounts)) return false;
      if (o.id) {
        if (ids.has(o.id)) return false;
        ids.add(o.id);
      } else if (!snapshot || o.t >= snapshot.t) snapshot = o;
      for (const a of o.accounts) {
        const prev = rows.get(a.login);
        rows.set(a.login, { login: a.login, name: prev && prev.last > o.t ? prev.name : a.name,
          first: Math.min(prev?.first ?? o.t, o.t), last: Math.max(prev?.last ?? o.t, o.t),
          messages: (prev?.messages ?? 0) + (o.id ? 1 : 0) });
      }
      return true;
    }
    function record(o: Observation, volatile = false) {
      if (!apply(o) || volatile || !save()) return;
      const file = join(folder, day(o.t) + '.jsonl');
      void locked(async () => {
        await mkdir(folder, { recursive: true });
        await appendFile(file, JSON.stringify({ key, ...o }) + '\n', { mode: 0o600 });
      }).catch(() => { storageError = true; });
    }
    const message = ({ t, id, login, name, uid, volatile }: Message & { volatile?: boolean }) =>
      record({ t, id, accounts: [{ login, name, uid }] }, volatile);
    async function restore() {
      if (!save()) return;
      const cutoff = Math.max(b.since, cutoffFor(currentRetention(), clock()) ?? 0);
      const files = await readdir(folder).catch((e) => {
        if (e.code !== 'ENOENT') storageError = true;
        return [];
      });
      for (const file of files.sort()) {
        if (!/^\d{4}-\d\d-\d\d\.jsonl$/.test(file) || file < day(cutoff)) continue;
        const handle = await open(join(folder, file), 'r');
        try {
          for await (const line of handle.readLines()) {
            if (active !== state) return;
            try {
              const o = JSON.parse(line);
              if (o.key === key && o.t >= cutoff && o.t <= clock() &&
                  o.accounts.every((a: Account) => typeof a.login === 'string' && typeof a.name === 'string')) apply(o);
            } catch { /* Interrupted append. */ }
          }
        } finally { await handle.close(); }
      }
      // The existing per-profile index verifies both channel and retained chat.
      // Never import unscoped historical messages by timestamp alone.
      const names = new Map([...rows.values()].map(row => [row.name, row.login]));
      for (const m of await recent()) {
        if (m.t >= cutoff && !ids.has(m.id)) {
          const login = names.get(m.name) ?? m.login;
          apply({ t: m.t, id: m.id, accounts: [{ login, name: m.name }] });
        }
      }
    }
    let restored = false;
    async function poll(at: number) {
      checked = at;
      if (busy) return;
      busy = true;
      try {
        if (!restored) {
          await restore().catch(() => { storageError = true; });
          restored = true;
        }
        if (active !== state || checked !== at) return;
        const accounts = await fetchList(b.owner);
        if (active !== state || at !== checked) return;
        record({ t: at, accounts });
        fresh = true;
        reason = '';
      } catch (error) {
        if (active !== state || checked !== at) return;
        fresh = false;
        reason = (error as Error).message;
      } finally { busy = false; }
    }
    function read() {
      const updated = snapshot?.t ?? null;
      const current = fresh && updated !== null && clock() - updated < 2 * VIEWER_POLL_MS;
      const status = current ? 'current' : snapshot ? 'stale' : 'unavailable';
      return { status, updated, reason: [reason || (current ? '' : expired),
        storageError ? 'Some saved observations could not be read or written.' : ''].filter(Boolean).join(' '),
        now: current ? snapshot!.accounts.map(a => rows.get(a.login)!) : [], seen: [...rows.values()] };
    }
    const state = { b, message, poll, read, invalidate() { fresh = false; checked = 0; } };
    return state;
  }
  return {
    message(m: Message) {
      active?.message(m);
      // Carry the unconfirmed interval across a broadcast change between polls.
      pending.push({ ...m, volatile: !save() });
      if (pending.length > 2000) pending.shift();
    },
    async confirm(b: Broadcast | null | undefined, at: number) {
      if (b === undefined) {
        active?.invalidate();
        reason = waiting;
        return;
      }
      if (!b) {
        if (active) {
          const { updated, seen } = active.read();
          last = { status:'ended', updated, now:[], seen, reason:'Twitch is offline. Showing the last stream.' };
        }
        active = undefined;
        pending = [];
        reason = 'Twitch is offline. Open History for saved chat authors.';
        return;
      }
      if (active?.b.stream !== b.stream || active.b.owner !== b.owner) {
        last = undefined;
        active = session(b);
        reason = 'Checking Twitch chat connections…';
        for (const m of pending) active.message(m);
      }
      pending = pending.filter(m => m.t > at);
      await active.poll(at);
    },
    stop() { active = undefined; last = undefined; pending = []; },
    read: () => active?.read() ?? last ?? { status: 'unavailable', reason, updated: null, now: [], seen: [] },
  };
}
