// Activity: subs, resubs, gifted subs (who gave, who got, what tier), follows,
// bans, timeouts, unbans, raids, cheers, Super Chats and YouTube memberships, as
// one list you can look back through. Saved in the app-data folder (one small
// file per UTC day), never in the project folder, and never uploaded anywhere.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { locked } from './retention.ts';
import type { Emit, Platform } from './types.ts';

export type ActivityKind =
  | 'sub' // new subscription / new YouTube member
  | 'resub' // resubscription / YouTube member milestone
  | 'gift' // one gifted sub: user gave it to recipient
  | 'gift-bomb' // "gifted 5 subs to the community" / YouTube gift purchase
  | 'gift-upgrade' // kept a gifted sub going on their own
  | 'follow'
  | 'ban'
  | 'timeout'
  | 'unban'
  | 'raid'
  | 'cheer'
  | 'superchat'
  | 'ai-prediction'; // what AI auto-Predictions opened, locked or paid out, and why

export const ACTIVITY_KINDS: ActivityKind[] = [
  'sub', 'resub', 'gift', 'gift-bomb', 'gift-upgrade', 'follow', 'ban', 'timeout', 'unban', 'raid', 'cheer', 'superchat', 'ai-prediction',
];

export interface Activity {
  type: 'activity';
  id: string;
  platform: Platform;
  kind: ActivityKind;
  time: number;
  /** Who did it: subscriber, gifter, follower, raider, cheerer; for bans, who was banned. */
  user: string;
  /** Bans, timeouts and unbans: the account ID (names change) and the Twitch channel it happened in. Older rows have neither. */
  userId?: string;
  channel?: string;
  /** Who got the gifted sub. */
  recipient?: string;
  /** "Tier 1", "Tier 2", "Tier 3", "Prime", or a YouTube membership level name. */
  tier?: string;
  /** Total months subscribed / member. */
  months?: number;
  /** Subs in a gift bomb, viewers in a raid. */
  count?: number;
  /** "100 bits", "$5.00". */
  amount?: string;
  /** Mod who banned / timed out / unbanned (Twitch, when signed in). */
  moderator?: string;
  /** Ban reason (Twitch, when signed in). */
  reason?: string;
  /** Timeout length in seconds. */
  duration?: number;
  /** Message the viewer added (resub message, cheer text, Super Chat text). */
  message?: string;
  /** True when the gifter chose to stay anonymous. */
  anonymous?: boolean;
  /** A gift that is one of a gift-bomb's subs (the bomb row already counts it). */
  fromBomb?: boolean;
}

export type NewActivity = Omit<Activity, 'type' | 'id' | 'time'> & { id?: string; time?: number };

const DAY = 86_400_000;
const activityDir = () => join(dataDir(), 'activity');
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const fileFor = (key: string) => join(activityDir(), `${key}.jsonl`);

let emit: Emit = () => {};
type Origin = { channel: string; uid?: string; recipientId?: string; login?: string };
let profileFor: (channel: string) => string | undefined = () => undefined;
const provenance = new WeakMap<Activity, Origin & { profile: string }>();
export function initActivity(emitter: Emit, profile = profileFor) {
  profileFor = profile;
  emit = emitter;
}

// Recent events kept in memory so a ban seen in chat (no reason) and the same ban
// from Twitch's moderator feed (with reason) become one row, not two.
const recent: Activity[] = [];
const MERGE_MS = 20_000;
let queue: Promise<void> = Promise.resolve();

export const flushActivity = () => queue;
function save(a: Activity) {
  const line = JSON.stringify({ ...a, directory: provenance.get(a) }) + '\n';
  const file = fileFor(dayKey(a.time));
  queue = queue
    .then(async () => {
      await mkdir(activityDir(), { recursive: true });
      await locked(() => appendFile(file, line, 'utf8'));
    })
    .catch((err) => console.error('Could not save activity:', (err as Error).message));
}

const REMOVALS: ActivityKind[] = ['ban', 'timeout', 'unban'];
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sameUser = (a: Activity, b: Activity) => (a.userId && b.userId ? a.userId === b.userId : sameName(a.user, b.user));

/** Records one event, shows it in the app, and returns it (or the row it was merged into). */
export function addActivity(input: NewActivity, origin?: Origin): Activity {
  const a: Activity = {
    ...input,
    type: 'activity',
    id: input.id || `${input.platform}-${input.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: input.time ?? Date.now(),
  };
  for (const k of Object.keys(a) as (keyof Activity)[]) if (a[k] === undefined || a[k] === '') delete a[k];

  if (recent.some((r) => r.id === a.id)) return a; // already have it
  // Same moderation action from two feeds: fill in the missing details instead.
  const twin = recent.find(
    (r) =>
      r.platform === a.platform &&
      r.kind === a.kind &&
      REMOVALS.includes(a.kind) &&
      sameUser(r, a) &&
      Math.abs(r.time - a.time) < MERGE_MS,
  );
  if (twin) {
    const before = JSON.stringify(twin);
    for (const k of ['moderator', 'reason', 'duration'] as const) if (a[k] !== undefined && twin[k] === undefined) (twin as any)[k] = a[k];
    if (JSON.stringify(twin) !== before) {
      save(twin); // later line with the same id wins when loading
      emit(twin as any);
    }
    return twin;
  }
  const source = origin ?? (a.channel ? { channel: a.channel } : undefined);
  const profile = source && a.platform === 'twitch' && profileFor(source.channel);
  if (source && profile) provenance.set(a, { ...source, profile });
  recent.push(a);
  if (recent.length > 300) recent.shift();
  save(a);
  emit(a as any);
  return a;
}

/** Events with from <= time <= to, newest first. Later lines with the same id replace earlier ones. */
export async function loadActivity(from: number, to: number): Promise<Activity[]> {
  await queue;
  const byId = new Map<string, Activity>();
  for (let d = Math.floor(from / DAY) * DAY; d <= to; d += DAY) {
    let text: string;
    try {
      text = await readFile(fileFor(dayKey(d)), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const a = JSON.parse(line) as Activity & { directory?: unknown }; delete a.directory;
        if (typeof a.time === 'number' && a.time >= from && a.time <= to && a.id) byId.set(a.id, a);
      } catch {
        /* half-written line after a crash */
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.time - a.time);
}

/** Rows saved before userId was: the ones seen in chat have it inside their own ID. */
const idOf = (a: Activity) => a.userId ?? a.id.match(/^(?:twitch-clear|youtube-removed)-(.+)-\d+$/)?.[1];

/** One person's bans, timeouts and unbans, newest first. Twitch rows known to be from another channel are left out. */
export async function loadRemovals(who: { platform: Platform; userId: string; user: string }, channel: string, from: number): Promise<Activity[]> {
  return (await loadActivity(from, Date.now())).filter((a) => {
    if (a.platform !== who.platform || !REMOVALS.includes(a.kind)) return false;
    if (a.channel && a.channel !== channel) return false;
    const id = idOf(a);
    // YouTube names are not unique, so only Twitch falls back to the name.
    return id ? id === who.userId : a.platform === 'twitch' && sameName(a.user, who.user);
  });
}

/** Totals for the summary tiles. */
export function summarize(list: Activity[]) {
  const s = { subs: 0, resubs: 0, gifted: 0, follows: 0, bans: 0, timeouts: 0, raids: 0, bits: 0, superchats: 0 };
  for (const a of list) {
    if (a.kind === 'sub') s.subs++;
    else if (a.kind === 'resub') s.resubs++;
    else if (a.kind === 'gift' && !a.fromBomb) s.gifted++;
    else if (a.kind === 'gift-bomb') s.gifted += a.count ?? 0;
    else if (a.kind === 'follow') s.follows++;
    else if (a.kind === 'ban') s.bans++;
    else if (a.kind === 'timeout') s.timeouts++;
    else if (a.kind === 'raid') s.raids++;
    else if (a.kind === 'cheer') s.bits += Number(a.amount?.match(/\d+/)?.[0] ?? 0);
    else if (a.kind === 'superchat') s.superchats++;
  }
  return s;
}

/** Twitch's sub-plan tag to a tier label. */
export function twitchTier(plan: string | undefined): string | undefined {
  if (!plan) return undefined;
  if (/prime/i.test(plan)) return 'Prime';
  const n = { '1000': 'Tier 1', '2000': 'Tier 2', '3000': 'Tier 3' }[plan];
  return n ?? plan;
}
