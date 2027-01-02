// Chat history: saves every chat message to the app-data folder (one small file per
// UTC day), never to the project folder, so you (or an AI you connect) can ask
// "who chatted most last stream?" or "what did viewer_01 say about the boss fight?".
// Turn it off in Ask AI → Settings; nothing is ever uploaded anywhere.
import { appendFile, open, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { locked } from './retention.ts';
import type { ChatMessage, Platform, StreamEventType } from './types.ts';

/** One saved message, kept short on disk. */
export interface LoggedMessage {
  /** time (ms) */
  t: number;
  /** platform */
  p: Platform;
  /** display name */
  u: string;
  uid?: string;
  /** message text (emotes as their names) */
  m: string;
  /** badges, e.g. ["Mod", "Sub"] */
  b?: string[];
  /** true for Super Chats, subs, bits and similar */
  h?: 1;
  /** e.g. "$5.00" or "100 bits" */
  a?: string;
  /** sub, resub, gift, bits, raid, superchat or member */
  e?: StreamEventType;
  /** the event's number: gifted subs, raiders, months, bits */
  n?: number;
}

const DAY = 86_400_000;
const chatDir = () => join(dataDir(), 'chat-history');
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10); // UTC "YYYY-MM-DD"
const fileFor = (key: string) => join(chatDir(), `${key}.jsonl`);

export function toLogged(msg: ChatMessage): LoggedMessage {
  const text = msg.parts.map((p) => (p.type === 'text' ? p.text : p.alt)).join('');
  const out: LoggedMessage = { t: msg.time, p: msg.platform, u: msg.user, m: text };
  if (msg.userId) out.uid = msg.userId;
  if (msg.badges.length) out.b = msg.badges;
  if (msg.kind === 'highlight') out.h = 1;
  if (msg.amount) out.a = msg.amount;
  if (msg.event) {
    out.e = msg.event.type;
    if (msg.event.amount != null) out.n = msg.event.amount;
  }
  return out;
}

// Writes go through one queue so lines from the same moment never interleave.
let queue: Promise<void> = Promise.resolve();
let pending: { file: string; lines: string[] } | undefined;

export const flushChat = () => queue;
export function logChat(msg: ChatMessage, scope?: { profile: string; channel: string; login?: string }): void {
  const line = JSON.stringify({ ...toLogged(msg), directory: scope && { ...scope, id: msg.id } }) + '\n';
  const file = fileFor(dayKey(msg.time));
  // Coalesce bursts without a timer. Seal each batch before starting I/O so
  // messages arriving during an append always belong to the next write.
  if (pending?.file === file && pending.lines.length < 256) {
    pending.lines.push(line);
    return;
  }
  const batch = pending = { file, lines: [line] };
  queue = queue
    .then(async () => {
      if (pending === batch) pending = undefined;
      await mkdir(chatDir(), { recursive: true });
      await locked(() => appendFile(file, batch.lines.join(''), 'utf8'));
    })
    .catch((err) => console.error('Could not save chat history:', (err as Error).message));
}

// Only timestamps, never chat text. Keep at most 8 MiB across recent UTC files.
const MAX_INDEX_BYTES = 8 * 1024 * 1024;
const indexes = new Map<string, { version: string; times: Float64Array }>();
let indexBytes = 0;

/** Include pending writes and check for appends, retention rewrites and removals on every visit. */
export async function* chatTimes(from: number, to: number) {
  await queue;
  for (let d = Math.floor(from / DAY) * DAY; d <= to; d += DAY) {
    const file = fileFor(dayKey(d));
    const info = await stat(file, { bigint: true }).catch(() => null);
    const cached = indexes.get(file);
    if (cached) {
      indexes.delete(file);
      indexBytes -= cached.times.byteLength;
    }
    if (!info) continue;
    const version = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
    let times;
    if (cached?.version === version) times = cached.times;
    else {
      const text = await readFile(file, 'utf8').catch(() => null);
      if (!text) continue;
      const values: number[] = [];
      for (const line of text.split('\n')) {
        const m = parseMessage(line);
        if (m) values.push(m.t);
      }
      times = new Float64Array(values).sort();
    }
    // Another request may have finished while this one was reading.
    if (!indexes.has(file) && times.byteLength && times.byteLength <= MAX_INDEX_BYTES) {
      indexes.set(file, { version, times });
      indexBytes += times.byteLength;
      while (indexBytes > MAX_INDEX_BYTES || indexes.size > 128) {
        const [oldest, entry] = indexes.entries().next().value!;
        indexes.delete(oldest);
        indexBytes -= entry.times.byteLength;
      }
    }
    yield times;
  }
}

function parseMessage(line: string): LoggedMessage | undefined {
  if (!line) return;
  try {
    const m = JSON.parse(line);
    if (Number.isFinite(m?.t)) { delete m.directory; return m; }
  } catch {
    // A half-written line after a crash.
  }
}

/** Newer logs use platform IDs. Legacy matches by name are labeled in the card. */
export async function recentByUser(platform: string, id: string, name: string, now = Date.now()) {
  const results: LoggedMessage[] = [];
  const start = now - 30 * DAY;
  await queue;
  const files = new Set(await readdir(chatDir()).catch(() => []));
  for (let day = Math.floor(now / DAY) * DAY; day + DAY > start; day -= DAY) {
    if (!files.has(dayKey(day) + '.jsonl')) continue;
    const messages = await loadChat(Math.max(start, day), Math.min(now, day + DAY - 1));
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.p !== platform || (m.uid ? m.uid !== id : m.u !== name)) continue;
      results.push(m);
      if (results.length === 200) return results;
    }
  }
  return results;
}

/** Messages with from <= time <= to, oldest first. */
export async function loadChat(from: number, to: number): Promise<LoggedMessage[]> {
  await queue; // include anything still being written
  const out: LoggedMessage[] = [];
  for (let d = Math.floor(from / DAY) * DAY; d <= to; d += DAY) {
    let text: string;
    try {
      text = await readFile(fileFor(dayKey(d)), 'utf8');
    } catch {
      continue; // no chat that day
    }
    for (const line of text.split('\n')) {
      const m = parseMessage(line);
      if (m && m.t >= from && m.t <= to) out.push(m);
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

// Only scan the tail of the two UTC files that can contain the last 24 hours.
export async function recentLogLines(now:number):Promise<LoggedMessage[]> {
  await queue;
  const rows:LoggedMessage[] = [];
  for (const day of [now - DAY, now]) {
    const file = await open(fileFor(dayKey(day)), 'r').catch(() => null);
    if (!file) continue;
    try {
      const {size} = await file.stat();
      const start = Math.max(0,size - 1024*1024);
      const buf = Buffer.alloc(size-start);
      const {bytesRead} = await file.read(buf,0,buf.length,start);
      for (const line of buf.toString('utf8',0,bytesRead).split('\n')) {
        const m = parseMessage(line);
        if (m && m.t >= now-DAY && m.t <= now && typeof m.u === 'string' && typeof m.m === 'string') rows.push(m);
      }
    } catch { /* Retention may be replacing this file. */ }
    finally { await file.close(); }
  }
  return rows;
}
