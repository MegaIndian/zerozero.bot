// Banned words: a backup filter for what reaches your stream through this app.
//
// Twitch's own tools come first: AutoMod and Blocked Terms stop a message for everyone in
// your chat before any app sees it (YouTube has Blocked words in YouTube Studio). This list
// only catches what gets past those, on the parts of your stream this app controls:
//   - the chat overlay and the app's chat list (hide the message, or star out the word)
//   - alerts on stage.html ({message} and {user} of a sub, cheer or Super Chat)
//   - commands, counters, !ask and text to speech (never run on a message with a banned word)
//   - what the bot posts in Twitch chat (never posted with a banned word in it)
//
// Matching ignores capitals, accents, invisible characters, repeated letters ("baaad") and
// common look-alikes ("b4d", "$", "0", Cyrillic "а"). Whole words only, so "ass" never catches "class"; put * at either end
// to catch longer words too ("dumb*" catches "dumbest"). Each profile has its own list
// (banned-words.json in its folder); Profile > Features switches the whole thing on or off.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';
import type { BotEvent, ChatMessage, MessagePart } from './types.ts';

export type BannedAction = 'hide' | 'mask';

export interface BannedSettings {
  enabled: boolean;
  /** hide = keep the whole message off the overlay; mask = show it with the word starred out. */
  action: BannedAction;
  /** Also hide messages from viewers whose name contains a banned word. */
  checkNames: boolean;
  /** Mods (and you) can type !banword / !unbanword in chat. */
  modsCanEdit: boolean;
  terms: string[];
}

export const BANNED_LIMITS = { termMax: 60, termsMax: 2000 };
export const CHAT_ADD = '!banword';
export const CHAT_REMOVE = '!unbanword';

const DEFAULTS: BannedSettings = { enabled: true, action: 'hide', checkNames: true, modsCanEdit: true, terms: [] };

let settings: BannedSettings = { ...DEFAULTS };
let matchers: Matcher[] = [];
let emit: (event: BotEvent) => void = () => {};

let on: () => boolean = () => false;
const active = () => on() && settings.enabled && matchers.length > 0;

const file = () => join(profileDataDir(), 'banned-words.json');

// Characters people swap in for letters.
const LOOKALIKES: Record<string, string> = {
  a: 'a4@', b: 'b8', e: 'e3', g: 'g9', i: 'i1!|', l: 'l1|', o: 'o0', s: 's5$', t: 't7+', z: 'z2',
};

// Cyrillic and Greek letters that look the same as a Latin one.
const SAME_SHAPE = new Map(Object.entries({
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', н: 'h', һ: 'h', і: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', о: 'o', р: 'p', ѕ: 's', т: 't', у: 'y', х: 'x',
  α: 'a', ι: 'i', κ: 'k', β: 'b', ε: 'e', ζ: 'z', η: 'h', μ: 'm', ν: 'n', τ: 't', ο: 'o', ρ: 'p', υ: 'u', χ: 'x',
  ς: 'σ', // the same letter, written differently at the end of a word
}));

// Greek capitals that only look Latin as capitals. A Greek word still matches itself: both sides change,
// and the small letters of these join them.
const CAPITAL_SHAPE = new Map(Object.entries({ Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Μ: 'm', Ν: 'n', Τ: 't', β: 'b', ε: 'e', ζ: 'z', η: 'h', μ: 'm', ν: 'n', τ: 't' }));

/** One plain letter, and which part of the original text it came from. */
interface Folded {
  ch: string;
  from: number;
  to: number;
  /** A letter or digit (what a whole word is made of). */
  word: boolean;
  /** Something invisible was before it: a word may start here, or just go on. */
  split: boolean;
}

/**
 * Lower case, accents dropped ("café" -> "cafe"), invisible characters dropped (a zero-width space
 * inside a word changes nothing on screen) and look-alike letters made Latin.
 */
function fold(text: string): Folded[] {
  const out: Folded[] = [];
  let at = 0;
  let split = false;
  for (const c of text) {
    const from = at;
    at += c.length;
    if (c < '\x7f') {
      const ch = c.toLowerCase();
      out.push({ ch, from, to: at, word: (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'), split });
      split = false;
      continue;
    }
    for (const part of CAPITAL_SHAPE.get(c) ?? c.normalize('NFKD').toLowerCase()) {
      if (/[\p{M}\p{Cf}\p{DI}]/u.test(part)) {
        if (!/\p{M}/u.test(part)) split = true;
        continue;
      }
      const ch = SAME_SHAPE.get(part) ?? part;
      out.push({ ch, from, to: at, word: /[\p{L}\p{N}]/u.test(ch), split });
      split = false;
    }
  }
  return out;
}

const foldText = (text: string) => fold(text).map((f) => f.ch).join('');

/** One letter of a term: what may stand for it, and whether it may be repeated. */
interface Step {
  set: string | null; // null = a gap between two words
  repeat: boolean;
}

interface Matcher {
  term: string;
  steps: Step[];
  starStart: boolean;
  starEnd: boolean;
}

/** "bad" -> steps that also catch "BAAAD", "b4d" and "bád", as a whole word. */
function matcherFor(term: string): Matcher | null {
  const t = foldText(term).trim();
  const core = t.replace(/^\*+|\*+$/g, '').trim();
  if (!core) return null;
  const steps: Step[] = [];
  // A doubled letter needs at least two, so "ass" never catches "as".
  for (const [run, ch] of core.matchAll(/(\s)\s*|(.)\2*/gsu)) {
    if (ch) {
      steps.push({ set: null, repeat: true });
      continue;
    }
    const letters = [...run];
    for (let i = 0; i < letters.length; i++) steps.push({ set: LOOKALIKES[letters[0]] ?? letters[0], repeat: i === letters.length - 1 });
  }
  return { term, steps, starStart: t.startsWith('*'), starEnd: t.endsWith('*') };
}

const fits = (step: Step, ch: string) => (step.set === null ? /[\s._-]/.test(ch) : step.set.includes(ch));

/**
 * Goes through the text once per term, keeping track of every way the term could still match.
 * Not a regular expression on purpose: "i" and "l" share look-alikes, and one message of "||||||"
 * could keep a pattern busy for seconds, with the whole bot waiting.
 * Calls `hit` with the first and last letter of each match; stops when it returns true.
 */
function eachMatch(m: Matcher, text: Folded[], hit: (first: number, last: number) => boolean | void): void {
  const last = m.steps.length - 1;
  const began: number[] = new Array(last + 1).fill(-1); // where the match now at this step started
  let top = -1; // the furthest step in use
  for (let p = 0; p < text.length; p++) {
    const { ch } = text[p];
    const canStart = m.starStart || p === 0 || !text[p - 1].word || text[p].split;
    let newTop = -1;
    for (let j = Math.min(top + 1, last); j >= 0; j--) {
      let from = -1;
      if (fits(m.steps[j], ch)) {
        if (m.steps[j].repeat) from = began[j];
        const before = j ? began[j - 1] : canStart ? p : -1;
        if (before >= 0 && (from < 0 || before < from)) from = before;
      }
      began[j] = from;
      if (from >= 0 && newTop < 0) newTop = j;
    }
    top = newTop;
    if (began[last] < 0 || (!m.starEnd && text[p + 1]?.word && !text[p + 1].split)) continue;
    let first = began[last];
    let end = p;
    if (m.starStart) while (first > 0 && text[first - 1].word) first--;
    if (m.starEnd) while (text[end + 1]?.word) end++;
    if (hit(first, end)) return;
  }
}

/** Cleans a pasted list: one term per line or comma, no blanks, no repeats. */
export function cleanTerms(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/[\n,]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const term = item.trim().replace(/\s+/g, ' ').slice(0, BANNED_LIMITS.termMax);
    const key = foldText(term);
    if (!term.replace(/\*/g, '').trim() || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length >= BANNED_LIMITS.termsMax) break;
  }
  return out;
}

function rebuild() {
  matchers = [];
  for (const term of settings.terms) {
    const m = matcherFor(term);
    if (m) matchers.push(m);
  }
}

/** The first banned term in this text, or null. */
export function findBanned(text: string): string | null {
  if (!active() || !text) return null;
  const folded = fold(text);
  for (const m of matchers) {
    let found = false;
    eachMatch(m, folded, () => (found = true));
    if (found) return m.term;
  }
  return null;
}

/** Stars out every banned term, and nothing else. */
export function maskText(text: string): string {
  if (!active() || !text) return text;
  const folded = fold(text);
  const out = text.split(''); // UTF-16 units, the same positions as `from` and `to`
  let hit = false;
  for (const m of matchers) {
    eachMatch(m, folded, (first, last) => {
      hit = true;
      for (let i = folded[first].from; i < folded[last].to; i++) if (!/\s/.test(out[i])) out[i] = '*';
    });
  }
  return hit ? out.join('') : text;
}

/** A name as it may be shown on stream. */
export const screenName = (name: string): string => (settings.checkNames && findBanned(name) ? 'a viewer' : name);

/** True when this Activity row (a follow, a ban and why) has a banned word in it, so it stays off the stream. */
export const activityBanned = (a: { user?: string; recipient?: string; moderator?: string; reason?: string; message?: string }): boolean =>
  [...(settings.checkNames ? [a.user, a.recipient, a.moderator] : []), a.reason, a.message].some((t) => typeof t === 'string' && findBanned(t) !== null);

const textOf = (parts: MessagePart[]) => parts.map((p) => (p.type === 'text' ? p.text : p.alt)).join('');

/** What chat looks like after the banned list, plus whether it should run commands. */
export interface Screened {
  /** The message to show, alert and run commands on. */
  message: ChatMessage;
  /** True when the message must not run commands, !ask or count for timed messages. */
  quiet: boolean;
}

/**
 * Runs one chat message through the list.
 * Paid messages (cheers, Super Chats, subs) are never hidden, only starred, so the alert still plays.
 * `mine` is false for someone else's chat (other-chats.ts): !banword typed there is just a message.
 */
export function screen(msg: ChatMessage, mine = true): Screened {
  if (!on()) return { message: msg, quiet: false };
  if (mine && isListCommand(msg)) return { message: { ...msg, user: active() ? screenName(msg.user) : msg.user, hidden: 'list change' }, quiet: true };
  if (!active()) return { message: msg, quiet: false };

  const nameHit = settings.checkNames ? findBanned(msg.user) : null;
  const textHit = findBanned(textOf(msg.parts));
  if (!nameHit && !textHit) return { message: msg, quiet: false };

  const masked: ChatMessage = {
    ...msg,
    user: nameHit ? 'a viewer' : msg.user,
    parts: msg.parts.map((p) => (p.type === 'text' ? { ...p, text: maskText(p.text) } : p)),
    banned: nameHit ?? textHit ?? undefined,
  };
  if (msg.kind === 'highlight' || settings.action === 'mask') return { message: masked, quiet: true };
  return { message: { ...msg, hidden: nameHit ?? textHit ?? '' }, quiet: true };
}

// ---------- !banword / !unbanword in chat ----------

function isListCommand(msg: ChatMessage): boolean {
  const first = textOf(msg.parts).trim().split(/\s+/)[0]?.toLowerCase();
  return first === CHAT_ADD || first === CHAT_REMOVE;
}

const canEdit = (msg: ChatMessage) =>
  msg.badges.includes('Streamer') || (settings.modsCanEdit && msg.badges.includes('Mod'));

/** Handles !banword and !unbanword from you or a mod. Reports only in the app, never in chat (that would repeat the word). */
export async function handleListCommand(msg: ChatMessage): Promise<void> {
  if (!on() || msg.kind !== 'message' || !isListCommand(msg)) return;
  const [first, ...rest] = textOf(msg.parts).trim().split(/\s+/);
  const word = first.toLowerCase();
  const term = rest.join(' ');
  const report = (result: 'sent' | 'not-allowed' | 'error', detail: string) =>
    emit({ type: 'command', platform: msg.platform, user: msg.user, trigger: word, result, reply: '', detail, time: Date.now() });

  if (!canEdit(msg)) return report('not-allowed', settings.modsCanEdit ? 'only mods and you can change banned words' : 'only you can change banned words');
  const [clean] = cleanTerms([term]);
  if (!clean) return report('error', `type the word after it, like ${word} badword`);

  if (word === CHAT_ADD) {
    // "a*" would hide nearly all of chat. In the app's own window you can still add it.
    if (/^\*|\*$/.test(clean) && foldText(clean).replace(/[^\p{L}\p{N}]/gu, '').length < 3) return report('error', 'a word with * needs at least 3 letters');
    if (settings.terms.some((t) => foldText(t) === foldText(clean))) return report('sent', 'already on the banned list');
    if (settings.terms.length >= BANNED_LIMITS.termsMax) return report('error', 'the banned list is full');
    await saveBanned({ ...settings, terms: [...settings.terms, clean] });
    return report('sent', 'added to banned words');
  }
  const before = settings.terms.length;
  const terms = settings.terms.filter((t) => foldText(t) !== foldText(clean));
  if (terms.length === before) return report('error', 'that word is not on the banned list');
  await saveBanned({ ...settings, terms });
  return report('sent', 'removed from banned words');
}

// ---------- saving ----------

export const bannedSettings = () => settings;

function cleanSettings(raw: any): BannedSettings {
  return {
    enabled: raw?.enabled !== false,
    action: raw?.action === 'mask' ? 'mask' : 'hide',
    checkNames: raw?.checkNames !== false,
    modsCanEdit: raw?.modsCanEdit !== false,
    terms: cleanTerms(raw?.terms),
  };
}

export async function saveBanned(raw: unknown): Promise<BannedSettings> {
  settings = cleanSettings(raw);
  rebuild();
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify(settings, null, 2), 'utf8');
  emit({ type: 'banned-words', count: settings.terms.length });
  return settings;
}

/** Shows what the overlay would do with a sample message (the "Try it" box). */
export function tryText(text: string): { shown: string; hit: string | null; action: BannedAction } {
  const hit = findBanned(text);
  return { hit, action: settings.action, shown: hit && settings.action === 'mask' ? maskText(text) : text };
}

export async function initBanned(emitter: (event: BotEvent) => void, isOn: () => boolean): Promise<void> {
  emit = emitter;
  on = isOn;
  await reloadBanned();
}

/** Loads the list of the profile in use: at the start and after a profile switch. */
export async function reloadBanned(): Promise<void> {
  try {
    settings = cleanSettings(JSON.parse(await readFile(file(), 'utf8')));
  } catch {
    settings = { ...DEFAULTS };
  }
  rebuild();
}
