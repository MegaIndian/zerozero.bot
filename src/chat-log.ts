// Chat history: saves every chat message to the app-data folder (one small file per
// UTC day), never to the project folder, so you (or an AI you connect) can ask
// "who chatted most last stream?" or "what did viewer_01 say about the boss fight?".
// Turn it off in Ask AI → Settings; nothing is ever uploaded anywhere.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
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

export function logChat(msg: ChatMessage): void {
  const line = JSON.stringify(toLogged(msg)) + '\n';
  const file = fileFor(dayKey(msg.time));
  queue = queue
    .then(async () => {
      await mkdir(chatDir(), { recursive: true });
      await locked(() => appendFile(file, line, 'utf8'));
    })
    .catch((err) => console.error('Could not save chat history:', (err as Error).message));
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
      if (!line) continue;
      try {
        const m = JSON.parse(line) as LoggedMessage;
        if (typeof m.t === 'number' && m.t >= from && m.t <= to) out.push(m);
      } catch {
        /* a half-written line after a crash; skip it */
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}
