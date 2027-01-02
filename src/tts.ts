// Text to speech: viewers get their message read out loud on the streaming computer
// when they redeem the channel point reward you picked, or type the chat command you
// picked (e.g. "!tts hello chat"). Both can be changed at any moment in the TTS window;
// every change is saved and used right away, no restart.
//
// The voice plays through the computer's own speech engine (macOS "say", Windows
// System.Speech, Linux espeak), so it comes out of the default speakers and OBS picks
// it up as desktop audio. No account, key or download needed.
//
// Rewards are recognised from Twitch chat itself: a reward with "Require viewer to
// enter text" posts the text in chat with the reward's ID, so this works without a
// sign-in. Signing in (permission channel:read:redemptions) only adds the list of your
// rewards to pick from; "Use the next one redeemed" works without it.
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { profileDataDir } from './settings.ts';
import { hasScope, helix, signedInUser } from './twitch-auth.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import type { ChatMessage, Emit, Platform } from './types.ts';

export type Permission = 'everyone' | 'subs' | 'mods' | 'streamer';
export const REWARD_SCOPE = 'channel:read:redemptions';
export const TTS_LIMITS = { triggerMax: 30, maxCharsMax: 500, cooldownMax: 3600, queueMax: 50, blockedMax: 200 };

export interface TtsSettings {
  /** Master switch: off = nothing new is read and the queue is cleared. */
  enabled: boolean;
  command: {
    enabled: boolean;
    /** What viewers type before their message, e.g. "!tts". */
    trigger: string;
    permission: Permission;
    /** Seconds each viewer waits between messages (mods and the streamer skip it). */
    cooldownSeconds: number;
    platforms: Platform[];
  };
  reward: {
    enabled: boolean;
    /** Twitch custom reward ID ('' = none picked yet). */
    id: string;
    /** Name shown in the window. */
    title: string;
  };
  /** Voice name from the computer's list ('' = system default). */
  voice: string;
  /** -5 (slow) … 5 (fast). */
  speed: number;
  /** 0 … 100. */
  volume: number;
  /** How it is read: {user}, {message}, {platform}. */
  template: string;
  maxChars: number;
  maxQueue: number;
  skipLinks: boolean;
  readEmotes: boolean;
  /** Messages containing any of these words are not read. */
  blocked: string[];
}

export interface TtsItem {
  id: string;
  platform: Platform;
  user: string;
  source: 'command' | 'reward' | 'test';
  /** The cleaned message, without the name. */
  text: string;
  time: number;
}

export interface TtsLog {
  type: 'tts-log';
  platform: Platform;
  user: string;
  source: TtsItem['source'];
  result: 'queued' | 'cooldown' | 'not-allowed' | 'blocked' | 'empty' | 'off' | 'queue-full' | 'skipped' | 'captured';
  text: string;
  detail: string;
  time: number;
}

const DEFAULTS: TtsSettings = {
  enabled: true,
  command: { enabled: true, trigger: '!tts', permission: 'everyone', cooldownSeconds: 60, platforms: ['twitch', 'youtube'] },
  reward: { enabled: true, id: '', title: '' },
  voice: '',
  speed: 0,
  volume: 100,
  template: '{user} says {message}',
  maxChars: 200,
  maxQueue: 10,
  skipLinks: true,
  readEmotes: false,
  blocked: [],
};

let settings: TtsSettings = structuredClone(DEFAULTS);
let emit: Emit = () => {};
let twitchChannel = () => '';
const queue: TtsItem[] = [];
let speaking: TtsItem | null = null;
let lastSpoke = 0;
/** Was chat being read out at any moment since then? A microphone near the speakers hears it. */
export const spokeSince = (t: number) => speaking !== null || lastSpoke >= t;
let speaker: ChildProcess | null = null;
let capturing = false;
const log: TtsLog[] = [];
const lastByUser = new Map<string, number>();
let nextId = 1;

// Settings belong to the profile in use; the queue, log and cooldowns belong to the app.
const file = () => join(profileDataDir(), 'tts.json');

// ---------- settings ----------

function normalizeTrigger(input: unknown): string {
  const word = String(input ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!word) return '';
  return (/^[\p{L}\p{N}]/u.test(word) ? `!${word}` : word).slice(0, TTS_LIMITS.triggerMax);
}

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};

/** Merges a change from the window into the current settings and checks it. Throws a readable error. */
export function cleanSettings(patch: any, base: TtsSettings = settings): TtsSettings {
  const p = patch ?? {};
  const cmd = { ...base.command, ...(p.command ?? {}) };
  const reward = { ...base.reward, ...(p.reward ?? {}) };
  const trigger = normalizeTrigger(cmd.trigger);
  if (trigger.length < 2) throw new Error('Give the TTS command a name, like !tts.');
  const platforms = (Array.isArray(cmd.platforms) ? cmd.platforms : base.command.platforms).filter(
    (x: string): x is Platform => x === 'twitch' || x === 'youtube',
  );
  if (!platforms.length) throw new Error('Pick at least one platform for the command.');
  const PERMS: Permission[] = ['everyone', 'subs', 'mods', 'streamer'];
  const template = String(p.template ?? base.template).trim().slice(0, 100);
  const blockedRaw = p.blocked ?? base.blocked;
  const blocked = [...new Set((Array.isArray(blockedRaw) ? blockedRaw : String(blockedRaw).split(/[\n,]+/))
    .map((w: unknown) => String(w).trim().toLowerCase())
    .filter(Boolean))].slice(0, TTS_LIMITS.blockedMax) as string[];
  return {
    enabled: p.enabled === undefined ? base.enabled : p.enabled !== false,
    command: {
      enabled: cmd.enabled !== false,
      trigger,
      permission: PERMS.includes(cmd.permission) ? cmd.permission : 'everyone',
      cooldownSeconds: clampInt(cmd.cooldownSeconds, 0, TTS_LIMITS.cooldownMax, 60),
      platforms,
    },
    reward: {
      enabled: reward.enabled !== false,
      id: String(reward.id ?? '').trim().slice(0, 64),
      title: String(reward.title ?? '').trim().slice(0, 100),
    },
    voice: String(p.voice ?? base.voice).slice(0, 100),
    speed: clampInt(p.speed ?? base.speed, -5, 5, 0),
    volume: clampInt(p.volume ?? base.volume, 0, 100, 100),
    template: template.includes('{message}') ? template : '{user} says {message}',
    maxChars: clampInt(p.maxChars ?? base.maxChars, 10, TTS_LIMITS.maxCharsMax, 200),
    maxQueue: clampInt(p.maxQueue ?? base.maxQueue, 1, TTS_LIMITS.queueMax, 10),
    skipLinks: (p.skipLinks ?? base.skipLinks) !== false,
    readEmotes: (p.readEmotes ?? base.readEmotes) === true,
    blocked,
  };
}

async function load(): Promise<void> {
  try {
    settings = cleanSettings(JSON.parse(await readFile(file(), 'utf8')), structuredClone(DEFAULTS));
  } catch {
    settings = structuredClone(DEFAULTS);
  }
}

async function save(): Promise<void> {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify({ version: 1, ...settings }, null, 2), 'utf8');
}

export const ttsSettings = () => settings;

export function ttsState() {
  const me = signedInUser();
  return {
    type: 'tts',
    settings,
    speaking,
    queue,
    capturing,
    engine: engineName(),
    twitch: { signedIn: !!me, canListRewards: !!me && hasScope(REWARD_SCOPE), channel: normalizeTwitchChannel(twitchChannel()) },
  };
}

const pushState = () => emit(ttsState() as any);

export async function updateSettings(patch: any) {
  const next = cleanSettings(patch);
  const turnedOff = settings.enabled && !next.enabled;
  settings = next;
  await save();
  if (turnedOff) stopAll();
  else pushState();
  return ttsState();
}

/** Waits for the next channel point redemption with text, and makes that reward the TTS reward. */
export function setCapture(on: boolean) {
  capturing = on;
  pushState();
  return ttsState();
}

// ---------- reward list (needs the Twitch sign-in) ----------

export async function listRewards(): Promise<{ id: string; title: string; cost: number; needsText: boolean; enabled: boolean }[]> {
  const me = signedInUser();
  if (!me) throw new Error('Connect Twitch to list your rewards, or use "Use the next one redeemed".');
  if (!hasScope(REWARD_SCOPE)) throw new Error('Reconnect Twitch once so the app may read your channel point rewards.');
  const channel = normalizeTwitchChannel(twitchChannel());
  if (channel && channel !== me.login) {
    throw new Error(`Only ${channel} can list its own rewards (signed in as ${me.login}). Use "Use the next one redeemed" instead.`);
  }
  const data = await helix('GET', `/channel_points/custom_rewards?broadcaster_id=${me.userId}`);
  return (data?.data ?? [])
    .map((r: any) => ({
      id: String(r.id),
      title: String(r.title),
      cost: Number(r.cost) || 0,
      needsText: !!r.is_user_input_required,
      enabled: r.is_enabled !== false,
    }))
    .sort((a: any, b: any) => Number(b.needsText) - Number(a.needsText) || a.cost - b.cost);
}

// ---------- reading chat ----------

function rank(badges: string[]): number {
  if (badges.includes('Streamer')) return 3;
  if (badges.includes('Mod')) return 2;
  if (badges.some((b) => ['Sub', 'Founder', 'VIP', 'Member'].includes(b))) return 1;
  return 0;
}
const NEEDS: Record<Permission, number> = { everyone: 0, subs: 1, mods: 2, streamer: 3 };

function rawText(msg: ChatMessage, withEmotes: boolean): string {
  return msg.parts
    .map((p) => (p.type === 'text' ? p.text : withEmotes ? p.alt : ' '))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Makes a message safe and pleasant to read out. Returns '' if nothing is left. */
export function cleanForSpeech(text: string, s: TtsSettings = settings): string {
  let t = text;
  if (s.skipLinks) t = t.replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ').replace(/\b\S+\.(?:com|net|org|tv|gg|io|ly|co|me|xyz)(?:\/\S*)?\b/gi, ' ');
  t = t
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/(.)\1{3,}/gu, '$1$1$1') // "aaaaaaaa" -> "aaa"
    .replace(/(\b\S+\b)(?:\s+\1\b){2,}/giu, '$1 $1') // "lol lol lol lol" -> "lol lol"
    .replace(/\[\[|\]\]/g, ' ') // macOS speech commands
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > s.maxChars) t = `${t.slice(0, s.maxChars).replace(/\s+\S*$/, '')}…`;
  return t;
}

function blockedWord(text: string): string | null {
  const lower = text.toLowerCase();
  return settings.blocked.find((w) => (w.includes(' ') ? lower.includes(w) : new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(lower))) ?? null;
}

function note(entry: Omit<TtsLog, 'type' | 'time'>) {
  const e: TtsLog = { type: 'tts-log', time: Date.now(), ...entry };
  log.unshift(e);
  if (log.length > 100) log.pop();
  emit(e as any);
}

export const ttsLog = () => log;

function enqueue(msg: { platform: Platform; user: string }, source: TtsItem['source'], text: string, raw: string): void {
  const base = { platform: msg.platform, user: msg.user, source, text: raw };
  if (!settings.enabled) return note({ ...base, result: 'off', detail: 'TTS is switched off' });
  const word = blockedWord(raw);
  if (word) return note({ ...base, result: 'blocked', detail: `has a blocked word (${word})` });
  if (!text) return note({ ...base, result: 'empty', detail: 'nothing left to read after removing links and emotes' });
  if (queue.length >= settings.maxQueue) return note({ ...base, result: 'queue-full', detail: `${settings.maxQueue} already waiting` });
  queue.push({ id: String(nextId++), platform: msg.platform, user: msg.user, source, text, time: Date.now() });
  note({ ...base, text, result: 'queued', detail: source === 'reward' ? `reward: ${settings.reward.title || 'channel points'}` : settings.command.trigger });
  pushState();
  playNext();
}

/** Called for every chat message. */
export function handleChatForTts(msg: ChatMessage): void {
  if (msg.kind !== 'message') return;

  // Channel point reward with text (Twitch puts the reward ID on the chat line).
  if (msg.rewardId) {
    if (capturing) {
      capturing = false;
      settings = { ...settings, reward: { enabled: true, id: msg.rewardId, title: settings.reward.id === msg.rewardId ? settings.reward.title : `Reward redeemed by ${msg.user}` } };
      save().catch((e) => console.error('Could not save TTS settings:', e.message));
      note({ platform: msg.platform, user: msg.user, source: 'reward', result: 'captured', text: rawText(msg, true), detail: 'this reward now reads messages out loud' });
      // Fill in the real name when the list can be read.
      listRewards()
        .then((list) => {
          const r = list.find((x) => x.id === msg.rewardId);
          if (r && settings.reward.id === r.id) {
            settings = { ...settings, reward: { ...settings.reward, title: r.title } };
            save().catch(() => {});
            pushState();
          }
        })
        .catch(() => {});
    }
    if (settings.reward.enabled && settings.reward.id && msg.rewardId === settings.reward.id) {
      const raw = rawText(msg, settings.readEmotes);
      enqueue(msg, 'reward', cleanForSpeech(raw), raw);
    }
    pushState();
    return;
  }

  const full = rawText(msg, true);
  const [first, ...rest] = full.split(' ');
  const word = (first ?? '').toLowerCase();
  const userRank = rank(msg.badges);

  // Mods and the streamer can quiet it from chat.
  if (userRank >= 2 && (word === '!ttsskip' || word === '!ttsstop')) {
    if (word === '!ttsskip') skip();
    else stopAll();
    return note({ platform: msg.platform, user: msg.user, source: 'command', result: 'skipped', text: '', detail: word === '!ttsskip' ? 'skipped the current message' : 'stopped and cleared the queue' });
  }

  const c = settings.command;
  if (!c.enabled || word !== c.trigger || !c.platforms.includes(msg.platform)) return;
  const raw = rawText(msg, settings.readEmotes).replace(/^\S+\s*/, '');
  const base = { platform: msg.platform, user: msg.user, source: 'command' as const, text: rest.join(' ') };
  if (userRank < NEEDS[c.permission]) {
    return note({ ...base, result: 'not-allowed', detail: `only ${c.permission === 'subs' ? 'subs, members, VIPs and mods' : c.permission} can use ${c.trigger}` });
  }
  const key = `${msg.platform}:${msg.userId || msg.user.toLowerCase()}`;
  const now = Date.now();
  const readyAt = (lastByUser.get(key) ?? 0) + c.cooldownSeconds * 1000;
  if (now < readyAt && userRank < 2) {
    return note({ ...base, result: 'cooldown', detail: `can use it again in ${Math.ceil((readyAt - now) / 1000)} s` });
  }
  lastByUser.set(key, now);
  enqueue(msg, 'command', cleanForSpeech(raw), raw);
}

// ---------- the queue ----------

export function skip(): void {
  if (speaker) speaker.kill();
  else playNext();
}

export function stopAll(): void {
  queue.length = 0;
  if (speaker) speaker.kill();
  pushState();
}

export function removeFromQueue(id: string): void {
  const i = queue.findIndex((q) => q.id === id);
  if (i >= 0) queue.splice(i, 1);
  pushState();
}

export function testVoice(text: string): void {
  const t = cleanForSpeech(String(text ?? '').trim() || 'This is how chat will sound.');
  queue.unshift({ id: String(nextId++), platform: 'twitch', user: 'Test', source: 'test', text: t, time: Date.now() });
  pushState();
  playNext();
}

function spokenLine(item: TtsItem): string {
  if (item.source === 'test') return item.text;
  return settings.template
    .replace(/\{user\}/gi, item.user.replace(/_/g, ' '))
    .replace(/\{platform\}/gi, item.platform === 'twitch' ? 'Twitch' : 'YouTube')
    .replace(/\{message\}/gi, item.text);
}

function playNext(): void {
  if (speaking || !queue.length) return;
  const item = queue.shift()!;
  speaking = item;
  pushState();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    speaker = null;
    speaking = null;
    lastSpoke = Date.now();
    pushState();
    setTimeout(playNext, 300);
  };
  try {
    speaker = speak(spokenLine(item));
    if (!speaker) {
      // No sound engine (tests): pretend it took a moment to say.
      setTimeout(finish, Number(process.env.ZZB_TTS_FAKE_MS) || 500);
      return;
    }
    speaker.on('exit', finish);
    speaker.on('error', (err) => {
      console.error('TTS failed:', err.message);
      finish();
    });
  } catch (err) {
    console.error('TTS failed:', (err as Error).message);
    finish();
  }
}

// ---------- the computer's speech engine ----------

export function linuxSpeechEngine(path = process.env.PATH) {
  const dirs = (path || '').split(delimiter).filter(dir => isAbsolute(dir));
  for (const name of ['espeak-ng', 'espeak']) {
    for (const dir of dirs) {
      const file = join(dir, name);
      try {
        accessSync(file, constants.X_OK);
        if (statSync(file).isFile()) return file;
      } catch { /* Try the next directory. */ }
    }
  }
  return null;
}

export function macVoices(output: string) {
  return output.split('\n').flatMap(line => {
    const m = line.match(/^(.+?)\s+([a-z]{2,3}(?:[_-][A-Za-z0-9]+)+)\s+#/);
    return m ? [{ name: m[1].trim(), lang: m[2] }] : [];
  });
}

// Prevent chat from injecting speech directives into say or phoneme sequences into eSpeak.
export const speechText = (text: string) => text.replace(/\[{2,}/g, ' ');

function engineName(): string {
  if (process.env.ZZB_TTS_ENGINE === 'none') return 'none (test mode)';
  if (process.platform === 'darwin') return 'macOS voices';
  if (process.platform === 'win32') return 'Windows voices';
  return 'espeak';
}

const WIN_SPEAK = [
  '[Console]::InputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  'if ($env:ZZB_TTS_VOICE) { try { $s.SelectVoice($env:ZZB_TTS_VOICE) } catch {} }',
  '$s.Rate = [int]$env:ZZB_TTS_RATE',
  '$s.Volume = [int]$env:ZZB_TTS_VOLUME',
  '$s.Speak([Console]::In.ReadToEnd())',
].join('; ');

const WIN_VOICES = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Speech',
  '(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }',
].join('; ');

/** Starts speaking; the process exits when done (kill it to stop). Null when there is no engine. */
function speak(text: string): ChildProcess | null {
  if (process.env.ZZB_TTS_ENGINE === 'none') return null;
  const { voice, speed, volume } = settings;
  let child: ChildProcess;
  if (process.platform === 'darwin') {
    const args = ['-r', String(175 + speed * 30)];
    if (voice) args.unshift('-v', voice);
    child = spawn('say', args, { stdio: ['pipe', 'ignore', 'ignore'] });
    child.stdin!.end(`[[volm ${(volume / 100).toFixed(2)}]] ${speechText(text)}`);
  } else if (process.platform === 'win32') {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_SPEAK], {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      env: { ...process.env, ZZB_TTS_VOICE: voice, ZZB_TTS_RATE: String(speed * 2), ZZB_TTS_VOLUME: String(volume) },
    });
    child.stdin!.end(text);
  } else {
    const args = ['--stdin', '-s', String(175 + speed * 30), '-a', String(Math.round(volume * 2))];
    if (voice) args.push('-v', voice);
    const engine = linuxSpeechEngine();
    if (!engine) throw new Error('Install espeak-ng or espeak to use text to speech on Linux.');
    child = spawn(engine, args, { stdio: ['pipe', 'ignore', 'ignore'] });
    child.stdin!.end(speechText(text));
  }
  child.stdin?.on('error', () => {});
  return child;
}

let voiceCache: { name: string; lang: string }[] | null = null;

/** Voices installed on this computer. */
export function listVoices(): Promise<{ name: string; lang: string }[]> {
  if (voiceCache) return Promise.resolve(voiceCache);
  if (process.env.ZZB_TTS_ENGINE === 'none') return Promise.resolve([{ name: 'Test Voice', lang: 'en_US' }]);
  return new Promise((resolve) => {
    const done = (list: { name: string; lang: string }[]) => {
      if (list.length) voiceCache = list;
      resolve(list);
    };
    if (process.platform === 'darwin') {
      execFile('say', ['-v', '?'], { timeout: 10_000 }, (err, out) => {
        if (err) return done([]);
        done(macVoices(out));
      });
    } else if (process.platform === 'win32') {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_VOICES], { timeout: 15_000, windowsHide: true }, (err, out) => {
        if (err) return done([]);
        done(out.split(/\r?\n/).filter((l) => l.includes('|')).map((l) => { const [name, lang] = l.split('|'); return { name: name.trim(), lang: (lang ?? '').trim() }; }));
      });
    } else {
      const engine = linuxSpeechEngine();
      if (!engine) return done([]);
      execFile(engine, ['--voices'], { timeout: 10_000 }, (err, out) => {
        if (err) return done([]);
        done(out.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length > 4).map((c) => ({ name: c[4], lang: c[1] })));
      });
    }
  });
}

/** Loads the TTS settings of the profile in use (after a profile switch). */
export async function reloadTts(): Promise<void> {
  await load();
  capturing = false; // a reward picked now would land in the new profile
  if (!settings.enabled) stopAll();
  else pushState();
}

export async function initTts(emitter: Emit, getTwitchChannel: () => string): Promise<void> {
  emit = emitter;
  twitchChannel = getTwitchChannel;
  await load();
}
