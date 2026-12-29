// Voice: live text of what the streamer says, on its own, with no AI model involved.
//
//   - The microphone and speech to text run in the app's window (public/voice.js), on this
//     computer. Only text reaches this file, and it comes in while you are still talking.
//   - Others listen to it: voice actions ("when I say TNT…", voice-actions.ts) and, when it
//     is switched on too, AI auto-Predictions (auto-predictions.ts).
//   - Nothing is written to disk unless "Save what I say" is on. Then it goes to the
//     transcript folder in the app-data folder, for as long as the streamer picked.
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir, profileDataDir } from './settings.ts';
import { whenFree } from './counters.ts';
import { locked, replaceLines } from './retention.ts';
import { cleanKeep, isNoise, streamDay, type Stage, unloop } from './voice-core.ts';
import type { Emit } from './types.ts';

// ---------- settings ----------

export interface VoiceSettings {
  /** The microphone. Off until the streamer switches it on. */
  on: boolean;
  /** Microphone picked in the window ('' = the computer's default). */
  micId: string;
  speechModel: (typeof SPEECH_MODELS)[number];
}
const SPEECH_MODELS = ['auto', 'fast-tiny', 'fast-base', 'tiny', 'base', 'small', 'base-multi'] as const;
const DEFAULTS: VoiceSettings = { on: false, micId: '', speechModel: 'auto' };

export function cleanVoice(raw: any): VoiceSettings {
  return {
    on: raw?.on === true,
    micId: String(raw?.micId ?? '').slice(0, 200),
    speechModel: SPEECH_MODELS.includes(raw?.speechModel) ? raw.speechModel : 'auto',
  };
}

/** Saving is for the whole app, like saved chat: switching profiles must not delete anything. */
export interface SaveSettings {
  save: boolean;
  /** Minutes to keep it; 0 is forever. */
  keepMin: number;
}

const voiceFile = () => join(profileDataDir(), 'voice.json');
const saveFile = () => join(dataDir(), 'transcript-settings.json');
let settings: VoiceSettings = { ...DEFAULTS };
let saving: SaveSettings = { save: false, keepMin: 0 };

async function readJson(file: string): Promise<any> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function load() {
  const own = await readJson(voiceFile());
  // Before Voice had its own window the microphone was picked in AI Predictions.
  const old = own ? null : await readJson(join(profileDataDir(), 'auto-predictions.json'));
  settings = cleanVoice(own ?? (old ? { micId: old.micId } : null));
  const s = await readJson(saveFile());
  saving = { save: s?.save === true, keepMin: cleanKeep(s?.keepMin) };
}

// ---------- what is being said ----------

export interface VoiceLine {
  /** The same for every version of one sentence. */
  sentence: string;
  text: string;
  stage: Stage;
  /** When it started being said (ms). */
  t: number;
  /** The app's own text to speech was talking, so this may be a viewer's message, not the streamer. */
  tts: boolean;
}

const RECENT_MS = 5 * 60_000;
let emit: Emit = () => {};
let allowed: () => boolean = () => true;
let ttsSince: (t: number) => boolean = () => false;
let recent: { t: number; text: string }[] = [];
/** The window that listens; a second open window can't add a second copy. */
let listener: { id: string; at: number } | null = null;
type VoiceHandler = (line: VoiceLine, timedMic: boolean) => void;
const handlers: VoiceHandler[] = [];

/** Calls `fn` with every version of every sentence while Voice is on. */
export const onVoice = (fn: VoiceHandler) => { handlers.push(fn); };

export const voiceOn = () => settings.on && allowed();
export const listening = () => voiceOn() && Boolean(listener && Date.now() - listener.at < 30_000);

const trim = () => { recent = recent.filter((l) => l.t >= Date.now() - RECENT_MS).slice(-200); };

/** Text from the page that listens. Also sent without text now and then, to say it is still listening. */
export function heard(raw: any): { accepted: boolean } {
  if (!voiceOn()) return { accepted: false };
  const now = Date.now();
  const id = String(raw?.clientId ?? '').slice(0, 64);
  if (listener && listener.id !== id && now - listener.at < 30_000) return { accepted: false };
  if (raw?.bye) { // that window stopped listening: another one can start right away
    listener = null;
    publish();
    return { accepted: true };
  }
  const was = listening();
  listener = { id, at: now };
  if (!was) publish();
  let text = String(raw?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!text || isNoise(text)) return { accepted: true };
  const stage: Stage = raw?.stage === 'final' || raw?.stage === 'pause' ? raw.stage : 'talking';
  if (stage === 'talking') text = unloop(text);
  const spoken = Number(raw?.spokenAt);
  const t = Number.isFinite(spoken) ? Math.min(now, Math.max(now - 30_000, spoken)) : now;
  const line: VoiceLine = { sentence: `${id}:${String(raw?.sentence ?? '').slice(0, 40)}`, text, stage, t, tts: ttsSince(t - 500) };
  if (stage === 'final') {
    recent.push({ t, text });
    trim();
    if (saving.save) saveLine(t, text, line.tts);
  }
  emit({ type: 'voice-line', t, text, stage, sentence: line.sentence });
  // Timed challenges cannot accept a missing, inferred or clamped onset.
  // Older voice actions keep accepting the original line as before.
  const timedMic = was && raw.spokenAt === t && raw.clientId === id && typeof raw.text === 'string' &&
    (typeof raw.sentence === 'string' || Number.isSafeInteger(raw.sentence)) &&
    String(raw.sentence).length <= 40 && !raw.tts && !raw.replay;
  for (const fn of handlers) {
    try {
      fn(line, timedMic);
    } catch (err) {
      console.error('Voice:', (err as Error).message);
    }
  }
  return { accepted: true };
}

export function voiceState() {
  trim();
  return { type: 'voice', active: allowed(), settings, saving, listening: listening(), recent: recent.slice(-60) };
}
const publish = () => emit(voiceState() as any);

// ---------- the saved transcript (one small file per UTC day, like saved chat) ----------

export interface SavedLine {
  t: number;
  m: string;
  /** Text to speech was talking, so this may be a viewer's message. */
  r?: 1;
}
const DAY = 86_400_000;
const dir = () => join(dataDir(), 'transcript');
const fileFor = (t: number) => join(dir(), `${new Date(t).toISOString().slice(0, 10)}.jsonl`);

function saveLine(t: number, text: string, readOut: boolean) {
  locked(async () => {
    await mkdir(dir(), { recursive: true });
    await appendFile(fileFor(t), JSON.stringify({ t, m: text, ...(readOut ? { r: 1 } : {}) }) + '\n', 'utf8');
  }).catch((err) => console.error('Could not save what was said:', (err as Error).message));
}

async function files(): Promise<string[]> {
  try {
    return (await readdir(dir())).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  } catch {
    return [];
  }
}

async function readLines(file: string): Promise<SavedLine[]> {
  let text = '';
  try {
    text = await whenFree(() => readFile(join(dir(), file), 'utf8'));
  } catch (err) {
    // Any other problem must not look like an empty file: that one would be deleted.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: SavedLine[] = [];
  for (const l of text.split('\n')) {
    try {
      const r = JSON.parse(l);
      if (typeof r.t === 'number' && typeof r.m === 'string') out.push(r);
    } catch {
      /* an empty or half-written line */
    }
  }
  return out;
}

/** Deletes saved lines for which `gone` is true. Returns how many. */
async function drop(gone: (l: SavedLine) => boolean, inFile: (start: number) => boolean): Promise<number> {
  let n = 0;
  let stuck = 0;
  for (const f of await files()) {
    if (!inFile(Date.parse(f.slice(0, 10)))) continue;
    n += await locked(async () => {
      const lines = await readLines(f);
      const kept = lines.filter((l) => !gone(l));
      if (kept.length === lines.length && lines.length) return 0;
      await replaceLines(join(dir(), f), kept.map((l) => JSON.stringify(l)));
      return lines.length - kept.length;
    }).catch(() => {
      stuck++; // in use by another program: carry on with the other days
      return 0;
    });
  }
  if (stuck) throw new Error(`Not everything was deleted: ${stuck} transcript file${stuck === 1 ? ' is' : 's are'} in use by another program. Try again in a moment.`);
  return n;
}

/** Deletes everything older than the picked time. */
export async function pruneTranscript(now = Date.now()): Promise<number> {
  if (!saving.keepMin) return 0;
  const cutoff = now - saving.keepMin * 60_000;
  return drop((l) => l.t < cutoff, (start) => start < cutoff);
}

let pruneTimer: NodeJS.Timeout | undefined;
function schedulePrune() {
  clearInterval(pruneTimer);
  if (!saving.keepMin) return;
  const run = () => void pruneTranscript().catch((err) => console.error('Could not tidy the transcript:', (err as Error).message));
  run();
  // "Keep 1 minute" is checked every 15 seconds, "keep 30 days" every hour.
  pruneTimer = setInterval(run, Math.min(3_600_000, Math.max(15_000, saving.keepMin * 15_000)));
  pruneTimer.unref?.();
}

/** The days with something saved, newest first. */
export async function transcriptDays(): Promise<{ day: string; lines: number; from: number; to: number }[]> {
  const days = new Map<string, { day: string; lines: number; from: number; to: number }>();
  await locked(async () => {});
  for (const f of await files()) {
    for (const l of await readLines(f)) {
      const day = streamDay(l.t);
      const d = days.get(day);
      if (!d) days.set(day, { day, lines: 1, from: l.t, to: l.t });
      else {
        d.lines++;
        d.from = Math.min(d.from, l.t);
        d.to = Math.max(d.to, l.t);
      }
    }
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** One day's transcript as text, a line per sentence with the time. */
export async function transcriptText(day: string): Promise<string> {
  if (!isDay(day)) throw new Error('Pick a day.');
  await locked(async () => {});
  const near = Date.parse(day);
  const lines: SavedLine[] = [];
  for (const f of await files()) {
    if (Math.abs(Date.parse(f.slice(0, 10)) - near) > 2 * DAY) continue;
    for (const l of await readLines(f)) if (streamDay(l.t) === day) lines.push(l);
  }
  lines.sort((a, b) => a.t - b.t);
  return lines.map((l) => `[${new Date(l.t).toLocaleTimeString()}] ${l.r ? '(while chat was read out loud) ' : ''}${l.m}`).join('\n') + '\n';
}

/** Deletes one day, or everything when `day` is ''. */
export async function deleteTranscript(day: string): Promise<number> {
  if (!day) return drop(() => true, () => true);
  if (!isDay(day)) throw new Error('Pick a day.');
  return drop((l) => streamDay(l.t) === day, (start) => Math.abs(start - Date.parse(day)) <= 2 * DAY);
}

// ---------- the window's switches ----------

export async function saveVoice(raw: any): Promise<ReturnType<typeof voiceState>> {
  const before = settings.on;
  settings = cleanVoice({ ...settings, ...(raw ?? {}) });
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(voiceFile(), JSON.stringify(settings, null, 2), 'utf8');
  if (before && !settings.on) forget();
  publish();
  return voiceState();
}

export async function saveSaving(raw: any): Promise<ReturnType<typeof voiceState>> {
  saving = {
    save: typeof raw?.save === 'boolean' ? raw.save : saving.save,
    keepMin: raw?.keepMin === undefined ? saving.keepMin : cleanKeep(raw.keepMin),
  };
  await mkdir(dataDir(), { recursive: true });
  await writeFile(saveFile(), JSON.stringify(saving, null, 2), 'utf8');
  schedulePrune();
  publish();
  return voiceState();
}

function forget() {
  recent = [];
  listener = null;
}

/** After a profile switch. */
export async function reloadVoice(): Promise<void> {
  forget();
  await load();
  publish();
}

/** The feature was switched on or off in this profile. */
export function voiceSwitched(): void {
  if (!allowed()) forget();
  publish();
}

export async function initVoice(e: Emit, featureAllowed: () => boolean, ttsSpokeSince: (t: number) => boolean): Promise<void> {
  emit = e;
  allowed = featureAllowed;
  ttsSince = ttsSpokeSince;
  await load();
  schedulePrune();
}
