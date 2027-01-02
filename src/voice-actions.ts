// Voice actions: "When I say TNT, spawn TNT". Plain rules, no AI model, so they cost
// nothing and fire while the sentence is still being said.
//
// Only the streamer's own microphone gets here (voice.ts). Chat, !ask, the overlay, AI
// tools and MCP have no way to fire or change a rule, and while text to speech is reading
// a viewer's message out loud, nothing fires.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { hideSpeech, listening } from './voice.ts';
import { Listener, entries, normalize, numberIn, type ListeningPlan } from './voice-triggers.ts';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';
import { PhraseSpotter, words } from './voice-core.ts';
import type { VoiceLine } from './voice.ts';
import { comboText } from './keys.ts';
import { checkTarget, parsePress, pressKey, stopPressing, typeInMinecraft, warmUp } from './press-keys.ts';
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
export const voiceCommandPhrases = () => rules.filter(rule => rule.enabled).flatMap(rule => rule.phrases);
let on = true;
let log: VoiceLog[] = [];
let recent: number[] = [];
const lastRun = new Map<string, number>();
let spotter = new PhraseSpotter();
let emit: Emit = () => {};
let featureOn: (id: FeatureId) => boolean = () => true;
const file = () => join(profileDataDir(), 'voice-actions.json');

export const actionsState = () => ({ type: 'voice-actions', on, blind: listener.blind, rules: listener.blind ? [] : rules.map((r) => ({ ...r, does: describeAction(r.action) })), log: listener.blind ? [] : log, limits: VOICE_LIMITS });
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
  const dir = profileDataDir();
  const path = file();
  const payload = JSON.stringify({ version: 1, on, rules }, null, 2);
  await mkdir(dir, { recursive: true });
  await writeFile(path, payload, 'utf8');
  if (path !== file()) return;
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
  checkTarget, pressKey, typeInMinecraft, openProgram, findProgram, runOnServer, startPrediction, switchScene, setMute, bumpCounter, say: sendTwitchChat,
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
  const gen = generation;
  const entry: VoiceLog = { t: Date.now(), said: said.slice(-120), what: describeAction(rule.action), ok: true, detail: '' };
  try {
    entry.detail = (await act(rule.action)) ?? '';
  } catch (err) {
    entry.ok = false;
    entry.detail = (err as Error).message;
  }
  if (gen !== generation || listener.blind) return entry;
  log = [entry, ...log].slice(0, 50);
  publish();
  return entry;
}

// One at a time and in order, so "TNT TNT" types two whole commands.
let queue: Promise<unknown> = Promise.resolve();
let generation = 0;
/** Switched off, or another profile: what was still waiting its turn is thrown away. */
let cancel = new AbortController();
export function dropWaiting() {
  generation++;
  cancel.abort();
  cancel = new AbortController();
  stopPressing();
}

/** Every version of every sentence, from voice.ts. */
export function hearForActions(line: VoiceLine): void {
  if (!on) return;
  if (available()) {
    tick();
    listener.hear(line, Date.now(), trigger => launch(trigger.group) !== false);
  }
  if (!rules.length) return;
  const active = rules.filter((r) => r.enabled);
  // Follow the sentence even while text to speech talks, so it can't fire afterwards.
  const ids = spotter.hear(line.sentence, line.text, line.stage, active);
  if (!ids.length) return;
  const now = Date.now();
  for (const id of ids) {
    const rule = active.find((r) => r.id === id)!;
    const skip = (detail: string) => {
      if (listener.blind) return;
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
  const profile = profileDataDir();
  const rule = cleanRule(raw);
  // Only programs found on this computer, under their own name.
  if (rule.action.type === 'open') rule.action.name = (await deps.findProgram(rule.action.id)).name;
  if (profile !== profileDataDir()) throw new Error('Profile changed.');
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
  if (!on) stopAttempt();
  await save();
}

/** The Test button: does it now, after a few seconds when it needs a game in front. */
export async function testRule(id: string, delayMs = 0): Promise<VoiceLog> {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error('That voice action was deleted.');
  if (listener.blind) throw new Error('End the challenge before testing an action.');
  const gen = generation;
  if (delayMs) await delay(Math.min(delayMs, 10_000), undefined, { signal: cancel.signal });
  const result = queue.then(() => {
    if (gen !== generation || !on || !featureOn('voice') || !rules.includes(rule)) throw new Error('Test cancelled.');
    return run(rule, '(test)');
  });
  queue = result.catch(() => {});
  return result;
}

export async function reloadVoiceActions(): Promise<void> {
  resetTriggers();
  await load();
  publish();
}
/** The feature was switched on or off in this profile. */
export const voiceActionsSwitched = () => { if (!available()) stopAttempt(); ready(); };

export async function initVoiceActions(e: Emit, isFeatureOn: (id: FeatureId) => boolean): Promise<void> {
  emit = e;
  featureOn = isFeatureOn;
  resetTriggers();
  await load();
}

// Triggers & Actions. A flat group references saved actions by ID, so a group
// cannot recurse or smuggle new instructions into a run request.
type Step = VoiceAction | { type: 'wait'; ms: number } | { type: 'buzzer' } | { type: 'overlay'; message: string };
interface Plan extends ListeningPlan {
  actions: { id: string; name: string; step: Step }[];
  groups: { id: string; name: string; steps: string[] }[];
}
const defaults = (): Plan => ({
  actions: [], groups: [], triggers: [], lists: [], exclude: [],
  challenge: { pool: '', start: 5, max: 10, minutes: 10, mode: 'frequent' },
});
function collection<T>(rows: any, read: (r: any) => T) {
  const ids = new Set<string>();
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('Use up to 100 items.');
  return rows.map(r => {
    const name = str(r.name, 80);
    if (!name || typeof r.id !== 'string' || !/^[\w-]{1,60}$/.test(r.id) || ids.has(r.id)) throw new Error('Give each item a name and a unique ID.');
    ids.add(r.id);
    return { id: r.id as string, name, ...read(r) };
  });
}
function cleanStep(s: any): Step {
  if (s?.type === 'wait') return { type: 'wait', ms: numberIn(s.ms, 1, 60000) };
  if (s?.type === 'buzzer') return { type: 'buzzer' };
  if (s?.type === 'overlay' && str(s.message, 120)) return { type: 'overlay', message: str(s.message, 120) };
  const action = cleanAction(s);
  if (action.type === 'key') {
    if (!/^[\w .-]{1,100}$/.test(action.window)) throw new Error('Enter the exact Windows process name, without .exe.');
    action.window = action.window.replace(/\.exe$/i, '');
    if (!action.window) throw new Error('Choose a target process.');
  }
  return action;
}
export function cleanPlan(raw: any): Plan {
  const actions = collection(raw.actions, a => ({ step: cleanStep(a.step) }));
  const lists = collection(raw.lists, l => ({ entries: entries(l.entries) }));
  const groups = collection(raw.groups, g => {
    if (!Array.isArray(g.steps) || !g.steps.length || g.steps.length > 32 || g.steps.some((id: unknown) => !actions.some(a => a.id === id)))
      throw new Error('Pick 1 to 32 saved actions for each group. Remove references before deleting an action.');
    const targets = new Set<string>();
    for (const id of g.steps) {
      const step = actions.find(a => a.id === id)!.step;
      if (step.type === 'key') targets.add(step.window.toLowerCase());
    }
    if (targets.size > 1) throw new Error('Use the same target process for all key presses in a group.');
    return { steps: g.steps as string[] };
  });
  const triggers = collection(raw.triggers, t => {
    if (!groups.some(g => g.id === t.group)) throw new Error('Choose a saved group for every trigger.');
    if (!['phrase', 'list', 'frequency', 'challenge'].includes(t.kind)) throw new Error('Pick a trigger.');
    if (t.kind === 'list' && !lists.some(l => l.id === t.list)) throw new Error('Choose a saved list for every list trigger.');
    const phrase = normalize(str(t.phrase, 100));
    if ((t.kind === 'phrase' || t.kind === 'frequency') && !phrase) throw new Error('Enter what to listen for.');
    if (t.kind === 'frequency' && phrase.includes(' ')) throw new Error('Count one word at a time.');
    return { kind: t.kind, group: t.group, phrase, list: str(t.list, 60), enabled: t.enabled === true, once: t.once === true,
      count: numberIn(t.count ?? 3, 1, 100), seconds: numberIn(t.seconds ?? 60, 1, 3600), cooldown: numberIn(t.cooldown ?? 0, 0, 3600) };
  });
  const c = raw.challenge;
  if (!['frequent', 'random', 'manual'].includes(c.mode) || (c.pool && !lists.some(l => l.id === c.pool))) throw new Error('Check the challenge mode and starting list.');
  const max = numberIn(c.max, 1, 50);
  return { actions, groups, triggers, lists, exclude: entries(raw.exclude, true),
    challenge: { pool: c.pool || '', mode: c.mode, max, start: numberIn(c.start, 1, max), minutes: numberIn(c.minutes, 1, 1440) } };
}

const available = () => featureOn('voice') && featureOn('triggers');
const planFile = () => join(profileDataDir(), 'voice-triggers.json');
let plan = defaults();
let listener = new Listener(plan);
let revision = randomUUID();
let history: { t: number; text: string }[] = [];
let running = false;
let warning = '';
let banner = '';
let bannerUntil = 0;
let buzz = '';
let buzzUntil = 0;
function note(text: string) { history = [{ t: Date.now(), text }, ...history].slice(0, 40); }
function clearOverlay() {
  banner = buzz = '';
  bannerUntil = buzzUntil = 0;
}
export function stopAttempt() {
  dropWaiting();
  clearOverlay();
  if (listener.blind) {
    log = [];
    hideSpeech(false);
  }
  listener = new Listener(plan);
  publish();
}
function resetTriggers() {
  // A reload must never publish the previous profile's rules or history.
  rules = [];
  log = [];
  recent = [];
  stopAttempt();
  warning = '';
  history = [];
  revision = randomUUID();
  plan = defaults();
  try { plan = cleanPlan(JSON.parse(readFileSync(planFile(), 'utf8'))); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') warning = 'Could not load voice-triggers.json. Check the file before saving.';
  }
  listener = new Listener(plan);
}
function tick() {
  if (!on || !available()) return;
  const result = listener.tick(Date.now());
  if (result !== undefined) note(result ? 'Added a word' : 'No eligible word this interval');
}
setInterval(tick, 1000).unref();

export function viewerState() {
  if (!available() || !on) return {};
  const now = Date.now();
  return { words: listener.active, violation: now < listener.until ? listener.violation : '',
    banner: now < bannerUntil ? banner : '', buzz: now < buzzUntil ? buzz : '' };
}
export function triggerState(includePlan = false) {
  if (!available()) return { enabled: false };
  return { enabled: true, listening: listening(), revision, warning, running, history, spent: listener.spent, size: listener.active.length, next: listener.next,
    plan: includePlan && !listener.blind ? plan : undefined };
}

function launch(id: string, dry = false, manual = false) {
  const group = plan.groups.find(g => g.id === id);
  if (!group) throw new Error('Choose a saved group.');
  const actions = group.steps.map(key => plan.actions.find(a => a.id === key)!);
  const steps = actions.map(a => a.step);
  const target = steps.find(s => s.type === 'key')?.window;
  const description = listener.blind ? 'Group' : group.name;
  if (dry) {
    note('Dry run · ' + actions.map(({ name, step }) => {
      if (step.type === 'wait') return step.ms + ' ms';
      if (step.type === 'key') return listener.blind ? 'key' : describeAction(step) + ' for ' + step.holdMs + ' ms';
      return listener.blind ? step.type : name + ' (' + step.type + ')';
    }).join(' → '));
    return;
  }
  if (running) { note('Skipped while another group was running'); return false; }
  recent = recent.filter(t => Date.now() - t < 10000);
  if (recent.length >= BURST) { note('Skipped too many requests'); return false; }
  recent.push(Date.now());
  running = true;
  const { signal } = cancel;
  const rev = revision;
  const gen = generation;
  queue = queue.then(async () => {
    let index = 0;
    try {
      if (manual && (target || steps.some(s => s.type === 'minecraft' && s.how === 'type'))) {
        note('Switch to the target now. Starting in five seconds.');
        await delay(5000, undefined, { signal });
      }
      for (const step of steps) {
        index++;
        if (signal.aborted || !on || !available() || rev !== revision) return;
        // A macro stays bound to one process, including its non-key steps.
        // The key helper checks again at each key-down and throughout the hold.
        if (target && step.type !== 'key') {
          await deps.checkTarget(target);
          if (signal.aborted || !on || !available() || rev !== revision) return;
        }
        if (step.type === 'wait') await delay(step.ms, undefined, { signal });
        else if (step.type === 'overlay') { banner = step.message; bannerUntil = Date.now() + 5000; }
        else if (step.type === 'buzzer') { buzz = randomUUID(); buzzUntil = Date.now() + 2000; }
        else if (step.type === 'key') await deps.pressKey(parsePress(step.combo), step.holdMs, step.window, true);
        else await act(step);
      }
      if (gen === generation) note(`Completed ${steps.length} steps · ${description}`);
    } catch {
      if (!signal.aborted && gen === generation) note(`Stopped at step ${index} (${steps[index - 1].type}). Check the target and feature settings.`);
    } finally { running = false; }
  });
  return true;
}
export async function controlTriggers(body: any) {
  if (!available() || body.revision !== revision) throw new Error('Reopen Voice to load this profile.');
  switch (body.op) {
    case 'save': {
      if (listener.blind || warning) throw new Error('Finish the challenge and check the settings file first.');
      const saveGeneration = generation;
      const next = cleanPlan(body.plan);
      for (const { step } of next.actions) if (step.type === 'open') step.name = (await deps.findProgram(step.id)).name;
      if (revision !== body.revision || listener.blind || !available() || generation !== saveGeneration) throw new Error('Settings changed. Reopen Voice.');
      if (JSON.stringify(next).length > 250000) throw new Error('Use fewer or shorter entries.');
      const file = planFile();
      mkdirSync(profileDataDir(), { recursive: true });
      writeFileSync(file + '.tmp', JSON.stringify(next, null, 2));
      renameSync(file + '.tmp', file);
      plan = next;
      revision = randomUUID();
      stopAttempt();
      break;
    }
    case 'start':
      if (!on || listener.blind) throw new Error('Enable Voice actions and finish any previous challenge.');
      listener.start(Date.now());
      dropWaiting();
      log = [];
      history = [];
      hideSpeech(true);
      publish();
      note('Started challenge');
      break;
    case 'end': stopAttempt(); note('Ended challenge'); break;
    case 'add':
      if (!listener.blind || !['word', 'random', 'frequent'].includes(body.mode)) throw new Error('Start a challenge first.');
      note(listener.add(body.mode, str(body.word, 100)) ? 'Added a word' : 'No eligible word');
      break;
    case 'rearm': listener.rearm(); note('Rearmed'); break;
    case 'stop': await setActionsOn(false); note('Emergency stop'); break;
    case 'cancel': dropWaiting(); clearOverlay(); note('Cancelled'); break;
    case 'dry': launch(body.id, true); break;
    case 'run':
      if (!on || listener.blind) throw new Error('Enable actions and end the challenge before running a group manually.');
      launch(body.id, false, true);
      break;
    default: throw new Error('Choose a control.');
  }
  return triggerState(true);
}
