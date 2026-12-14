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
// Matching ignores capitals, accents, repeated letters ("baaad") and common look-alikes
// ("b4d", "$", "0"). Whole words only, so "ass" never catches "class"; put * at either end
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
let matchers: { term: string; re: RegExp }[] = [];
let emit: (event: BotEvent) => void = () => {};

let on: () => boolean = () => false;
const active = () => on() && settings.enabled && matchers.length > 0;

const file = () => join(profileDataDir(), 'banned-words.json');

// Characters people swap in for letters.
const LOOKALIKES: Record<string, string> = {
  a: 'a4@', b: 'b8', e: 'e3', g: 'g9', i: 'i1!|', l: 'l1|', o: 'o0', s: 's5$', t: 't7+', z: 'z2',
};

/** Lower case, accents dropped ("café" -> "cafe"). */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

const escape = (c: string) => c.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
const escapeInClass = (c: string) => c.replace(/[\\\]^-]/g, '\\$&');

/** "bad" -> a pattern that also catches "BAAAD", "b4d" and "bád", as a whole word. */
function termPattern(term: string): RegExp | null {
  const t = fold(term).trim();
  const starStart = t.startsWith('*');
  const starEnd = t.endsWith('*');
  const core = t.replace(/^\*+|\*+$/g, '').trim();
  if (!core) return null;
  let body = '';
  // A doubled letter is one "at least two" step, not two "one or more" steps: the same match,
  // without the slow back-and-forth a long run of one letter would cause.
  for (const [run, ch] of core.matchAll(/(.)\1*/gsu)) {
    if (/\s/.test(ch)) {
      body += '[\\s._-]+';
      continue;
    }
    const set = LOOKALIKES[ch];
    body += `${set ? `[${[...set].map(escapeInClass).join('')}]` : escape(ch)}{${[...run].length},}`;
  }
  const edge = '[\\p{L}\\p{N}]';
  const before = starStart ? '' : `(?<!${edge})`;
  const after = starEnd ? `${edge}*` : `(?!${edge})`;
  const lead = starStart ? `${edge}*` : '';
  return new RegExp(`${before}${lead}${body}${after}`, 'giu');
}

/** Cleans a pasted list: one term per line or comma, no blanks, no repeats. */
export function cleanTerms(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/[\n,]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const term = item.trim().replace(/\s+/g, ' ').slice(0, BANNED_LIMITS.termMax);
    const key = fold(term);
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
    const re = termPattern(term);
    if (re) matchers.push({ term, re });
  }
}

/** The first banned term in this text, or null. Accents are folded first (same length kept for masking below). */
export function findBanned(text: string): string | null {
  if (!active() || !text) return null;
  const folded = fold(text);
  for (const m of matchers) {
    m.re.lastIndex = 0;
    if (m.re.test(folded)) return m.term;
  }
  return null;
}

/** Stars out every banned term. Works on the folded text, so it falls back to whole-text starring if folding changed the length. */
export function maskText(text: string): string {
  if (!active() || !text) return text;
  const folded = fold(text);
  if (folded.length !== text.length) {
    return findBanned(text) ? text.replace(/[^\s]/g, '*') : text;
  }
  const out = text.split(''); // UTF-16 units, same indexes as the regex matches
  let hit = false;
  for (const m of matchers) {
    m.re.lastIndex = 0;
    for (const match of folded.matchAll(m.re)) {
      hit = true;
      for (let i = match.index; i < match.index + match[0].length; i++) if (!/\s/.test(out[i])) out[i] = '*';
    }
  }
  return hit ? out.join('') : text;
}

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
  if (mine && isListCommand(msg)) return { message: { ...msg, hidden: 'list change' }, quiet: true };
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
    if (settings.terms.some((t) => fold(t) === fold(clean))) return report('sent', 'already on the banned list');
    if (settings.terms.length >= BANNED_LIMITS.termsMax) return report('error', 'the banned list is full');
    await saveBanned({ ...settings, terms: [...settings.terms, clean] });
    return report('sent', 'added to banned words');
  }
  const before = settings.terms.length;
  const terms = settings.terms.filter((t) => fold(t) !== fold(clean));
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
