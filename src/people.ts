// People in chat: notes about a viewer, and the streamer's own buttons in the strip that
// shows when you hover a message (next to Delete, Time out and Ban, see moderation.ts).
//
// Notes are private. They are shown in the app window only: never on the overlay, never in
// chat, and there is no fill-in for them. They are saved by account ID, so they stay with
// someone who changes their name, in people-notes.json in the app-data folder (the same in
// every profile, like saved chat). The buttons are part of a profile: chat-buttons.json.
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataDir, featureOn, profileDataDir } from './settings.ts';
import { listCommands, fill, sendState, sendTwitchChat } from './commands.ts';
import { bumpCounter, countersState, whenFree } from './counters.ts';
import { MOD_LIMITS, moderate } from './moderation.ts';
import { signedInUser } from './twitch-auth.ts';
import { loadRemovals } from './activity.ts';
import type { Emit, Platform } from './types.ts';

export interface Note {
  id: string;
  text: string;
  time: number;
}

export interface Person {
  platform: Platform;
  /** Twitch user ID, or YouTube channel ID (UC…). */
  userId: string;
  /** The name they had when a note was last added. */
  user: string;
  /** Newest first. */
  notes: Note[];
}

export type ButtonAction = 'say' | 'timeout' | 'note' | 'counter' | 'command';

interface Step {
  commandId?: string;
  action: ButtonAction;
  /** What the bot says, the timeout's reason, or the note. Fill-ins work in all three. */
  text: string;
  /** 'timeout': how long. */
  seconds: number;
  /** 'counter': which one, and 1 or -1. */
  counterId: string;
  by: 1 | -1;
}

// Keep the first step in its original fields so existing buttons still work.
export interface ChatButton extends Step {
  id: string;
  label: string;
  more: Step[];
  /** Times it was pressed, for {count}. */
  uses: number;
}

/** Who a button was pressed on. */
export interface Target {
  platform: Platform;
  userId: string;
  user: string;
}

export const PEOPLE_LIMITS = { labelMax: 20, textMax: 500, buttons: 8, steps: 5, noteMax: 500, notesEach: 50, people: 5000, pastShown: 50 };

const ACTIONS: ButtonAction[] = ['say', 'timeout', 'note', 'counter', 'command'];

let buttons: ChatButton[] = [];
let people = new Map<string, Person>();
let emit: Emit = () => {};
let twitchChannel = () => '';
let youtubeChannel = () => '';

const keyOf = (t: Target) => `${t.platform}:${t.userId}`;

// ---------- saving ----------

const FILES = { buttons: 'chat-buttons.json', people: 'people-notes.json' };
type Kind = keyof typeof FILES;
/** Where each list came from, and why it must not be written over (or ''). */
const saved: Record<Kind, { dir: string; blocked: string }> = { buttons: { dir: '', blocked: '' }, people: { dir: '', blocked: '' } };
let queue: Promise<void> = Promise.resolve();

/** Whole file or nothing, one write at a time. */
function write(kind: Kind, list: unknown[]): Promise<void> {
  const { dir, blocked } = saved[kind];
  const text = JSON.stringify({ version: 1, [kind]: list }, null, 2);
  const job = queue.then(async () => {
    if (blocked) throw new Error(blocked);
    await mkdir(dir, { recursive: true });
    const path = join(dir, FILES[kind]);
    await writeFile(`${path}.tmp`, text, 'utf8');
    await whenFree(() => rename(`${path}.tmp`, path));
  });
  queue = job.catch((err) => console.error(`Could not save ${FILES[kind]}:`, (err as Error).message));
  return job;
}

async function read(kind: Kind, dir: string): Promise<any[]> {
  await queue;
  const path = join(dir, FILES[kind]);
  saved[kind] = { dir, blocked: '' };
  let text = '';
  try {
    text = await whenFree(() => readFile(path, 'utf8'));
    const list = JSON.parse(text)?.[kind];
    if (!Array.isArray(list)) throw new Error('the list is missing from it');
    return list;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    console.error(`Could not read ${FILES[kind]}:`, (err as Error).message);
    // Damaged: keep a copy and start empty. No copy possible: never write over it.
    const copied = text && (await copyFile(path, path.replace('.json', '-unreadable.json')).then(() => true, () => false));
    if (copied) console.error('A copy is kept next to it, with -unreadable in its name.');
    else saved[kind].blocked = `Not saved: ${FILES[kind]} could not be read when the app started, and saving now would erase it. Restart the app and try again.`;
    return [];
  }
}

/** Tells open windows to load the new lists. The notes themselves are not in the event, because the overlay gets it too. */
const changed = () => emit({ type: 'people' });

// ---------- notes ----------

function cleanTarget(raw: any): Target {
  const platform = raw?.platform;
  const userId = String(raw?.userId ?? '');
  if (platform !== 'twitch' && platform !== 'youtube') throw new Error('Unknown platform.');
  if (!/^[\w-]{1,64}$/.test(userId)) throw new Error('This message has no account ID, so the app can’t tell who it is.');
  return { platform, userId, user: String(raw?.user ?? '').trim().slice(0, 100) || 'that user' };
}

function cleanNote(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Write the note first.');
  if (text.length > PEOPLE_LIMITS.noteMax) throw new Error(`The note is too long (${PEOPLE_LIMITS.noteMax} characters max).`);
  return text;
}

/** Changes one person's notes, and puts the old ones back if it couldn't be saved. */
async function setPerson(key: string, next: Person | null): Promise<void> {
  const before = people.get(key);
  if (next) people.set(key, next);
  else people.delete(key);
  try {
    await write('people', [...people.values()]);
  } catch (err) {
    if (before) people.set(key, before);
    else people.delete(key);
    throw err;
  }
  changed();
}

export async function addNote(raw: any): Promise<Note> {
  const t = cleanTarget(raw);
  const note: Note = { id: randomUUID(), text: cleanNote(raw?.text), time: Date.now() };
  const old = people.get(keyOf(t));
  if (!old && people.size >= PEOPLE_LIMITS.people) throw new Error(`You have notes on ${PEOPLE_LIMITS.people} people, the most there can be. Remove some first.`);
  if (old && old.notes.length >= PEOPLE_LIMITS.notesEach) throw new Error(`${t.user} has ${PEOPLE_LIMITS.notesEach} notes, the most there can be. Remove one first.`);
  await setPerson(keyOf(t), { ...t, notes: [note, ...(old?.notes ?? [])] });
  return note;
}

export async function removeNote(raw: any): Promise<void> {
  const t = cleanTarget(raw);
  const old = people.get(keyOf(t));
  const notes = old?.notes.filter((n) => n.id !== raw?.id) ?? [];
  if (!old || notes.length === old.notes.length) throw new Error('That note was already removed.');
  await setPerson(keyOf(t), notes.length ? { ...old, notes } : null);
}

// ---------- what happened to them before ----------

const YEAR = 365 * 86_400_000;

/** Their bans, timeouts and unbans of the past year, from the Activity list: how many of each, and the newest ones. */
export async function pastRemovals(raw: any) {
  const all = await loadRemovals(cleanTarget(raw), twitchChannel(), Date.now() - YEAR);
  const count = { timeout: 0, ban: 0, unban: 0 };
  for (const a of all) count[a.kind as keyof typeof count]++;
  const items = all.slice(0, PEOPLE_LIMITS.pastShown).map(({ id, kind, time, duration, reason, moderator }) => ({ id, kind, time, duration, reason, moderator }));
  return { count, items };
}

// ---------- the streamer's own buttons ----------

/** Checks and cleans a button from the window or the file. Throws a readable error. */
export function cleanButton(raw: any, existing?: ChatButton): ChatButton {
  const label = String(raw?.label ?? '').trim();
  if (!label) throw new Error('Give the button a name.');
  if (label.length > PEOPLE_LIMITS.labelMax) throw new Error(`The name is too long (${PEOPLE_LIMITS.labelMax} characters max).`);
  const more = raw.more === undefined ? [] : raw.more;
  if (!Array.isArray(more) || more.length >= PEOPLE_LIMITS.steps) {
    throw new Error(`Use up to ${PEOPLE_LIMITS.steps} actions per button.`);
  }
  const steps = [raw, ...more].map((step, i) => {
    try {
      return cleanStep(step);
    } catch (err) {
      if (!more.length) throw err;
      throw new Error(`Action ${i + 1}: ${(err as Error).message}`);
    }
  });
  if (steps.slice(0, -1).some((s) => s.action === 'timeout')) throw new Error('Put the timeout last.');
  return { id: existing?.id ?? randomUUID(), label, uses: existing?.uses ?? 0, ...steps[0], more: steps.slice(1) };
}

function cleanStep(raw: any): Step {
  if (!ACTIONS.includes(raw?.action)) throw new Error('Pick what the button does.');
  const action = raw.action as ButtonAction;
  const text = String(raw?.text ?? '').trim();
  if (text.length > PEOPLE_LIMITS.textMax) throw new Error(`The text is too long (${PEOPLE_LIMITS.textMax} characters max).`);
  if (action === 'say' && !text) throw new Error('Write what the bot should say.');
  if (action === 'note' && !text) throw new Error('Write the note it should add.');
  const seconds = action === 'timeout' ? Number(raw?.seconds) : 600;
  if (!Number.isInteger(seconds) || seconds < MOD_LIMITS.minSeconds || seconds > MOD_LIMITS.maxSeconds) {
    throw new Error('A timeout can be 1 second to 14 days.');
  }
  const counterId = action === 'counter' ? String(raw?.counterId ?? '').slice(0, 64) : '';
  if (action === 'counter' && !counterId) throw new Error('Pick a counter.');
  const commandId = action === 'command' ? String(raw.commandId ?? '').slice(0, 64) : undefined;
  if (action === 'command' && !commandId) throw new Error('Pick a command.');
  return {
    commandId,
    action,
    text: action === 'counter' || action === 'command' ? '' : text,
    seconds,
    counterId,
    by: Number(raw?.by) === -1 ? -1 : 1,
  };
}

async function setButtons(next: ChatButton[]): Promise<void> {
  const before = buttons;
  buttons = next;
  try {
    await write('buttons', buttons);
  } catch (err) {
    buttons = before;
    throw err;
  }
  changed();
}

export async function upsertButton(raw: any): Promise<ChatButton> {
  const existing = raw?.id ? buttons.find((b) => b.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That button was deleted.');
  if (!existing && buttons.length >= PEOPLE_LIMITS.buttons) throw new Error(`That's the most buttons (${PEOPLE_LIMITS.buttons}).`);
  const button = cleanButton(raw, existing);
  await setButtons(existing ? buttons.map((b) => (b.id === button.id ? button : b)) : [...buttons, button]);
  return button;
}

export const deleteButton = (id: string): Promise<void> => setButtons(buttons.filter((b) => b.id !== id));

const availableCommands = () => featureOn('commands')
  ? listCommands().filter((c) => c.enabled && c.platforms.includes('twitch'))
  : [];

function replyFor(step: Step) {
  if (step.action !== 'command') return step.text;
  const cmd = availableCommands().find((c) => c.id === step.commandId);
  if (!cmd) throw new Error('Choose an enabled Twitch command in People.');
  return cmd.response;
}

const running = new Set<string>();
const tails = new WeakMap<ChatButton, Promise<void>>();
const services = { sendTwitchChat, moderate, broadcaster: () => signedInUser()?.login };

/** Runs a button on the person it was pressed on. Only the app window can call this, never chat. */
export async function pressButton(raw: any, api = services): Promise<{ result: string; undo: boolean }> {
  const button = buttons.find((b) => b.id === raw?.id);
  if (!button) throw new Error('That button was deleted.');
  const target = cleanTarget(raw);
  const key = `${button.id}:${keyOf(target)}`;
  if (running.has(key)) throw new Error('That button is still running for this viewer.');
  running.add(key);
  // Serialize different viewers so each press gets its own count, even after a failure.
  const previous = tails.get(button);
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  tails.set(button, current);
  try {
    return await runButton(button, target, api, previous);
  } finally {
    running.delete(key);
    if (tails.get(button) === current) tails.delete(button);
    release();
  }
}

async function runButton(button: ChatButton, target: Target, api: typeof services, previous?: Promise<void>) {
  const steps = [button, ...button.more];
  const profile = profileDataDir();
  const getChannel = target.platform === 'youtube' ? youtubeChannel : twitchChannel;
  const channel = getChannel();
  if (previous) await previous;
  // Reject an incompatible button before any earlier action can take effect.
  for (const step of steps) {
    if (target.platform === 'youtube' && ['say', 'command'].includes(step.action)) {
      throw new Error('The bot can’t post in YouTube chat yet, so this button works on Twitch messages only.');
    }
    if (step.action === 'counter' && !countersState().counters.some((c) => c.id === step.counterId)) {
      throw new Error('That counter was deleted or counters are switched off. Edit the button to pick another.');
    }
    replyFor(step);
  }
  const uses = button.uses + 1;
  const twitchTimeout = target.platform === 'twitch' && steps.at(-1)?.action === 'timeout';
  const results: string[] = [];
  for (const step of steps) {
    try {
      if (profile !== profileDataDir() || !buttons.includes(button)) throw new Error('The profile or button changed.');
      if (!featureOn('people')) throw new Error('People was switched off.');
      if (channel !== getChannel()) throw new Error('The channel changed.');
      // Twitch moderation always targets the signed-in broadcaster, even when reading another chat.
      if (twitchTimeout) {
        const login = api.broadcaster();
        if (!login) throw new Error('Connect Twitch first (Predictions → Connect Twitch).');
        if (login.toLowerCase() !== channel) throw new Error('Choose the signed-in Twitch channel before using a timeout button.');
      }
      const text = fill(replyFor(step), { user: target.user, args: [], uses, platform: target.platform, channel });
      const result = await runStep(step, target, text, api);
      results.push(steps.length > 1 && result.length > 60 ? result.slice(0, 57) + '…' : result);
    } catch (err) {
      if (!results.length) throw err;
      throw new Error(`Stopped at action ${results.length + 1}. Already done: ${results.join(' · ')}. ${(err as Error).message}`);
    }
  }
  if (profile === profileDataDir() && buttons.includes(button)) {
    button.uses = uses;
    await write('buttons', buttons).catch(() => {}); // Actions already succeeded.
  }
  return { result: results.join(' · '), undo: steps.at(-1)?.action === 'timeout' };
}

async function runStep(step: Step, target: Target, text: string, api: typeof services): Promise<string> {
  let result = '';
  switch (step.action) {
    case 'command':
    case 'say':
      if (!text) throw new Error('The message came out empty.');
      await api.sendTwitchChat(text);
      result = `Posted: ${text}`;
      break;
    case 'timeout':
      ({ result } = await api.moderate({ ...target, action: 'timeout', seconds: step.seconds, reason: text }));
      break;
    case 'note':
      await addNote({ ...target, text });
      result = `Note added to ${target.user}: ${text}`;
      break;
    case 'counter': {
      const counter = () => countersState().counters.find((c) => c.id === step.counterId);
      if (!counter()) throw new Error('That counter was deleted or counters are switched off. Edit the button to pick another.');
      await bumpCounter(step.counterId, step.by);
      result = `${counter()!.name}: ${counter()!.stream} this stream, ${counter()!.total} total`;
      break;
    }
  }
  return result;
}

// ---------- for the window ----------

export const peopleState = () => ({
  buttons,
  people: [...people.values()],
  counters: countersState().counters.map((c) => ({ id: c.id, name: c.name })),
  commands: availableCommands().map(({ id, trigger }) => ({ id, trigger })),
  canPost: sendState().canSend,
  limits: PEOPLE_LIMITS,
});

// ---------- starting ----------

/** Loads the buttons of the profile in use (at the start and after a profile switch). */
export async function reloadButtons(): Promise<void> {
  const list: ChatButton[] = [];
  for (const b of await read('buttons', profileDataDir())) {
    try {
      list.push(cleanButton(b, { ...b, id: String(b.id || randomUUID()), uses: Number(b.uses) || 0 }));
    } catch (err) {
      console.error(`Skipped a button in ${FILES.buttons}:`, (err as Error).message);
    }
  }
  buttons = list;
}

export async function loadPeople(): Promise<void> {
  const map = new Map<string, Person>();
  for (const p of await read('people', dataDir())) {
    try {
      const t = cleanTarget(p);
      const notes = (Array.isArray(p.notes) ? p.notes : [])
        .filter((n: any) => typeof n?.text === 'string' && n.text)
        .map((n: any) => ({ id: String(n.id || randomUUID()), text: n.text, time: Number(n.time) || 0 }));
      if (notes.length) map.set(keyOf(t), { ...t, notes });
    } catch {
      /* no usable account ID */
    }
  }
  people = map;
}

export async function initPeople(emitter: Emit, getTwitchChannel: () => string, getYoutubeChannel = () => ''): Promise<void> {
  emit = emitter;
  twitchChannel = getTwitchChannel;
  youtubeChannel = getYoutubeChannel;
  await Promise.all([reloadButtons(), loadPeople()]);
}
