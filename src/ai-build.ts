// Lets the AI build things in the bot, not just answer: chat commands ("make a !youtube
// command with my channel link") and timed messages ("post my Discord every 20 minutes").
// Changes go through the same code as the Commands window (commands.ts, timers.ts), so
// they show up there and follow the same limits. Every change is logged with an undo.
//
// Who may build: the streamer in the Ask AI window, MCP apps on this computer, and in
// chat only the streamer (and mods, if allowed in Ask AI settings). Viewers can't.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataDir, loadSettings } from './settings.ts';
import { deleteCommand, LIMITS, listCommands, normalizeTrigger, upsertCommand, type Command } from './commands.ts';
import { deleteTimer, listTimers, TIMER_LIMITS, upsertTimer, type Timer } from './timers.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import type { AiTool } from './ai-tools.ts';

// ---------- change log with undo ----------

export interface Change {
  id: string;
  time: number;
  /** Who asked for it: "you (Ask AI)", "MCP app", or "mod viewer_01 in Twitch chat". */
  by: string;
  summary: string;
  kind: 'command' | 'timer';
  /** What it looked like before (null when it was created). */
  before: Command | Timer | null;
  /** What it looks like now (null when it was deleted). */
  after: Command | Timer | null;
  undone?: boolean;
}

const MAX_CHANGES = 200;
let changes: Change[] = [];
let loaded = false;
const logFile = () => join(dataDir(), 'ai-changes.json');

async function loadLog() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(await readFile(logFile(), 'utf8'));
    changes = Array.isArray(raw?.changes) ? raw.changes : [];
  } catch {
    changes = [];
  }
}

async function record(c: Omit<Change, 'id' | 'time'>): Promise<Change> {
  await loadLog();
  const change: Change = { id: randomUUID(), time: Date.now(), ...c };
  changes = [...changes, change].slice(-MAX_CHANGES);
  await mkdir(dataDir(), { recursive: true });
  await writeFile(logFile(), JSON.stringify({ version: 1, changes }, null, 2), 'utf8');
  onChange(change);
  return change;
}

/** The server plugs this in to show changes live in the app. */
let onChange: (c: Change) => void = () => {};
export function setChangeListener(fn: (c: Change) => void) {
  onChange = fn;
}

export async function listChanges(limit = 50): Promise<Change[]> {
  await loadLog();
  return changes.slice(-limit).reverse();
}

/** Puts things back the way they were before one change. */
export async function undoChange(id: string): Promise<Change> {
  await loadLog();
  const c = changes.find((x) => x.id === id);
  if (!c) throw new Error('That change is no longer in the list.');
  if (c.undone) throw new Error('That change was already undone.');
  if (c.kind === 'command') {
    const after = c.after as Command | null;
    const before = c.before as Command | null;
    const current = after ? listCommands().find((x) => x.id === after.id) : undefined;
    if (before) {
      const exists = listCommands().some((x) => x.id === before.id);
      await upsertCommand(exists ? before : { ...before, id: undefined });
    } else if (current) {
      await deleteCommand(current.id);
    }
  } else {
    const after = c.after as Timer | null;
    const before = c.before as Timer | null;
    const current = after ? listTimers().find((x) => x.id === after.id) : undefined;
    if (before) {
      const exists = listTimers().some((x) => x.id === before.id);
      await upsertTimer(exists ? before : { ...before, id: undefined });
    } else if (current) {
      await deleteTimer(current.id);
    }
  }
  c.undone = true;
  await writeFile(logFile(), JSON.stringify({ version: 1, changes }, null, 2), 'utf8');
  onChange(c);
  return c;
}

// ---------- lookups ----------

/** The streamer's own links, from the Channels settings, so the AI never has to guess them. */
export async function channelInfo() {
  const s = await loadSettings();
  const twitch = normalizeTwitchChannel(s.twitchChannel);
  const yt = s.youtubeChannel.trim();
  let youtubeUrl: string | null = null;
  const handle = yt.match(/@([\w.\-]+)/)?.[1] ?? (/^[\w.\-]+$/.test(yt) && !/^UC[\w-]{22}$/.test(yt) ? yt : null);
  const channelId = yt.match(/(UC[\w-]{22})/)?.[1];
  if (handle) youtubeUrl = `https://www.youtube.com/@${handle}`;
  else if (channelId) youtubeUrl = `https://www.youtube.com/channel/${channelId}`;
  else if (/^https?:\/\//i.test(yt)) youtubeUrl = yt;
  return {
    twitch: twitch ? { channel: twitch, url: `https://www.twitch.tv/${twitch}` } : null,
    youtube: youtubeUrl ? { handle: handle ? `@${handle}` : null, url: youtubeUrl } : null,
    note:
      'Only these links are known. For any other link (Discord, Instagram, TikTok, merch, a schedule) ask the streamer for the exact URL; never make one up.',
  };
}

function findCommand(word: unknown): Command {
  const w = normalizeTrigger(String(word ?? ''));
  const c = listCommands().find((x) => x.trigger === w || x.aliases.includes(w));
  if (!c) throw new Error(`There is no ${w || 'such'} command. Existing: ${listCommands().map((x) => x.trigger).join(', ') || 'none'}.`);
  return c;
}

function findTimer(name: unknown): Timer {
  const n = String(name ?? '').trim().toLowerCase();
  const t = listTimers().find((x) => x.name.toLowerCase() === n) ?? listTimers().find((x) => x.name.toLowerCase().includes(n) && n);
  if (!t) throw new Error(`There is no timed message called "${name}". Existing: ${listTimers().map((x) => x.name).join(', ') || 'none'}.`);
  return t;
}

const describeCommand = (c: Command) =>
  `${c.trigger}${c.aliases.length ? ` (also ${c.aliases.join(', ')})` : ''} replies "${c.response}"` +
  `${c.permission !== 'everyone' ? `, ${c.permission} only` : ''}${c.enabled ? '' : ', turned off'}`;
const describeTimer = (t: Timer) =>
  `"${t.name}" posts "${t.message}" every ${t.intervalMinutes} min${t.onlyWhenLive ? ' while live' : ''}` +
  `${t.minChatLines ? ` after ${t.minChatLines} chat messages` : ''}${t.enabled ? '' : ', turned off'}`;
/** Fields the AI may set; anything else in its input is ignored. */
const pick = <T extends object>(o: Record<string, unknown>, keys: (keyof T)[]) =>
  Object.fromEntries(keys.filter((k) => o[k as string] !== undefined).map((k) => [k, o[k as string]])) as Partial<T>;
const COMMAND_FIELDS: (keyof Command)[] = ['trigger', 'aliases', 'response', 'enabled', 'permission', 'cooldownSeconds', 'platforms'];
const TIMER_FIELDS: (keyof Timer)[] = ['name', 'message', 'intervalMinutes', 'minChatLines', 'onlyWhenLive', 'enabled'];

// ---------- tools ----------

const commandProps = {
  response: {
    type: 'string',
    maxLength: LIMITS.responseMax,
    description:
      'What the bot says. Can include {user} (who typed it), {target} (first word after the command, or the user), {args}, {1}…{9}, {count} (times used), {channel}, {random:a|b|c}.',
  },
  aliases: { type: 'array', items: { type: 'string' }, maxItems: LIMITS.aliasesMax, description: 'Other words that run it, e.g. ["!yt"].' },
  permission: { type: 'string', enum: ['everyone', 'subs', 'mods', 'streamer'], description: 'Who can use it (default everyone).' },
  cooldownSeconds: { type: 'integer', minimum: 0, maximum: LIMITS.cooldownMax, description: 'Seconds before it answers again (default 5).' },
  platforms: { type: 'array', items: { type: 'string', enum: ['twitch', 'youtube'] }, description: 'Where it works (default both).' },
  enabled: { type: 'boolean', description: 'On or off.' },
};
const timerProps = {
  message: { type: 'string', maxLength: TIMER_LIMITS.messageMax, description: 'What the bot posts. Same {placeholders} as commands.' },
  intervalMinutes: { type: 'integer', minimum: TIMER_LIMITS.minInterval, maximum: TIMER_LIMITS.maxInterval, description: 'Minutes between posts (default 15).' },
  minChatLines: { type: 'integer', minimum: 0, maximum: TIMER_LIMITS.maxLines, description: 'Chat messages needed since its last post, so it never spams a quiet chat (default 5; 0 = no wait).' },
  onlyWhenLive: { type: 'boolean', description: 'Only post while live (default true).' },
  enabled: { type: 'boolean', description: 'On or off.' },
};

/** Who is making the change, for the log (set per request by ask.ts and the MCP server). */
export type Actor = () => string;

export function buildTools(by: Actor): AiTool[] {
  return [
    {
      name: 'get_channel_info',
      description: "The streamer's own Twitch and YouTube links, from their settings. Use these when building a command or message that links to their channel.",
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => channelInfo(),
    },
    {
      name: 'list_commands',
      description: 'Every chat command the bot has (what viewers type and what it replies), and every timed message.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => ({
        commands: listCommands().map((c) => ({ ...c, summary: describeCommand(c) })),
        timedMessages: listTimers().map((t) => ({ ...t, summary: describeTimer(t) })),
      }),
    },
    {
      name: 'create_command',
      description:
        'Builds a new chat command, e.g. !youtube replying with the channel link. Fails if the word is already used; then use update_command. Change is logged with an undo.',
      inputSchema: {
        type: 'object',
        properties: { trigger: { type: 'string', description: 'What viewers type, e.g. "!youtube".' }, ...commandProps },
        required: ['trigger', 'response'],
        additionalProperties: false,
      },
      run: async (a) => {
        const after = await upsertCommand(pick<Command>(a, COMMAND_FIELDS));
        const c = await record({ by: by(), kind: 'command', before: null, after, summary: `Made ${describeCommand(after)}` });
        return { done: c.summary, changeId: c.id };
      },
    },
    {
      name: 'update_command',
      description: 'Changes an existing chat command (reply, name, aliases, who can use it, cooldown, on/off). Only the given fields change. Logged with an undo.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'The command to change, e.g. "!youtube".' },
          newTrigger: { type: 'string', description: 'A new word for it, if renaming.' },
          ...commandProps,
        },
        required: ['command'],
        additionalProperties: false,
      },
      run: async (a) => {
        const before = findCommand(a.command);
        const fields = pick<Command>(a, COMMAND_FIELDS);
        if (a.newTrigger) fields.trigger = String(a.newTrigger);
        const after = await upsertCommand({ ...before, ...fields, id: before.id });
        const c = await record({ by: by(), kind: 'command', before, after, summary: `Changed ${before.trigger}: now ${describeCommand(after)}` });
        return { done: c.summary, changeId: c.id };
      },
    },
    {
      name: 'delete_command',
      description: 'Deletes a chat command. Logged with an undo. Only when explicitly asked to delete or remove it.',
      inputSchema: {
        type: 'object',
        properties: { command: { type: 'string', description: 'The command, e.g. "!youtube".' } },
        required: ['command'],
        additionalProperties: false,
      },
      run: async (a) => {
        const before = findCommand(a.command);
        await deleteCommand(before.id);
        const c = await record({ by: by(), kind: 'command', before, after: null, summary: `Deleted ${before.trigger}` });
        return { done: c.summary, changeId: c.id };
      },
    },
    {
      name: 'create_timed_message',
      description:
        'Builds a message the bot posts in chat on a schedule, e.g. the YouTube link every 20 minutes while live. Logged with an undo.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', maxLength: TIMER_LIMITS.nameMax, description: 'Short label, e.g. "YouTube link".' }, ...timerProps },
        required: ['message'],
        additionalProperties: false,
      },
      run: async (a) => {
        const after = await upsertTimer(pick<Timer>(a, TIMER_FIELDS));
        const c = await record({ by: by(), kind: 'timer', before: null, after, summary: `Made timed message ${describeTimer(after)}` });
        return { done: c.summary, changeId: c.id };
      },
    },
    {
      name: 'update_timed_message',
      description: 'Changes a timed message (text, how often, chat needed, live only, on/off). Only the given fields change. Logged with an undo.',
      inputSchema: {
        type: 'object',
        properties: {
          timedMessage: { type: 'string', description: 'Its name.' },
          newName: { type: 'string', maxLength: TIMER_LIMITS.nameMax },
          ...timerProps,
        },
        required: ['timedMessage'],
        additionalProperties: false,
      },
      run: async (a) => {
        const before = findTimer(a.timedMessage);
        const fields = pick<Timer>(a, TIMER_FIELDS);
        if (a.newName) fields.name = String(a.newName);
        const after = await upsertTimer({ ...before, ...fields, id: before.id });
        const c = await record({ by: by(), kind: 'timer', before, after, summary: `Changed timed message "${before.name}": now ${describeTimer(after)}` });
        return { done: c.summary, changeId: c.id };
      },
    },
    {
      name: 'delete_timed_message',
      description: 'Deletes a timed message. Logged with an undo. Only when explicitly asked to delete or remove it.',
      inputSchema: {
        type: 'object',
        properties: { timedMessage: { type: 'string', description: 'Its name.' } },
        required: ['timedMessage'],
        additionalProperties: false,
      },
      run: async (a) => {
        const before = findTimer(a.timedMessage);
        await deleteTimer(before.id);
        const c = await record({ by: by(), kind: 'timer', before, after: null, summary: `Deleted timed message "${before.name}"` });
        return { done: c.summary, changeId: c.id };
      },
    },
  ];
}

/** Names of the tools that change something (MCP marks them; stdio MCP sends them to the running app). */
export const CHANGING_TOOLS = new Set([
  'create_command',
  'update_command',
  'delete_command',
  'create_timed_message',
  'update_timed_message',
  'delete_timed_message',
]);
