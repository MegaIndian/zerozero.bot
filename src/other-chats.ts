// Other people's chats: read a friend's Twitch or YouTube chat next to yours, in its own tab
// or combined: pick any of them (and yours) and read those as one list, as many such groups as
// you like (public/chats.js). Read-only, with no login.
//
// Their chat never goes through emit() in server.ts. It goes to the app window as an
// 'other-chat' event, which only chats.js listens to, so commands, TTS, alerts, stats, saved
// chat, Activity and Ask AI can't react to it. The overlay shows it only when its link asks for
// it. The list is part of a profile: other-chats.json.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { featureOn, profileDataDir, type Settings } from './settings.ts';
import { whenFree } from './counters.ts';
import { screen } from './banned-words.ts';
import { normalizeTwitchChannel, startTwitch } from './twitch.ts';
import { startYouTube, youtubeLiveUrl } from './youtube.ts';
import type { BotEvent, ChatSource, ConnectionState, Emit, Platform } from './types.ts';

export interface OtherChat {
  id: string;
  platform: Platform;
  /** Twitch channel name, or what was typed for YouTube (handle, channel or video link). */
  channel: string;
  /** What its tab says. */
  label: string;
}

interface Running extends OtherChat {
  state: ConnectionState;
  detail: string;
  source: ChatSource;
  recent: BotEvent[];
}

/** Chats read as one list. */
export interface ChatGroup {
  id: string;
  /** '' : named after the chats in it. */
  name: string;
  /** IDs of other chats, and MINE for your own. */
  chats: string[];
}

export const MINE = 'mine';
/** Twitch lets one address join 20 chats in 10 seconds, so more than this could lock yours out too. */
export const CHATS_MAX = 20;
export const GROUPS_MAX = 20;
const NAME_MAX = 40;
/** When several open at once, they connect one after another for the same reason. */
const START_GAP_MS = 700;
const RECENT = 200;
/** Twitch says nothing at all when a channel doesn't exist. */
const NO_ANSWER_MS = 10_000;

let chats: Running[] = [];
let groups: ChatGroup[] = [];
let send: Emit = () => {};
let mine = (): Settings => ({ twitchChannel: '', youtubeChannel: '' });

/** The order things arrived in, so a page that opens later gets your chat and theirs mixed the same way. */
const order = new WeakMap<BotEvent, number>();
let count = 0;
export const stamp = (event: BotEvent) => void order.set(event, ++count);
export const sequenceOf = (event: BotEvent) => order.get(event);

/** Works out the platform and channel from a name or link. Throws a readable error. */
export function cleanChat(raw: any): Omit<OtherChat, 'id'> {
  const typed = String(raw?.channel ?? '').trim();
  if (!typed) throw new Error('Type a channel name or paste a link.');
  if (typed.length > 200) throw new Error('That is too long for a channel name.');
  // Only a real link decides it: a Twitch channel may be called "youtubegaming".
  const platform = /(^|[/.])(youtube\.com|youtu\.be)(\/|$)/i.test(typed) ? 'youtube' : /(^|[/.])twitch\.tv(\/|$)/i.test(typed) ? 'twitch' : raw?.platform;
  if (platform === 'twitch') {
    const channel = normalizeTwitchChannel(typed);
    if (!/^[a-z0-9_]{1,25}$/.test(channel)) throw new Error('That isn’t a Twitch channel name.');
    return { platform, channel, label: channel };
  }
  if (platform !== 'youtube') throw new Error('Pick Twitch or YouTube.');
  const url = youtubeLiveUrl(typed);
  if (!url) throw new Error('That isn’t a YouTube handle or link.');
  const name = url.match(/\/(@[^/]+)\/live$/)?.[1];
  return { platform, channel: typed, label: name ?? 'YouTube stream' };
}

/** The same place, however it was typed. */
const place = (c: { platform: Platform; channel: string }) =>
  c.platform === 'twitch' ? normalizeTwitchChannel(c.channel) : (youtubeLiveUrl(c.channel) ?? '').toLowerCase();

export const chatsState = () => ({
  type: 'other-chats' as const,
  on: featureOn('chats'),
  max: CHATS_MAX,
  chats: chats.map(({ id, platform, label, state, detail }) => ({ id, platform, label, state, detail })),
  groups: groups.map((g) => ({ ...g, label: g.name || g.chats.map(labelOf).join(' + ') })),
});

const labelOf = (id: string) => (id === MINE ? 'My chat' : (chats.find((c) => c.id === id)?.label ?? ''));

/** Checks a group from the window or the file against the chats that are open. Throws a readable error. */
export function cleanGroup(raw: any, open: { id: string }[]): Omit<ChatGroup, 'id'> {
  const known = [MINE, ...open.map((c) => c.id)];
  const picked = known.filter((id) => Array.isArray(raw?.chats) && raw.chats.includes(id));
  if (picked.length < 2) throw new Error('Tick at least two chats to combine.');
  const name = String(raw?.name ?? '').trim();
  if (name.length > NAME_MAX) throw new Error(`The name is too long (${NAME_MAX} characters max).`);
  return { name, chats: picked };
}

/** Your recent chat and everyone else's, oldest first, for a page that just opened. */
export function inOrder(own: BotEvent[]): BotEvent[] {
  const all = [...own, ...chats.flatMap((c) => c.recent)];
  return all.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

function run(chat: OtherChat, wait = 0): Running {
  const r: Running = { ...chat, state: 'connecting', detail: '', source: { stop() {} }, recent: [] };
  let stopped = false;
  let noAnswer: NodeJS.Timeout | undefined;
  const setState = (state: ConnectionState, detail: string) => {
    r.state = state;
    r.detail = detail;
    if (chats.includes(r)) send(chatsState());
  };
  const hear: Emit = (event) => {
    if (stopped) return;
    if (event.type === 'status') {
      clearTimeout(noAnswer);
      if (event.state === 'connecting' && r.platform === 'twitch') {
        noAnswer = setTimeout(() => setState('waiting', 'no answer from Twitch. Is the name right?'), NO_ANSWER_MS);
      }
      setState(event.state, / 404\b/.test(event.detail) ? 'YouTube has no such channel. Is the name right?' : event.detail);
    } else if (event.type === 'chat' || event.type === 'moderation') {
      // Their chat can be on your overlay too, so your banned words count there as well.
      const wrapped: BotEvent = { type: 'other-chat', chatId: r.id, event: event.type === 'chat' ? screen(event, false).message : event };
      stamp(wrapped);
      r.recent.push(wrapped);
      if (r.recent.length > RECENT) r.recent.shift();
      send(wrapped);
    }
  };
  let source: ChatSource | undefined;
  const start = () => (source = (chat.platform === 'twitch' ? startTwitch : startYouTube)(chat.channel, hear, { chatOnly: true }));
  const timer = wait ? setTimeout(start, wait) : void start();
  r.source = { stop() { stopped = true; clearTimeout(timer); clearTimeout(noAnswer); source?.stop(); } };
  return r;
}

const file = () => join(profileDataDir(), 'other-chats.json');

async function save(list: OtherChat[], combined: ChatGroup[]): Promise<void> {
  const path = file();
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify({ version: 1, chats: list.map(({ id, platform, channel }) => ({ id, platform, channel })), groups: combined }, null, 2), 'utf8');
  await whenFree(() => rename(`${path}.tmp`, path));
}

// One change at a time, so two quick clicks can't save over each other.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const job = queue.then(fn);
  queue = job.catch(() => {});
  return job;
}

export const addChat = (raw: any): Promise<OtherChat> =>
  inTurn(async () => {
    const chat = { id: randomUUID(), ...cleanChat(raw) };
    const own = mine();
    if (place(chat) === place({ platform: chat.platform, channel: chat.platform === 'twitch' ? own.twitchChannel : own.youtubeChannel })) {
      throw new Error('That’s your own chat. It’s already under My chat.');
    }
    if (chats.some((c) => c.platform === chat.platform && place(c) === place(chat))) throw new Error(`${chat.label} is already open.`);
    if (chats.length >= CHATS_MAX) throw new Error(`That’s the most chats at once (${CHATS_MAX}). Close one first.`);
    await save([...chats, chat], groups);
    chats = [...chats, run(chat)];
    send(chatsState());
    return chat;
  });

export const removeChat = (id: string): Promise<void> =>
  inTurn(async () => {
    const gone = chats.find((c) => c.id === id);
    if (!gone) return;
    const left = chats.filter((c) => c !== gone);
    // A combined chat with only one left in it is not combined any more.
    const combined = groups.map((g) => ({ ...g, chats: g.chats.filter((c) => c !== id) })).filter((g) => g.chats.length > 1);
    await save(left, combined);
    gone.source.stop();
    chats = left;
    groups = combined;
    send(chatsState());
  });

/** Makes a combined chat, or changes one (with its id). */
export const saveGroup = (raw: any): Promise<ChatGroup> =>
  inTurn(async () => {
    const old = raw?.id ? groups.find((g) => g.id === raw.id) : undefined;
    if (raw?.id && !old) throw new Error('That combined chat was removed.');
    if (!old && groups.length >= GROUPS_MAX) throw new Error(`That’s the most combined chats (${GROUPS_MAX}).`);
    const group = { id: old?.id ?? randomUUID(), ...cleanGroup(raw, chats) };
    const next = old ? groups.map((g) => (g === old ? group : g)) : [...groups, group];
    await save(chats, next);
    groups = next;
    send(chatsState());
    return group;
  });

export const removeGroup = (id: string): Promise<void> =>
  inTurn(async () => {
    const next = groups.filter((g) => g.id !== id);
    await save(chats, next);
    groups = next;
    send(chatsState());
  });

/** Stops them all and opens the ones of the profile in use (at the start, after a profile switch, or when the feature is switched). */
export const reloadChats = (): Promise<void> =>
  inTurn(async () => {
    for (const c of chats) c.source.stop();
    chats = [];
    groups = [];
    if (featureOn('chats')) {
      let saved: any = {};
      try {
        saved = JSON.parse(await whenFree(() => readFile(file(), 'utf8'))) ?? {};
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Could not read other-chats.json:', (err as Error).message);
      }
      const okId = (id: unknown) => (/^[\w-]{1,64}$/.test(String(id ?? '')) && id !== MINE ? String(id) : randomUUID());
      for (const raw of Array.isArray(saved.chats) ? saved.chats.slice(0, CHATS_MAX) : []) {
        try {
          chats.push(run({ ...cleanChat(raw), id: okId(raw.id) }, chats.length * START_GAP_MS));
        } catch {
          /* not a channel */
        }
      }
      for (const raw of Array.isArray(saved.groups) ? saved.groups.slice(0, GROUPS_MAX) : []) {
        try {
          groups.push({ ...cleanGroup(raw, chats), id: okId(raw.id) });
        } catch {
          /* its chats are gone */
        }
      }
    }
    send(chatsState());
  });

export function initChats(sender: Emit, ownChannels: () => Settings): Promise<void> {
  send = sender;
  mine = ownChannels;
  return reloadChats();
}
