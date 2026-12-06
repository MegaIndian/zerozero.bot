// Timed messages: the bot posts a message in Twitch chat every so many minutes,
// e.g. "Follow me on Instagram: https://example.com" every 15 minutes while you're live.
//
// - Posts only while the Twitch channel is live (can be turned off per message).
// - Optional "chat lines": waits until at least N people have chatted since the last
//   time, so a quiet chat isn't filled with the bot's own messages.
// - Never posts two timed messages within a minute of each other.
// - Posted as the bot account if one is connected, otherwise your main account.
// Saved in the app-data folder (timers.json), never in the project folder.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { profileDataDir } from './settings.ts';
import { fill, sendState, sendTwitchChat } from './commands.ts';
import type { ChatMessage, Emit } from './types.ts';

export interface Timer {
  id: string;
  /** Short label for the list, e.g. "Socials". */
  name: string;
  message: string;
  intervalMinutes: number;
  /** Chat messages from others needed since the last post (0 = don't wait for chat). */
  minChatLines: number;
  onlyWhenLive: boolean;
  enabled: boolean;
  /** Times it has been posted. */
  posts: number;
}

export const TIMER_LIMITS = { nameMax: 40, messageMax: 500, minInterval: 1, maxInterval: 1440, maxLines: 1000 };
// Tests shrink a "minute" with ZZB_TIMER_MINUTE_MS so they don't take real minutes.
const MINUTE_MS = Number(process.env.ZZB_TIMER_MINUTE_MS) || 60_000;
const TICK_MS = MINUTE_MS / 4;
const GAP_MS = MINUTE_MS;

let timers: Timer[] = [];
let emit: Emit = () => {};
let isLive = () => false;
let tickTimer: NodeJS.Timeout | undefined;
let saveTimer: NodeJS.Timeout | undefined;
let lastAnyPost = 0;
let wasLive = false;
/** Per timer: when it last posted (or when its clock was last reset) and chat lines since. */
const clock = new Map<string, { at: number; lines: number }>();

const file = () => join(profileDataDir(), 'timers.json');
const resetClock = (id: string) => clock.set(id, { at: Date.now(), lines: 0 });

const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};

export function cleanTimer(raw: any, existing?: Timer): Timer {
  const message = String(raw?.message ?? '').trim();
  if (!message) throw new Error('Write the message the bot should post.');
  if (message.length > TIMER_LIMITS.messageMax) throw new Error(`The message is too long (${TIMER_LIMITS.messageMax} characters max on Twitch).`);
  const name = (String(raw?.name ?? '').trim() || message.replace(/\s+/g, ' ').slice(0, 24)).slice(0, TIMER_LIMITS.nameMax);
  return {
    id: existing?.id ?? randomUUID(),
    name,
    message,
    intervalMinutes: int(raw?.intervalMinutes, TIMER_LIMITS.minInterval, TIMER_LIMITS.maxInterval, 15),
    minChatLines: int(raw?.minChatLines, 0, TIMER_LIMITS.maxLines, 5),
    onlyWhenLive: raw?.onlyWhenLive !== false,
    enabled: raw?.enabled !== false,
    posts: existing?.posts ?? 0,
  };
}

async function load(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    timers = [];
    for (const t of Array.isArray(raw?.timers) ? raw.timers : []) {
      try {
        timers.push(cleanTimer(t, { ...t, id: String(t.id || randomUUID()), posts: Number(t.posts) || 0 }));
      } catch {
        /* skip a broken entry rather than lose the rest */
      }
    }
  } catch {
    timers = [];
  }
  for (const t of timers) resetClock(t.id);
}

async function save(): Promise<void> {
  clearTimeout(saveTimer);
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify({ version: 1, timers }, null, 2), 'utf8');
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save().catch((e) => console.error('Could not save timed messages:', e.message)), 3000);
}

// ---------- what the window calls ----------

/** Timers plus, for each, how long until it can post and how many chat lines it has seen. */
export function listTimers() {
  return timers.map((t) => {
    const c = clock.get(t.id) ?? { at: Date.now(), lines: 0 };
    return { ...t, nextInSeconds: Math.max(0, Math.ceil((c.at + t.intervalMinutes * MINUTE_MS - Date.now()) / 1000)), linesSince: c.lines };
  });
}

export const timerState = () => ({ live: isLive() });

export async function upsertTimer(raw: any): Promise<Timer> {
  const existing = raw?.id ? timers.find((t) => t.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That timed message was deleted.');
  const t = cleanTimer(raw, existing);
  timers = existing ? timers.map((x) => (x.id === t.id ? t : x)) : [...timers, t];
  // A new or changed message waits a full interval before its first post.
  if (!existing || existing.intervalMinutes !== t.intervalMinutes || (!existing.enabled && t.enabled)) resetClock(t.id);
  await save();
  return t;
}

export async function deleteTimer(id: string): Promise<void> {
  timers = timers.filter((t) => t.id !== id);
  clock.delete(id);
  await save();
}

/** Posts one timed message right away (the "Post now" button). */
export async function postNow(id: string): Promise<void> {
  const t = timers.find((x) => x.id === id);
  if (!t) throw new Error('That timed message was deleted.');
  await post(t, true);
}

// ---------- running ----------

async function post(t: Timer, manual = false): Promise<void> {
  const channel = sendState().channel;
  const text = fill(t.message, { user: channel, args: [], uses: t.posts + 1, platform: 'twitch', channel });
  resetClock(t.id);
  lastAnyPost = Date.now();
  const report = (result: 'sent' | 'error', detail: string) =>
    emit({ type: 'command', source: 'timer', platform: 'twitch', user: '', trigger: t.name, result, reply: text, detail, time: Date.now() });
  try {
    await sendTwitchChat(text);
    t.posts += 1;
    saveSoon();
    report('sent', manual ? 'posted now' : `posted, next in ${t.intervalMinutes} min`);
  } catch (err) {
    report('error', (err as Error).message);
    if (manual) throw err;
  }
}

/** Counts chat lines from other people, for the "wait for N chat messages" setting. */
export function noteChat(msg: ChatMessage): void {
  if (msg.kind !== 'message') return;
  const me = sendState().sender?.login;
  if (me && msg.platform === 'twitch' && msg.user.toLowerCase() === me.toLowerCase()) return;
  for (const c of clock.values()) c.lines += 1;
}

function tick() {
  if (!enabled()) return; // switched off in this profile
  const now = Date.now();
  const live = isLive();
  // Going live starts every clock fresh, so nothing fires the moment the stream starts.
  if (live && !wasLive) for (const t of timers) resetClock(t.id);
  wasLive = live;

  if (!sendState().canSend || now - lastAnyPost < GAP_MS) return;
  const due = timers
    .filter((t) => t.enabled && (live || !t.onlyWhenLive))
    .map((t) => ({ t, c: clock.get(t.id) ?? { at: now, lines: 0 } }))
    .filter(({ t, c }) => now - c.at >= t.intervalMinutes * MINUTE_MS && c.lines >= t.minChatLines)
    .sort((a, b) => a.c.at - b.c.at);
  if (due[0]) void post(due[0].t);
}

let enabled: () => boolean = () => true;

/** Loads the timed messages of the profile in use (after a profile switch); clocks start fresh. */
export async function reloadTimers(): Promise<void> {
  await load();
  clock.clear();
}

export async function initTimers(emitter: Emit, liveNow: () => boolean, isEnabled?: () => boolean): Promise<void> {
  emit = emitter;
  if (isEnabled) enabled = isEnabled;
  isLive = liveNow;
  wasLive = liveNow();
  await load();
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, TICK_MS);
}
