// Voice actions: "When I say TNT, spawn TNT". Plain rules, no AI model, so they cost
// nothing and fire while the sentence is still being said.
//
// Only the streamer's own microphone gets here (voice.ts). Chat, !ask, the overlay, AI
// tools and MCP have no way to fire or change a rule, and while text to speech is reading
// a viewer's message out loud, nothing fires.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';
import { PhraseSpotter, words } from './voice-core.ts';
import type { VoiceLine } from './voice.ts';
import { comboText } from './keys.ts';
import { parsePress, pressKey, stopPressing, typeInMinecraft, warmUp } from './press-keys.ts';
import { findProgram, launchArgs, openProgram } from './programs.ts';
import { cleanMcCommand, runOnServer, typedCommand } from './minecraft.ts';
import { checkNewPrediction, startPrediction } from './predictions.ts';
import { setMute, switchScene } from './obs.ts';
import { bumpCounter } from './counters.ts';
import { sendTwitchChat } from './commands.ts';
import type { FeatureId } from './profiles.ts';
import type { Emit } from './types.ts';

// ---------- a rule ----------

export type VoiceAction =
  | { type: 'key'; combo: string; holdMs: number; window: string }
  | { type: 'open'; id: string; name: string }
  | { type: 'minecraft'; how: 'server' | 'type'; command: string }
  | { type: 'predict'; title: string; outcomes: string[]; windowSeconds: number }
  | { type: 'scene' | 'mute'; target: string }
  | { type: 'counter'; id: string; name: string; by: number }
  | { type: 'say'; message: string };

export interface VoiceRule {
  id: string;
  enabled: boolean;
  /** What to listen for; any one of them will do. */
  phrases: string[];
  /** Seconds before the same rule can fire again. */
  waitSec: number;
  action: VoiceAction;
}

export const VOICE_LIMITS = { rules: 100, phrases: 10, phraseMax: 60, waitMax: 3600 };
/** More than this in ten seconds means something is wrong (a loop, a radio): stop. */
const BURST = 15;

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v: unknown, min: number, max: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d;
};

function cleanAction(raw: any): VoiceAction {
  switch (raw?.type) {
    case 'key':
      return { type: 'key', combo: comboText(parsePress(raw.combo)), holdMs: int(raw.holdMs, 40, 5000, 60), window: str(raw.window, 100) };
    case 'open': {
      const id = String(raw.id ?? '').slice(0, 500);
      if (!id) throw new Error('Pick the program or game to open.');
      launchArgs(id); // throws when it isn't one from the list
      return { type: 'open', id, name: str(raw.name, 100) || 'the program' };
    }
    case 'minecraft':
      return { type: 'minecraft', how: raw.how === 'server' ? 'server' : 'type', command: cleanMcCommand(raw.command) };
    case 'predict': {
      const p = { title: str(raw.title, 200), outcomes: (Array.isArray(raw.outcomes) ? raw.outcomes : []).map((o: unknown) => str(o, 200)).filter(Boolean), windowSeconds: int(raw.windowSeconds, 30, 1800, 120) };
      const problem = checkNewPrediction(p);
      if (problem) throw new Error(problem);
      return { type: 'predict', ...p };
    }
    case 'scene':
    case 'mute': {
      const target = str(raw.target, 200);
      if (!target) throw new Error(raw.type === 'scene' ? 'Pick the OBS scene.' : 'Pick the OBS audio source.');
      return { type: raw.type, target };
    }
    case 'counter':
      if (!raw.id) throw new Error('Pick the counter.');
      return { type: 'counter', id: str(raw.id, 100), name: str(raw.name, 100), by: Number(raw.by) < 0 ? -1 : 1 };
    case 'say': {
      const message = str(raw.message, 500);
      if (!message) throw new Error('Type the message to post in chat.');
      return { type: 'say', message };
    }
  }
  throw new Error('Pick what should happen.');
}

export function cleanRule(raw: any): VoiceRule {
  const phrases: string[] = [];
  for (const p of Array.isArray(raw?.phrases) ? raw.phrases : []) {
    const s = str(p, VOICE_LIMITS.phraseMax);
    if (words(s).length && !phrases.some((x) => words(x).join(' ') === words(s).join(' '))) phrases.push(s);
  }
  if (!phrases.length) throw new Error('Type what you will say.');
  return {
    id: /^[\w-]{1,60}$/.test(String(raw?.id ?? '')) ? String(raw.id) : randomUUID(),
    enabled: raw?.enabled !== false,
    phrases: phrases.slice(0, VOICE_LIMITS.phrases),
    waitSec: int(raw?.waitSec, 0, VOICE_LIMITS.waitMax, 0),
    action: cleanAction(raw?.action),
  };
}

/** "press Shift+E", for lists and the log. */
export function describeAction(a: VoiceAction): string {
  switch (a.type) {
    case 'key': return `press ${a.combo}${a.window ? ` in ${a.window}` : ''}`;
    case 'open': return `open ${a.name}`;
    case 'minecraft': return `Minecraft: /${a.command}`;
    case 'predict': return `start the prediction "${a.title}"`;
    case 'scene': return `switch OBS to ${a.target}`;
    case 'mute': return `mute or unmute ${a.target}`;
    case 'counter': return `${a.by > 0 ? '+' : ''}${a.by} on ${a.name || 'the counter'}`;
    case 'say': return `post "${a.message}" in chat`;
  }
}

/** Actions that belong to a feature that can be switched off in a profile. */
const NEEDS: Partial<Record<VoiceAction['type'], FeatureId>> = { predict: 'predictions', scene: 'obs', mute: 'obs', counter: 'counters', say: 'commands' };

// ---------- state ----------

export interface VoiceLog {
  t: number;
  /** What was heard. */
  said: string;
  what: string;
  ok: boolean;
  detail: string;
}

let rules: VoiceRule[] = [];
let on = true;
let log: VoiceLog[] = [];
let recent: number[] = [];
const lastRun = new Map<string, number>();
let spotter = new PhraseSpotter();
let emit: Emit = () => {};
let featureOn: (id: FeatureId) => boolean = () => true;
const file = () => join(profileDataDir(), 'voice-actions.json');

export const actionsState = () => ({ type: 'voice-actions', on, rules: rules.map((r) => ({ ...r, does: describeAction(r.action) })), log, limits: VOICE_LIMITS });
const publish = () => emit(actionsState() as any);

async function load() {
  rules = [];
  on = true;
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    on = raw?.on !== false;
    for (const r of Array.isArray(raw?.rules) ? raw.rules.slice(0, VOICE_LIMITS.rules) : []) {
      try {
        rules.push(cleanRule(r));
      } catch {
        /* a rule this version doesn't know */
      }
    }
  } catch {
    /* none yet */
  }
  spotter = new PhraseSpotter();
  lastRun.clear();
  ready();
}

async function save() {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify({ version: 1, on, rules }, null, 2), 'utf8');
  ready();
  publish();
}

/** The key helper only runs while a rule needs it. */
function ready() {
  const needed = on && featureOn('voice') && rules.some((r) => r.enabled && (r.action.type === 'key' || (r.action.type === 'minecraft' && r.action.how === 'type')));
  if (needed) warmUp();
  else stopPressing();
}

// ---------- doing it ----------

const realDeps = {
  pressKey, typeInMinecraft, openProgram, findProgram, runOnServer, startPrediction, switchScene, setMute, bumpCounter, say: sendTwitchChat,
};
let deps = { ...realDeps };
/** Tests: replace some of the above (null puts the real ones back). */
export function setVoiceTestDeps(fakes: Partial<Record<keyof typeof realDeps, (...a: any[]) => any>> | null) {
  deps = { ...realDeps, ...(fakes as object ?? {}) };
  log = [];
  recent = [];
}

async function act(a: VoiceAction): Promise<string> {
  const needs = NEEDS[a.type];
  if (needs && !featureOn(needs)) throw new Error('That feature is switched off in this profile (Profile → Features…).');
  switch (a.type) {
    case 'key': await deps.pressKey(parsePress(a.combo), a.holdMs, a.window); return '';
    case 'open': await deps.openProgram(a.id); return '';
    case 'minecraft': return a.how === 'server' ? await deps.runOnServer(a.command) : (await deps.typeInMinecraft(typedCommand(a.command)), '');
    case 'predict': await deps.startPrediction({ title: a.title, outcomes: a.outcomes, windowSeconds: a.windowSeconds }); return '';
    case 'scene': await deps.switchScene(a.target); return '';
    case 'mute': return (await deps.setMute(a.target)).muted ? 'muted' : 'unmuted';
    case 'counter': await deps.bumpCounter(a.id, a.by); return '';
    case 'say': await deps.say(a.message); return '';
  }
}

async function run(rule: VoiceRule, said: string): Promise<VoiceLog> {
  const entry: VoiceLog = { t: Date.now(), said: said.slice(-120), what: describeAction(rule.action), ok: true, detail: '' };
  try {
    entry.detail = (await act(rule.action)) ?? '';
  } catch (err) {
    entry.ok = false;
    entry.detail = (err as Error).message;
  }
  log = [entry, ...log].slice(0, 50);
  publish();
  return entry;
}

// One at a time and in order, so "TNT TNT" types two whole commands.
let queue: Promise<unknown> = Promise.resolve();
let generation = 0;
/** Switched off, or another profile: what was still waiting its turn is thrown away. */
export const dropWaiting = () => { generation++; };

/** Every version of every sentence, from voice.ts. */
export function hearForActions(line: VoiceLine): void {
  if (!on || !rules.length) return;
  const active = rules.filter((r) => r.enabled);
  // Follow the sentence even while text to speech talks, so it can't fire afterwards.
  const ids = spotter.hear(line.sentence, line.text, line.stage, active);
  if (!ids.length) return;
  const now = Date.now();
  for (const id of ids) {
    const rule = active.find((r) => r.id === id)!;
    const skip = (detail: string) => {
      log = [{ t: now, said: line.text.slice(-120), what: describeAction(rule.action), ok: false, detail }, ...log].slice(0, 50);
      publish();
    };
    if (line.tts) { skip('Skipped: text to speech was talking, so this may not have been you.'); continue; }
    if (rule.waitSec && now - (lastRun.get(id) ?? -Infinity) < rule.waitSec * 1000) continue;
    recent = recent.filter((t) => now - t < 10_000);
    if (recent.length >= BURST) { skip('Skipped: too many at once.'); continue; }
    recent.push(now);
    lastRun.set(id, now);
    const gen = generation;
    queue = queue.then(async () => {
      if (gen !== generation || !on || !featureOn('voice') || !rules.some((r) => r.id === id && r.enabled)) return;
      const done = await run(rule, line.text);
      if (!done.ok) lastRun.delete(id); // it didn't happen, so saying it again may try again
    });
  }
}

// ---------- the window's buttons ----------

export async function upsertRule(raw: any): Promise<VoiceRule> {
  const rule = cleanRule(raw);
  // Only programs found on this computer, under their own name.
  if (rule.action.type === 'open') rule.action.name = (await deps.findProgram(rule.action.id)).name;
  const i = rules.findIndex((r) => r.id === rule.id);
  if (raw?.id && i < 0) throw new Error('That voice action was deleted.');
  if (i < 0 && rules.length >= VOICE_LIMITS.rules) throw new Error(`That's the most voice actions (${VOICE_LIMITS.rules}).`);
  rules = i < 0 ? [...rules, rule] : rules.map((r) => (r.id === rule.id ? rule : r));
  await save();
  return rule;
}

export async function deleteRule(id: string): Promise<void> {
  rules = rules.filter((r) => r.id !== id);
  await save();
}

export async function setActionsOn(value: boolean): Promise<void> {
  on = value;
  if (!on) dropWaiting();
  await save();
}

/** The Test button: does it now, after a few seconds when it needs a game in front. */
export async function testRule(id: string, delayMs = 0): Promise<VoiceLog> {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error('That voice action was deleted.');
  if (delayMs) await new Promise((r) => setTimeout(r, Math.min(delayMs, 10_000)));
  return run(rule, '(test)');
}

export async function reloadVoiceActions(): Promise<void> {
  dropWaiting();
  log = [];
  await load();
  publish();
}
/** The feature was switched on or off in this profile. */
export const voiceActionsSwitched = () => { if (!featureOn('voice')) dropWaiting(); ready(); };

export async function initVoiceActions(e: Emit, isFeatureOn: (id: FeatureId) => boolean): Promise<void> {
  emit = e;
  featureOn = isFeatureOn;
  await load();
}
