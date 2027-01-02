// Counters: numbers that chat can change, like deaths, wins or fails. "!deaths" shows the
// count, "!deaths add 3" and "!deaths remove 1" change it. Each counter keeps a running
// total and a number for this stream, and has its own rules for who may change it, how much
// at once and how often. Made in the Commands window (Counters tab), saved per profile in
// counters.json in the app-data folder.
//
// {deaths} and {deaths_stream} work in command replies, timed messages and on-stream text.
// A counter can also write its number into one OBS text source the streamer picked. That is
// the only thing in OBS that chat can ever change, and only the text in it.
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { profileDataDir } from './settings.ts';
import { commandUsing, normalizeTrigger, setCounterHook, type CounterAnswer } from './commands.ts';
import { PLACEHOLDERS, pushValues, setExtraValues } from './onstream.ts';
import { canWriteObs, obsState, onObsChange, setSourceText } from './obs.ts';
import type { ChatMessage, Emit, Platform } from './types.ts';

export type Role = 'anyone' | 'subs' | 'vips' | 'members' | 'mods';

export interface Change {
  /** For a change from chat, the chat message it came from ("youtube:…"), so it is known after a restart. */
  id: string;
  by: string;
  /** Where it was typed; null when it was made in the app. */
  platform: Platform | null;
  time: number;
  /** 'add' moves both numbers, 'total' sets the total, 'stream' sets this stream's number. */
  what: 'add' | 'total' | 'stream';
  /** What was asked for: how much to add (below 0 to remove), or the number to set. */
  amount: number;
  /** How far each number really moved (remove stops at 0). */
  total: number;
  stream: number;
  undone: boolean;
}

export interface Counter {
  id: string;
  /** Used in the fill-ins: "deaths" gives {deaths} and {deaths_stream}. */
  name: string;
  trigger: string;
  aliases: string[];
  enabled: boolean;
  total: number;
  stream: number;
  /** Who may add and remove. The streamer always can. */
  changeRoles: Role[];
  viewerAdds: boolean;
  /** Who may ask for the number. */
  viewRoles: Role[];
  /** Most one add or remove may move it. */
  maxStep: number;
  /** Seconds between changes, for everyone but the streamer. */
  waitSeconds: number;
  /** Seconds between answers to "!deaths" (mods and the streamer skip it). */
  checkWaitSeconds: number;
  /** What the bot says after a change, and when asked. Empty: it says nothing. */
  changedReply: string;
  checkedReply: string;
  /** The OBS text source it writes to, or ''. */
  obsSource: string;
  obsText: string;
  /** Newest first. */
  changes: Change[];
}

export const COUNTER_LIMITS = { nameMax: 30, replyMax: 500, aliasesMax: 10, maxStep: 1000, waitMax: 3600, totalMax: 999_999_999, counters: 50, changes: 20 };

const ROLES: Role[] = ['anyone', 'subs', 'vips', 'members', 'mods'];
const ROLE_BADGES: Record<Exclude<Role, 'anyone'>, string[]> = { subs: ['Sub', 'Founder'], vips: ['VIP'], members: ['Member'], mods: ['Mod'] };
/** Fill-ins that already mean something in replies, timed messages or alerts. */
const BUILT_IN = ['user', 'target', 'args', 'count', 'platform', 'channel', 'random', 'time', 'amount', 'message'];
const HANDLED_MAX = 2000;

let counters: Counter[] = [];
/** The profile folder these counters came from: saves go there even while the profile is being switched. */
let dir = '';
/** Entries in counters.json this version can't use. They are written back as they were, never lost. */
let unusable: unknown[] = [];
/** Why counters.json must not be written over, or ''. */
let saveBlocked = '';
let emit: Emit = () => {};
let allowed: () => boolean = () => true;
/** YouTube messages sent before this were typed before these counters were in use. */
let countFrom = 0;
const lastChange = new Map<string, number>();
const lastCheck = new Map<string, number>();
/** Chat messages already counted. YouTube sends recent ones again each time the app reconnects. */
const handled = new Set<string>();

// ---------- checking input ----------

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = v === '' || v === null ? NaN : Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};

/** A whole number typed by a person, from `min` to `max`, or null for anything else. */
export function wholeNumber(v: unknown, min: number, max: number): number | null {
  const s = String(v ?? '').trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

function cleanRoles(raw: unknown, fallback: Role[]): Role[] {
  if (!Array.isArray(raw)) return fallback;
  const picked = ROLES.filter((r) => raw.includes(r));
  return picked.includes('anyone') ? ['anyone'] : picked;
}

const fillIns = (name: string) => [name, `${name}_stream`];

function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim().toLowerCase();
  if (!name) throw new Error('Give the counter a name, like deaths.');
  if (name.length > COUNTER_LIMITS.nameMax) throw new Error(`The name is too long (${COUNTER_LIMITS.nameMax} characters max).`);
  if (!/^[a-z0-9][a-z0-9_]*$/.test(name) || /^\d+$/.test(name)) {
    throw new Error('Use letters, numbers and _ in the name, with at least one letter. For example: boss_deaths.');
  }
  return name;
}

/** Checks and cleans a counter sent from the window or read from the file. Throws a readable error. */
export function cleanCounter(raw: any, others: Counter[], existing?: Counter): Counter {
  const name = cleanName(raw?.name);
  const taken = fillIns(name).find((f) => BUILT_IN.includes(f) || Object.hasOwn(PLACEHOLDERS, f));
  if (taken) throw new Error(`{${taken}} already means something else in this app. Pick another name.`);
  const twin = others.find((c) => fillIns(c.name).some((f) => fillIns(name).includes(f)));
  if (twin) {
    throw new Error(twin.name === name ? `There is already a counter called ${name}.` : `${name} clashes with the counter ${twin.name}, because {${twin.name}_stream} and {${name}_stream} are fill-ins too. Pick another name.`);
  }

  const trigger = normalizeTrigger(raw?.trigger || name);
  if (trigger.length < 2) throw new Error('Type what viewers write in chat, like !deaths.');
  const aliases = [...new Set((Array.isArray(raw?.aliases) ? raw.aliases : String(raw?.aliases ?? '').split(/[\s,]+/))
    .map(normalizeTrigger)
    .filter((a: string) => a.length >= 2 && a !== trigger))]
    .slice(0, COUNTER_LIMITS.aliasesMax) as string[];
  const words = [trigger, ...aliases];
  for (const c of others) {
    const word = words.find((w) => c.trigger === w || c.aliases.includes(w));
    if (word) throw new Error(`${word} is already used by the counter ${c.name}.`);
  }

  // A renamed counter keeps its own replies and OBS text working.
  const text = (v: unknown, fallback: string) => {
    let s = String(v ?? fallback).trim();
    if (existing && existing.name !== name) s = s.replace(/\{(\w+)\}/g, (whole, key: string) => {
      const i = fillIns(existing.name).indexOf(key.toLowerCase());
      return i < 0 ? whole : `{${fillIns(name)[i]}}`;
    });
    if (s.length > COUNTER_LIMITS.replyMax) throw new Error(`That text is too long (${COUNTER_LIMITS.replyMax} characters max).`);
    return s;
  };
  const label = name[0].toUpperCase() + name.slice(1).replaceAll('_', ' ');
  const number = (v: unknown, what: string) => {
    const n = wholeNumber(v ?? 0, 0, COUNTER_LIMITS.totalMax);
    if (n === null) throw new Error(`Type ${what} as a whole number, 0 or more.`);
    return n;
  };
  const obsSource = String(raw?.obsSource ?? '').slice(0, 200);
  const sharing = obsSource && others.find((c) => c.obsSource === obsSource);
  if (sharing) throw new Error(`The counter ${sharing.name} already writes to "${obsSource}" in OBS. Pick another text source.`);

  return {
    id: existing?.id ?? randomUUID(),
    name,
    trigger,
    aliases,
    enabled: raw?.enabled !== false,
    total: number(raw?.total, 'the total'),
    stream: number(raw?.stream, "this stream's number"),
    viewerAdds: raw?.viewerAdds === true,
    changeRoles: cleanRoles(raw?.changeRoles, ['subs', 'vips', 'members', 'mods']),
    viewRoles: cleanRoles(raw?.viewRoles, ['anyone']),
    maxStep: clampInt(raw?.maxStep, 1, COUNTER_LIMITS.maxStep, 10),
    waitSeconds: clampInt(raw?.waitSeconds, 0, COUNTER_LIMITS.waitMax, 10),
    checkWaitSeconds: clampInt(raw?.checkWaitSeconds, 0, COUNTER_LIMITS.waitMax, 5),
    changedReply: text(raw?.changedReply, `${label}: {${name}_stream} this stream, {${name}} total`),
    checkedReply: text(raw?.checkedReply, `{${name}_stream} this stream, {${name}} total`),
    obsSource,
    obsText: text(raw?.obsText, `${label}: {${name}}`),
    changes: existing?.changes ?? [],
  };
}

function cleanChanges(raw: unknown): Change[] {
  const list: Change[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!['add', 'total', 'stream'].includes(c?.what) || ![c.amount, c.total, c.stream].every(Number.isInteger)) continue;
    list.push({
      id: String(c.id || randomUUID()),
      by: String(c.by ?? ''),
      platform: c.platform === 'twitch' || c.platform === 'youtube' ? c.platform : null,
      time: Number(c.time) || 0,
      what: c.what,
      amount: c.amount,
      total: c.total,
      stream: c.stream,
      undone: c.undone === true,
    });
  }
  return list.slice(0, COUNTER_LIMITS.changes);
}

// ---------- saving ----------

let queue: Promise<void> = Promise.resolve();

/** Windows refuses a file while a virus scanner or backup is using it: try again shortly. */
export async function whenFree<T>(use: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await use();
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
      await new Promise((done) => setTimeout(done, 50 * attempt));
    }
  }
}

/** Writes the numbers as they are right now, after any write still going. Whole file or nothing. */
function save(): Promise<void> {
  const folder = dir;
  const blocked = saveBlocked;
  const text = JSON.stringify({ version: 1, counters: [...counters, ...unusable] }, null, 2);
  const write = queue.then(async () => {
    if (blocked) throw new Error(blocked);
    await mkdir(folder, { recursive: true });
    const tmp = join(folder, 'counters.json.tmp');
    await writeFile(tmp, text, 'utf8');
    await whenFree(() => rename(tmp, join(folder, 'counters.json')));
  });
  queue = write.catch((err) => console.error('Could not save counters:', (err as Error).message));
  return write;
}

async function load(): Promise<void> {
  const folder = profileDataDir();
  const path = join(folder, 'counters.json');
  await queue;
  const list: Counter[] = [];
  const skipped: unknown[] = [];
  let blocked = '';
  let text = '';
  try {
    text = await whenFree(() => readFile(path, 'utf8'));
    const raw = JSON.parse(text);
    if (!Array.isArray(raw?.counters)) throw new Error('there is no list of counters in it');
    for (const c of raw.counters) {
      try {
        list.push({ ...cleanCounter(c, list), id: String(c.id || randomUUID()), changes: cleanChanges(c.changes) });
      } catch (err) {
        skipped.push(c);
        console.error(`Skipped a counter in counters.json (it stays in the file): ${(err as Error).message}`);
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('Could not read counters.json:', (err as Error).message);
      // Damaged: keep a copy and start empty. Still locked by another program: it may be fine, so leave it alone.
      const copied = text && (await whenFree(() => copyFile(path, join(folder, 'counters-unreadable.json'))).then(() => true, () => false));
      if (copied) console.error('A copy is kept as counters-unreadable.json.');
      else if (text || !(err instanceof SyntaxError)) {
        blocked = 'Not saved: the file counters.json could not be read when the app started, and saving now would erase it. Restart the app and try again.';
      }
    }
  }
  // A change counted just before a restart is not counted again when YouTube repeats its message.
  for (const c of list) for (const x of c.changes) if (x.platform) handled.add(x.id);
  counters = list;
  unusable = skipped;
  saveBlocked = blocked;
  dir = folder;
  lastChange.clear();
  lastCheck.clear();
  countFrom = Date.now();
}

/** Tells the window, the on-stream text and OBS about new numbers. */
function publish() {
  emit({ type: 'counters', ...countersState() });
  pushValues();
  void syncObs();
}

// ---------- the numbers ----------

// Reserve existing words even while counters are switched off.
export const counterTriggers = () => counters.map(({ trigger, aliases }) => ({ trigger, aliases }));
export const countersState = () => ({ counters: allowed() ? counters : [] });

/** {deaths: "340", deaths_stream: "12", ...} for every counter, or nothing while the feature is off. */
export function counterValues(): Record<string, string> {
  const values: Record<string, string> = {};
  if (allowed()) {
    for (const c of counters) {
      values[c.name] = String(c.total);
      values[`${c.name}_stream`] = String(c.stream);
    }
  }
  return values;
}

const within = (n: number) => Math.min(Math.max(n, 0), COUNTER_LIMITS.totalMax);

/** Moves the numbers, remembers who did it, and saves. Returns the counter as it is now. */
function change(c: Counter, what: Change['what'], amount: number, msg?: ChatMessage): { counter: Counter; saved: Promise<void> } {
  const next = moved(c, what, amount);
  // Listed even when nothing moved (set to the same number, remove at 0): undoing an older change makes it again.
  const entry: Change = {
    id: msg ? messageKey(msg) : randomUUID(),
    by: msg?.user ?? 'You',
    platform: msg?.platform ?? null,
    time: Date.now(),
    what,
    amount,
    total: next.total - c.total,
    stream: next.stream - c.stream,
    undone: false,
  };
  const counter = { ...c, ...next, changes: [entry, ...c.changes].slice(0, COUNTER_LIMITS.changes) };
  return { counter, saved: replace(counter) };
}

type Numbers = Pick<Counter, 'total' | 'stream'>;

/** Both numbers after one change. */
const moved = (n: Numbers, what: Change['what'], amount: number): Numbers => ({
  total: what === 'add' ? within(n.total + amount) : what === 'total' ? within(amount) : n.total,
  stream: what === 'add' ? within(n.stream + amount) : what === 'stream' ? within(amount) : n.stream,
});

const messageKey = (msg: ChatMessage) => `${msg.platform}:${msg.id}`;

function replace(counter: Counter): Promise<void> {
  counters = counters.map((c) => (c.id === counter.id ? counter : c));
  const saved = save();
  publish();
  return saved;
}

function find(id: unknown): Counter {
  const c = counters.find((x) => x.id === id);
  if (!c) throw new Error('That counter was deleted.');
  return c;
}

// ---------- what the Counters tab calls ----------

export async function upsertCounter(raw: any): Promise<Counter> {
  if (saveBlocked) throw new Error(saveBlocked);
  const existing = raw?.id ? find(raw.id) : undefined;
  if (!existing && counters.length >= COUNTER_LIMITS.counters) throw new Error(`That's the most counters (${COUNTER_LIMITS.counters}).`);
  // Fields left out keep their value, so saving a setting never puts back an old number.
  const cleaned = cleanCounter({ ...existing, ...raw }, counters.filter((c) => c.id !== existing?.id), existing);
  // Words it already had are not checked again: a clash made while counters were off must not block other edits.
  const words = [cleaned.trigger, ...cleaned.aliases].filter((w) => w !== existing?.trigger && !existing?.aliases.includes(w));
  const clash = commandUsing(words);
  if (clash) throw new Error(`${words.find((w) => clash.trigger === w || clash.aliases.includes(w))} is already used by the command ${clash.trigger}.`);
  if (!existing) {
    counters = [...counters, cleaned];
    const saved = save();
    publish();
    await saved;
    return cleaned;
  }
  for (const source of [existing.obsSource, cleaned.obsSource]) written.delete(source); // saving always writes to OBS again
  // Typing new numbers is a change like any other: it shows in the list and can be undone.
  const { total, stream } = cleaned;
  let saved = replace({ ...cleaned, total: existing.total, stream: existing.stream });
  if (total !== existing.total) saved = change(find(existing.id), 'total', total).saved;
  if (stream !== existing.stream) saved = change(find(existing.id), 'stream', stream).saved;
  await saved;
  return find(existing.id);
}

export async function deleteCounter(id: string): Promise<void> {
  counters = counters.filter((c) => c.id !== id);
  const saved = save();
  publish();
  await saved;
}

/** The +1 and -1 buttons. Others then wait as usual, so a mod doesn't count the same death again. */
export async function bumpCounter(id: string, by: unknown): Promise<void> {
  const c = find(id);
  if (by !== 1 && by !== -1) throw new Error('Unknown change.');
  lastChange.set(c.id, Date.now());
  await change(c, 'add', by).saved;
}

export async function newStream(id: string): Promise<void> {
  await change(find(id), 'stream', 0).saved;
}

/**
 * Takes one change back: goes to the numbers from before the changes in the list, then makes
 * every change that still stands again. So a number set since (a corrected total, a new
 * stream) stays, and undoing everything always ends where it began.
 */
export async function undoChange(id: string, changeId: string): Promise<void> {
  const c = find(id);
  const at = c.changes.findIndex((x) => x.id === changeId);
  const undo = c.changes[at];
  if (!undo) throw new Error('That change is too old to undo.');
  if (undo.undone) throw new Error('That change was already undone.');
  let numbers: Numbers = { total: c.total, stream: c.stream };
  for (const x of c.changes) {
    if (!x.undone) numbers = { total: numbers.total - x.total, stream: numbers.stream - x.stream };
  }
  numbers = moved(numbers, 'add', 0); // a file changed by hand may not add up: never below 0
  const changes = c.changes.toReversed().map((x, i, all) => { // oldest first
    if (x.undone || i === all.length - 1 - at) return { ...x, undone: true };
    const before = numbers;
    numbers = moved(before, x.what, x.amount);
    return { ...x, total: numbers.total - before.total, stream: numbers.stream - before.stream };
  }).reverse();
  await replace({ ...c, ...numbers, changes });
}

// ---------- chat ----------

export type Request =
  | { kind: 'check' }
  | { kind: 'add'; amount: number }
  | { kind: 'total'; amount: number }
  | { kind: 'stream' }
  | { kind: 'bad'; why: string };

/** Reads what came after "!deaths". Anything that isn't exactly a change never changes the number. */
export function parseRequest(args: string[], maxStep: number): Request {
  const [verb = '', number, ...extra] = args;
  switch (verb.toLowerCase()) {
    case 'add':
    case 'remove': {
      const amount = number === undefined ? 1 : wholeNumber(number, 1, maxStep);
      if (amount === null || extra.length) return { kind: 'bad', why: `use a whole number from 1 to ${maxStep}` };
      return { kind: 'add', amount: verb.toLowerCase() === 'add' ? amount : -amount };
    }
    case 'set': {
      const amount = wholeNumber(number, 0, COUNTER_LIMITS.totalMax);
      if (amount === null || extra.length) return { kind: 'bad', why: 'use a whole number, like set 340' };
      return { kind: 'total', amount };
    }
    case 'new':
      return number === undefined ? { kind: 'stream' } : { kind: 'bad', why: 'nothing goes after new' };
    default:
      return { kind: 'check' };
  }
}

/** Whether these badges are in the ticked boxes. The streamer always is. */
export function roleAllows(roles: Role[], badges: string[]): boolean {
  if (badges.includes('Streamer') || roles.includes('anyone')) return true;
  return roles.some((r) => r !== 'anyone' && ROLE_BADGES[r].some((b) => badges.includes(b)));
}

/** Chat apps add invisible characters so the same line can be sent twice; they aren't words. */
const visible = (words: string[]) => words.map((w) => w.replace(/[\p{Cf}͏\u{e0000}-\u{e0fff}]/gu, '')).filter(Boolean);

/** Called for chat messages that start with a word no command uses. Null when it isn't a counter. */
export function runCounter(msg: ChatMessage, allWords: string[]): CounterAnswer | null {
  // Shared Chat also brings the partner channel's messages: their deaths are not ours.
  if (!allowed() || msg.otherChannel) return null;
  const [first = '', ...args] = visible(allWords);
  const word = first.toLowerCase();
  const c = counters.find((x) => x.enabled && (x.trigger === word || x.aliases.includes(word)));
  if (!c) return null;

  const now = Date.now();
  const key = messageKey(msg);
  const answer = (result: CounterAnswer['result'], detail = '', template = ''): CounterAnswer => ({ trigger: c.trigger, result, detail, template });
  // YouTube hands over recent messages again after a reconnect or restart: never count those twice.
  if (handled.has(key)) return answer('ignore');
  handled.add(key);
  if (handled.size > HANDLED_MAX) handled.delete(handled.values().next().value!);
  if (msg.platform === 'youtube' && msg.time < countFrom) return answer('ignore');

  const streamer = msg.badges.includes('Streamer');
  const mod = streamer || msg.badges.includes('Mod');
  const waitLeft = (last: Map<string, number>, seconds: number) => Math.ceil(((last.get(c.id) ?? 0) + seconds * 1000 - now) / 1000);
  // Parse a bare number like add N. Only positive changes get viewer permissions.
  const shortcut = c.viewerAdds && /^[-+.0-9]/.test(args[0] ?? '');
  const signed = shortcut && /^[+-]\d+$/.test(args[0] ?? '');
  const request = parseRequest(signed
    ? [args[0].startsWith('-') ? 'remove' : 'add', args[0].slice(1), ...args.slice(1)]
    : shortcut ? ['add', ...args] : args, c.maxStep);

  if (request.kind === 'check') {
    if (!roleAllows(c.viewRoles, msg.badges)) return answer('not-allowed', 'not in the "who can check it" boxes');
    const left = waitLeft(lastCheck, c.checkWaitSeconds);
    if (left > 0 && !mod) return answer('cooldown', `answered a moment ago, ready in ${left} s`);
    lastCheck.set(c.id, now);
    return answer('reply', '', c.checkedReply);
  }

  const modsOnly = request.kind === 'total' || request.kind === 'stream';
  if (modsOnly && !mod) return answer('not-allowed', 'only mods and you can use set and new');
  const viewerAdd = shortcut && request.kind === 'add' && request.amount > 0 && roleAllows(c.viewRoles, msg.badges);
  if (!modsOnly && !viewerAdd && !roleAllows(c.changeRoles, msg.badges)) return answer('not-allowed', 'not in the "who can change it" boxes');
  if (request.kind === 'bad') return answer('error', `nothing changed: ${request.why}`);
  const left = waitLeft(lastChange, c.waitSeconds);
  if (left > 0 && !streamer) return answer('cooldown', `changed a moment ago, ready in ${left} s`);
  lastChange.set(c.id, now);

  const { counter, saved } = change(c, request.kind, request.kind === 'stream' ? 0 : request.amount, msg);
  saved.catch(() => {
    emit({ type: 'command', source: 'counter', platform: msg.platform, user: msg.user, trigger: c.trigger, result: 'error', reply: '', detail: 'counted, but it could not be saved to disk; the number is lost if the app closes now', time: Date.now() });
  });
  return answer('reply', `now ${counter.stream} this stream, ${counter.total} total`, c.changedReply);
}

// ---------- OBS ----------

/** What the app last wrote in each OBS text source, so it only writes when the text is new. */
const written = new Map<string, string>();
let obsCollection = '';
let syncing = false;

const obsTextFor = (c: Counter, values: Record<string, string>) =>
  c.obsText.replace(/\{(\w+)\}/g, (whole, key: string) => (Object.hasOwn(values, key.toLowerCase()) ? values[key.toLowerCase()] : whole));

/** Brings the OBS text sources up to date. Runs on its own: chat and the count never wait for OBS. */
async function syncObs(): Promise<void> {
  const s = obsState();
  // After a reconnect or another scene collection, nothing is known about what the sources show.
  if (s.status !== 'connected' || s.collection !== obsCollection) written.clear();
  obsCollection = s.collection;
  for (const source of written.keys()) if (!s.textSources.includes(source)) written.delete(source); // deleted in OBS
  if (syncing) return; // the loop below looks again after each write
  syncing = true;
  const failed = new Map<string, string>();
  try {
    for (;;) {
      const now = obsState();
      if (!canWriteObs() || !allowed()) return;
      const values = counterValues();
      const next = counters
        .filter((c) => c.obsSource && now.textSources.includes(c.obsSource))
        .map((c) => ({ source: c.obsSource, text: obsTextFor(c, values) }))
        .find((t) => written.get(t.source) !== t.text && failed.get(t.source) !== t.text);
      if (!next) return;
      written.set(next.source, next.text);
      try {
        await setSourceText(next.source, next.text);
      } catch (err) {
        written.delete(next.source);
        failed.set(next.source, next.text); // tried again at the next change, or when OBS reconnects
        console.error(`Could not write "${next.source}" in OBS:`, (err as Error).message);
      }
    }
  } finally {
    syncing = false;
  }
}

// ---------- starting ----------

/** Loads the counters of the profile in use (at the start and after a profile switch). */
export async function reloadCounters(): Promise<void> {
  await load();
  publish();
}

/** Call when the feature is switched on or off. Nothing typed while it was off counts later. */
export function countersSwitched(): void {
  countFrom = Date.now();
  publish();
}

export async function initCounters(emitter: Emit, featureAllowed: () => boolean): Promise<void> {
  emit = emitter;
  allowed = featureAllowed;
  setCounterHook({
    values: counterValues,
    run: runCounter,
    using: (words) => (allowed() ? counters.find((c) => words.includes(c.trigger) || c.aliases.some((a) => words.includes(a)))?.name : undefined),
  });
  setExtraValues(counterValues);
  onObsChange(() => void syncObs());
  await reloadCounters();
}
