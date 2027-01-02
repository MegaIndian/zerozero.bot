// Chat commands: a viewer types "!link" and the bot answers in chat with whatever
// the streamer wrote for it. Commands are made in the app (Commands window) and saved
// in the app-data folder, never in the project folder.
//
// Replies are posted on Twitch as the bot account if one is connected, otherwise as
// your main Twitch account (either needs the user:write:chat permission). Twitch turns links into clickable links by itself.
// YouTube viewers can use commands too, but posting into YouTube chat needs a Google
// sign-in that isn't built yet, so their commands are shown in the app only.
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { profileList } from './profile-list.ts';
import { bot, hasScope, helix, onAuthChange, signedInUser } from './twitch-auth.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import { findBanned } from './banned-words.ts';
import type { ChatMessage, Emit, Platform } from './types.ts';

export type Permission = 'everyone' | 'subs' | 'mods' | 'streamer';

export interface Command {
  id: string;
  /** What viewers type, e.g. "!link". */
  trigger: string;
  /** Other words that run the same command, e.g. ["!discord"]. */
  aliases: string[];
  /** What the bot says. Can use {user}, {target}, {args}, {1}…{9}, {count}, {platform}, {channel}, {random:a|b|c}. */
  response: string;
  enabled: boolean;
  permission: Permission;
  /** Seconds before the command answers again (mods and the streamer skip it). */
  cooldownSeconds: number;
  platforms: Platform[];
  /** Times the command has run. */
  uses: number;
}

export interface CommandEvent {
  type: 'command';
  platform: Platform;
  user: string;
  trigger: string;
  /** 'counted': a counter changed and has nothing to say. */
  result: 'sent' | 'cooldown' | 'not-allowed' | 'not-connected' | 'app-only' | 'error' | 'counted';
  reply: string;
  detail: string;
  time: number;
}

/** What a counter (counters.ts) did with a chat message: skipped it, or has a reply for commands.ts to post. */
export interface CounterAnswer {
  trigger: string;
  /** 'reply' posts `template`; 'ignore' does nothing at all; the rest are shown in the app. */
  result: 'reply' | 'ignore' | 'cooldown' | 'not-allowed' | 'error';
  detail: string;
  template: string;
}

/** Counters plug in here: their fill-ins, their chat words, and what runs when one is typed. */
export interface CounterHook {
  values: () => Record<string, string>;
  run: (msg: ChatMessage, words: string[]) => CounterAnswer | null;
  /** The name of the counter that uses one of these words, if any. */
  using: (words: string[]) => string | undefined;
}

export const LIMITS = { triggerMax: 30, responseMax: 500, aliasesMax: 10, cooldownMax: 3600 };
export const SEND_SCOPE = 'user:write:chat';

const PERMISSIONS: Permission[] = ['everyone', 'subs', 'mods', 'streamer'];
const RANK: Record<Permission, number> = { everyone: 0, subs: 1, mods: 2, streamer: 3 };

let commands: Command[] = [];
// Plugin commands belong to their plugin and never go into commands.json.
let pluginCommands: () => Command[] = () => [];
export const setPluginCommands = (get: () => Command[]) => { pluginCommands = get; };
let emit: Emit = () => {};
let twitchChannel = () => '';
let counters: CounterHook = { values: () => ({}), run: () => null, using: () => undefined };
export const setCounterHook = (hook: CounterHook) => { counters = hook; };
const lastRun = new Map<string, number>();
/** Replies the bot sent recently, so its own message coming back through chat never triggers anything. */
const recentReplies = new Map<string, number>();
const broadcasterIds = new Map<string, string>();

const { load: readList, save, saveSoon, flush, prepareImport } = profileList('commands', () => commands);

/** "link", "!Link " -> "!link". Words with no symbol in front get "!". */
export function normalizeTrigger(input: string): string {
  const word = String(input ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!word) return '';
  return (/^[\p{L}\p{N}]/u.test(word) ? `!${word}` : word).slice(0, LIMITS.triggerMax);
}

/** Checks and cleans a command sent from the Commands window. Throws a readable error. */
export function cleanCommand(raw: any, existing?: Command, checkNative = true): Command {
  const trigger = normalizeTrigger(raw?.trigger);
  if (trigger.length < 2) throw new Error('Give the command a name, like !link.');
  const response = String(raw?.response ?? '').trim();
  if (!response) throw new Error('Write what the bot should say.');
  if (response.length > LIMITS.responseMax) throw new Error(`The reply is too long (${LIMITS.responseMax} characters max on Twitch).`);
  const aliases = [...new Set((Array.isArray(raw?.aliases) ? raw.aliases : String(raw?.aliases ?? '').split(/[\s,]+/))
    .map(normalizeTrigger)
    .filter((a: string) => a.length >= 2 && a !== trigger))]
    .slice(0, LIMITS.aliasesMax) as string[];
  const words = [trigger, ...aliases];
  const clash = checkNative && commands.find((c) => c.id !== existing?.id && [c.trigger, ...c.aliases].some((w) => words.includes(w)));
  if (clash) throw new Error(`${words.find((w) => [clash.trigger, ...clash.aliases].includes(w))} is already used by ${clash.trigger}.`);
  const platforms = (Array.isArray(raw?.platforms) ? raw.platforms : ['twitch', 'youtube']).filter(
    (p: string): p is Platform => p === 'twitch' || p === 'youtube',
  );
  if (!platforms.length) throw new Error('Pick at least one platform.');
  const cooldown = Math.round(Number(raw?.cooldownSeconds));
  return {
    id: existing?.id ?? randomUUID(),
    trigger,
    aliases,
    response,
    enabled: raw?.enabled !== false,
    permission: PERMISSIONS.includes(raw?.permission) ? raw.permission : 'everyone',
    cooldownSeconds: Number.isFinite(cooldown) ? Math.min(Math.max(cooldown, 0), LIMITS.cooldownMax) : 5,
    platforms,
    uses: existing?.uses ?? 0,
  };
}

let importReady = false;
async function load(): Promise<void> {
  importReady = false;
  try {
    const raw = await readList();
    const list: Command[] = [];
    for (const c of Array.isArray(raw?.commands) ? raw.commands : []) {
      try {
        commands = list;
        list.push(cleanCommand(c, { ...c, id: String(c.id || randomUUID()), uses: Number(c.uses) || 0 }));
      } catch {
        /* skip a broken entry rather than lose the rest */
      }
    }
    commands = list;
    // Never replace a file that required dropping or repairing entries on load.
    importReady = raw?.version === 1 && isDeepStrictEqual(raw.commands, list);
  } catch {
    commands = [];
  }
}

// ---------- what the Commands window calls ----------

export const listCommands = () => commands;

export function prepareCommandImport(additions: Command[]) {
  if (!importReady) throw new Error('Check commands.json and restart the bot before importing.');
  const next = [...commands, ...additions];
  return prepareImport(next, () => { commands = next; });
}

/** The command that uses one of these words, if any. */
export const commandUsing = (words: string[]) => commands.find((c) => [c.trigger, ...c.aliases].some((w) => words.includes(w)));

/** Who posts the replies: the bot account when it's connected, otherwise the main account. */
function sender() {
  const b = bot.signedInUser();
  if (b && bot.hasScope(SEND_SCOPE)) return { user: b, helix: bot.helix, role: 'bot' as const };
  const m = signedInUser();
  if (m && hasScope(SEND_SCOPE)) return { user: m, helix, role: 'main' as const };
  return null;
}

export function sendState() {
  const main = signedInUser();
  const b = bot.signedInUser();
  const s = sender();
  return {
    signedIn: !!main,
    login: main?.login ?? null,
    mainCanSend: !!main && hasScope(SEND_SCOPE),
    bot: b ? { login: b.login } : null,
    canSend: !!s,
    sender: s ? { login: s.user.login, role: s.role } : null,
    channel: normalizeTwitchChannel(twitchChannel()),
  };
}

export async function upsertCommand(raw: any): Promise<Command> {
  const existing = raw?.id ? commands.find((c) => c.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That command was deleted.');
  const cmd = cleanCommand(raw, existing);
  // Words it already had are not checked again, so a clash never stops you from switching it off.
  const words = [cmd.trigger, ...cmd.aliases].filter((w) => w !== existing?.trigger && !existing?.aliases.includes(w));
  const counter = counters.using(words);
  if (counter) throw new Error(`${words.find((w) => counters.using([w]))} is already used by the counter ${counter}.`);
  commands = existing ? commands.map((c) => (c.id === cmd.id ? cmd : c)) : [...commands, cmd];
  await save();
  return cmd;
}

export async function deleteCommand(id: string): Promise<void> {
  commands = commands.filter((c) => c.id !== id);
  await save();
}

/** Fills in the reply the way it would look in chat, for the preview in the window. */
export function preview(response: string, input = '', user = 'viewer_01'): string {
  const [, ...args] = input.trim().split(/\s+/);
  return fill(response, { user, args, uses: 1, platform: 'twitch', channel: normalizeTwitchChannel(twitchChannel()) || 'your_channel' });
}

// ---------- running commands from chat ----------

function messageText(msg: ChatMessage): string {
  return msg.parts.map((p) => (p.type === 'text' ? p.text : p.alt)).join('').trim();
}

/** Fills in {user}, {target}, {args}, {1}…{9}, {count}, {platform}, {channel}, {random:a|b|c} and counters like {deaths}. Timed messages use it too. */
export function fill(template: string, ctx: { user: string; args: string[]; uses: number; platform: Platform; channel: string }): string {
  const target = (ctx.args[0] ?? ctx.user).replace(/^@/, '');
  const numbers = counters.values();
  return template
    .replace(/\{random:([^}]*)\}/gi, (_, list: string) => {
      const options = list.split('|');
      return options[Math.floor(Math.random() * options.length)] ?? '';
    })
    .replace(/\{(\w+)\}/g, (whole, key: string) => {
      switch (key.toLowerCase()) {
        case 'user': return ctx.user;
        case 'target': return target;
        case 'args': return ctx.args.join(' ');
        case 'count': return String(ctx.uses);
        case 'platform': return ctx.platform === 'twitch' ? 'Twitch' : 'YouTube';
        case 'channel': return ctx.channel;
        default:
          if (/^[1-9]$/.test(key)) return ctx.args[Number(key) - 1] ?? '';
          return Object.hasOwn(numbers, key.toLowerCase()) ? numbers[key.toLowerCase()] : whole;
      }
    })
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, LIMITS.responseMax);
}

function rank(badges: string[]): number {
  if (badges.includes('Streamer')) return RANK.streamer;
  if (badges.includes('Mod')) return RANK.mods;
  if (badges.some((b) => ['Sub', 'Founder', 'VIP', 'Member'].includes(b))) return RANK.subs;
  return RANK.everyone;
}

async function broadcasterId(login: string, call: typeof helix): Promise<string> {
  const cached = broadcasterIds.get(login);
  if (cached) return cached;
  const data = await call('GET', `/users?login=${encodeURIComponent(login)}`);
  const id = data?.data?.[0]?.id;
  if (!id) throw new Error(`Twitch has no channel called ${login}.`);
  broadcasterIds.set(login, id);
  return id;
}

/** Posts a message in the Twitch channel being read, as the bot account or your main account. */
export async function sendTwitchChat(message: string): Promise<void> {
  // The word itself stays out of the error: it can show in the chat window while that is on stream.
  if (findBanned(message)) throw new Error('Not posted: it has a word on your banned list.');
  const s = sender();
  if (!s) throw new Error('Connect a Twitch account in Commands so the bot can post replies.');
  const channel = normalizeTwitchChannel(twitchChannel());
  if (!channel) throw new Error('Set your Twitch channel first.');
  recentReplies.set(message, Date.now());
  const data = await s.helix('POST', '/chat/messages', {
    broadcaster_id: await broadcasterId(channel, s.helix),
    sender_id: s.user.userId,
    message,
  });
  const result = data?.data?.[0];
  if (result && result.is_sent === false) {
    throw new Error(`Twitch held the message back: ${result.drop_reason?.message || result.drop_reason?.code || 'no reason given'}`);
  }
}

/** Called for every chat message. Runs a command or counter if the message starts with one. */
export function handleChat(msg: ChatMessage): void {
  if (msg.kind !== 'message') return;
  const text = messageText(msg);
  if (!text || text.length > 600) return;

  const now = Date.now();
  for (const [reply, at] of recentReplies) if (now - at > 30_000) recentReplies.delete(reply);
  if (recentReplies.has(text)) return; // the bot's own reply echoing back

  const words = text.split(/\s+/);
  const [first, ...args] = words;
  const word = first.toLowerCase();
  const matches = (c: Command) => c.trigger === word || c.aliases.includes(word);
  const native = commands.find(matches);
  if (!native?.enabled) {
    const done = counters.run(msg, words);
    if (done) return handleCounter(msg, words, done);
    // Turning off a native command or counter must not expose a plugin reply.
    if (native || msg.otherChannel) return;
  }
  const cmd = native ?? pluginCommands().find((c) => c.enabled && matches(c));
  if (!cmd || !cmd.platforms.includes(msg.platform) || (!native && counters.using([word]))) return;

  const report = (result: CommandEvent['result'], detail: string, reply = '') =>
    emit({ type: 'command', platform: msg.platform, user: msg.user, trigger: cmd.trigger, result, reply, detail, time: now } as CommandEvent);

  const userRank = rank(msg.badges);
  if (userRank < RANK[cmd.permission]) return report('not-allowed', `only ${cmd.permission === 'subs' ? 'subs, members and mods' : cmd.permission} can use it`);

  const readyAt = (lastRun.get(cmd.id) ?? 0) + cmd.cooldownSeconds * 1000;
  if (now < readyAt && userRank < RANK.mods) return report('cooldown', `cooling down, ready in ${Math.ceil((readyAt - now) / 1000)} s`);
  lastRun.set(cmd.id, now);

  cmd.uses += 1;
  if (native) saveSoon();
  const reply = fill(cmd.response, {
    user: msg.user,
    args,
    uses: cmd.uses,
    platform: msg.platform,
    channel: normalizeTwitchChannel(twitchChannel()),
  });
  if (!reply) return report('error', 'the reply came out empty');
  answer(msg.platform, reply, report);
}

/** Posts a reply in the chat it was asked in, and reports how that went. */
function answer(platform: Platform, reply: string, report: (result: CommandEvent['result'], detail: string, reply?: string) => void): void {
  if (platform === 'youtube') {
    return report('app-only', 'posting in YouTube chat needs a YouTube sign-in (not built yet)', reply);
  }
  if (!sendState().canSend) {
    return report('not-connected', 'connect a bot account or reconnect Twitch in Commands so the bot can post', reply);
  }
  sendTwitchChat(reply)
    .then(() => report('sent', `answered in Twitch chat as ${sender()?.user.login ?? 'you'}`, reply))
    .catch((err) => report('error', (err as Error).message, reply));
}

function handleCounter(msg: ChatMessage, words: string[], done: CounterAnswer): void {
  if (done.result === 'ignore') return;
  // "now 13 this stream, 341 total" goes in front, so a reply that couldn't be posted never looks like a lost count.
  const report = (result: CommandEvent['result'], detail: string, reply = '') =>
    emit({ type: 'command', source: 'counter', platform: msg.platform, user: msg.user, trigger: done.trigger, result, reply, detail: [done.detail, detail].filter(Boolean).join('; '), time: Date.now() });
  if (done.result !== 'reply') return report(done.result, '');
  const counted = Boolean(done.detail);
  const reply = fill(done.template, { user: msg.user, args: words.slice(1), uses: 0, platform: msg.platform, channel: normalizeTwitchChannel(twitchChannel()) });
  if (reply) answer(msg.platform, reply, report);
  else if (counted) report('counted', '');
}

/** Loads the commands of the profile in use (after a profile switch). */
export { flush as flushCommands };
export const reloadCommands = () => load();

export async function initCommands(emitter: Emit, getTwitchChannel: () => string): Promise<void> {
  emit = emitter;
  twitchChannel = getTwitchChannel;
  await load();
  onAuthChange(() => broadcasterIds.clear());
}
