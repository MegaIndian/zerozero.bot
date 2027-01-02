// Profiles, like OBS profiles: one app, and a Profile menu to switch between setups.
//
// A profile holds its own channels, chat commands, counters, chat buttons, other people's chats, timed messages, Ask AI settings, voice actions,
// on-stream text and alerts, TTS settings, OBS hotkeys, and feature switches. Switching swaps all of that in place; the app keeps running.
// Sign-ins (Twitch, bot account, YouTube, API key), viewer history, saved chat, notes
// on people and the activity log belong to the app and are the same in every profile.
//
// Two come ready-made: Stream (only features marked ready; can't be deleted) and Test
// (new features on). Make, copy, rename and delete as many more as you like in the app.
// The list and which one is in use are saved in profiles.json in the app-data folder.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Profile {
  /** Folder-safe id. Never changes. */
  id: string;
  /** What you see. Can be renamed. */
  label: string;
  /** Whether features still marked 'new' start switched on. */
  newFeaturesOn: boolean;
}

export const DEFAULT_PROFILE = 'stream';
const MAX_PROFILES = 100;

const READY_MADE: Profile[] = [
  { id: 'stream', label: 'Stream', newFeaturesOn: false },
  { id: 'test', label: 'Test', newFeaturesOn: true },
];

// ---- Folders ---------------------------------------------------------------------------

const APP_FOLDER = 'ZeroZeroBot';

export function appDataRoot(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
}

/** The app's own folder: sign-ins, history and everything shared by all profiles. */
export function baseDir(): string {
  return process.env.ZEROZERO_BOT_DATA || join(appDataRoot(), APP_FOLDER);
}

/**
 * A profile's folder. Stream uses the app folder itself (where its files lived before
 * profiles existed); every other profile gets profiles/<id>.
 */
export function profileDir(id: string): string {
  return id === DEFAULT_PROFILE ? baseDir() : join(baseDir(), 'profiles', id);
}

/** Files that belong to a profile. Copied when a profile is duplicated. */
export const PROFILE_FILES = [
  'settings.json',
  'features.json',
  'stream-workspaces.json',
  'plugins.json',
  'automations.json',
  'deck-templates.json',
  'sounds.json',
  'commands.json',
  'timers.json',
  'ai-settings.json',
  'ai-changes.json',
  'onstream.json',
  'tts.json',
  'hotkeys.json',
  'obs-stage.json',
  'counters.json',
  'channel-points.json',
  'auto-predictions.json',
  'chat-buttons.json',
  'chat-sounds',
  'other-chats.json',
  'banned-words.json',
  'voice.json',
  'forbidden.json',
  'rotating-words.json',
  'protected-commands.json',
  'voice-actions.json',
  'voice-triggers.json',
  'minecraft.json',
];

// ---- The list --------------------------------------------------------------------------

interface Registry {
  active: string;
  profiles: Profile[];
}

const registryFile = () => join(baseDir(), 'profiles.json');

function readRegistry(): Registry {
  let reg: Registry = { active: DEFAULT_PROFILE, profiles: READY_MADE.map((p) => ({ ...p })) };
  try {
    const raw = JSON.parse(readFileSync(registryFile(), 'utf8'));
    const seen = new Set<string>();
    const profiles: Profile[] = [];
    for (const r of Array.isArray(raw?.profiles) ? raw.profiles : []) {
      const id = String(r?.id ?? '');
      if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      profiles.push({ id, label: String(r.label ?? id).trim().slice(0, 40) || id, newFeaturesOn: Boolean(r.newFeaturesOn) });
    }
    reg = { active: String(raw?.active ?? DEFAULT_PROFILE), profiles };
  } catch {
    /* nothing saved yet: the ready-made two */
  }
  // Stream always exists and comes first; the active one must exist.
  const stream = reg.profiles.find((p) => p.id === DEFAULT_PROFILE) ?? { ...READY_MADE[0] };
  reg.profiles = [stream, ...reg.profiles.filter((p) => p.id !== DEFAULT_PROFILE)];
  if (!reg.profiles.some((p) => p.id === reg.active)) reg.active = DEFAULT_PROFILE;
  return reg;
}

function writeRegistry(reg: Registry) {
  mkdirSync(baseDir(), { recursive: true });
  writeFileSync(registryFile(), JSON.stringify(reg, null, 2), 'utf8');
}

// Kept in memory; every change goes through the functions below, which also save it.
let reg = readRegistry();

export const listProfiles = (): Profile[] => reg.profiles.map((p) => ({ ...p }));
export const activeProfile = (): Profile => ({ ...reg.profiles.find((p) => p.id === reg.active)! });
export const activeDir = () => profileDir(reg.active);
const find = (id: string) => reg.profiles.find((p) => p.id === id);

/** Makes `id` the profile in use. The caller reloads everything that depends on it. */
export function setActive(id: string): Profile {
  if (!find(id)) throw new Error('No such profile.');
  writeRegistry({ ...reg, active: id });
  reg.active = id;
  return activeProfile();
}

// Windows can't make folders with these names.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

function slug(label: string): string {
  let s = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '');
  if (!s) s = 'profile';
  if (WINDOWS_RESERVED.test(s)) s += '-1';
  return s;
}

function checkLabel(label: string, except?: Profile): string {
  const l = label.trim().slice(0, 40);
  if (!l) throw new Error('Give the profile a name.');
  if (reg.profiles.some((p) => p !== except && p.label.toLowerCase() === l.toLowerCase())) {
    throw new Error(`There's already a profile called ${l}.`);
  }
  return l;
}

/** New profile: empty, or a copy of another profile's files. */
export function createProfile(opts: { label: string; copyFrom?: string; newFeaturesOn: boolean }): Profile {
  if (reg.profiles.length >= MAX_PROFILES) throw new Error(`That's the limit of ${MAX_PROFILES} profiles.`);
  const label = checkLabel(opts.label);
  const from = opts.copyFrom ? find(opts.copyFrom) : undefined;
  if (opts.copyFrom && !from) throw new Error('The profile to copy no longer exists.');

  const base = slug(label);
  let id = base;
  for (let i = 2; find(id) || existsSync(profileDir(id)); i++) id = `${base}-${i}`;
  const dir = profileDir(id);
  mkdirSync(dir, { recursive: true });
  if (from) {
    for (const f of PROFILE_FILES) {
      const src = join(profileDir(from.id), f);
      if (!existsSync(src)) continue;
      const dest = join(dir, f);
      // Keep preferences, but require fresh consent in the new profile.
      const reset = f === 'voice.json' ? { useMoonshineSmall: false }
        : f === 'features.json' ? { aiSetup: false, titleLink: false }
        : f === 'ai-settings.json' ? { mcpCanBuild: false, mcpCanControlObs: false }
        : null;
      if (reset) {
        let saved;
        try { saved = JSON.parse(readFileSync(src, 'utf8')); }
        catch (err) {
          if (err instanceof SyntaxError) continue;
          throw err;
        }
        writeFileSync(dest, JSON.stringify({ ...saved, ...reset }, null, 2));
      } else cpSync(src, dest, { recursive: f === 'chat-sounds' });
    }
  }
  const profile: Profile = { id, label, newFeaturesOn: opts.newFeaturesOn };
  reg.profiles.push(profile);
  writeRegistry(reg);
  return { ...profile };
}

export function updateProfile(id: string, changes: { label?: string; newFeaturesOn?: boolean }): Profile {
  const p = find(id);
  if (!p) throw new Error('No such profile.');
  if (changes.label !== undefined) p.label = checkLabel(changes.label, p);
  if (changes.newFeaturesOn !== undefined) p.newFeaturesOn = changes.newFeaturesOn;
  writeRegistry(reg);
  return { ...p };
}

/**
 * Takes a profile off the list. Nothing is erased: its folder moves to profiles/_deleted
 * with the date, so it can be put back.
 */
export function deleteProfile(id: string): string | null {
  if (id === DEFAULT_PROFILE) throw new Error("The Stream profile can't be deleted.");
  if (id === reg.active) throw new Error('Switch to another profile before deleting this one.');
  if (!find(id)) throw new Error('No such profile.');
  let keptAt: string | null = null;
  const dir = profileDir(id);
  if (existsSync(dir)) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const bin = join(baseDir(), 'profiles', '_deleted');
    mkdirSync(bin, { recursive: true });
    keptAt = join(bin, `${id}-${stamp}`);
    try {
      renameSync(dir, keptAt);
    } catch (err) {
      // Windows won't move a folder while another program has a file in it open.
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
        throw new Error(`Couldn't remove ${find(id)!.label}: a file in ${dir} is open in another program. Close it and try again.`);
      }
      throw err;
    }
  }
  reg.profiles = reg.profiles.filter((p) => p.id !== id);
  writeRegistry(reg);
  return keptAt;
}

const KEEP_BACKUPS = 5;

/**
 * The desktop app calls this at every start. The first start on Beta copies every
 * profile's setup to backups/before-beta-<time> in the app folder, so there is a copy
 * from before the beta touched anything. Later starts on Beta leave it alone; a start on
 * Stable means the next move to Beta gets a new copy. Sign-ins aren't in it: they're in
 * the OS password store. Returns the folder if it made one.
 */
export function backupBeforeBeta(onBeta: boolean): string | null {
  const backups = join(baseDir(), 'backups');
  const marker = join(backups, 'on-beta');
  try {
    if (!onBeta) {
      rmSync(marker, { force: true });
      return null;
    }
    if (existsSync(marker)) return null;
    const stamp = new Date().toISOString().slice(0, 23).replace(/[:T.]/g, '-');
    const dir = join(backups, `before-beta-${stamp}`);
    mkdirSync(dir, { recursive: true });
    if (existsSync(registryFile())) cpSync(registryFile(), join(dir, 'profiles.json'));
    for (const p of reg.profiles) {
      for (const f of PROFILE_FILES) {
        const src = join(profileDir(p.id), f);
        if (existsSync(src)) cpSync(src, p.id === DEFAULT_PROFILE ? join(dir, f) : join(dir, 'profiles', p.id, f), { recursive: f === 'chat-sounds' });
      }
    }
    writeFileSync(marker, '', 'utf8');
    const old = readdirSync(backups).filter((n) => n.startsWith('before-beta-')).sort().slice(0, -KEEP_BACKUPS);
    for (const n of old) rmSync(join(backups, n), { recursive: true, force: true });
    return dir;
  } catch (err) {
    console.error(`Couldn't back up the settings before Beta: ${(err as Error).message}`);
    return null; // never a reason not to start
  }
}

/** `--profile <name or id>` on the command line picks the profile to start in. */
export function startProfileFromArgs(argv = process.argv): void {
  const i = argv.indexOf('--profile');
  const want = (i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith('--profile='))?.slice(10)) || process.env.ZZB_PROFILE;
  if (!want) return;
  const w = want.trim().toLowerCase();
  const p = reg.profiles.find((x) => x.id === w || x.label.toLowerCase() === w);
  if (!p) {
    console.error(`No profile called "${want}". Profiles: ${reg.profiles.map((x) => x.label).join(', ')}.`);
    process.exit(1);
  }
  setActive(p.id);
}

// ---- Features ---------------------------------------------------------------------------
// Parts of the app that can be switched on or off per profile. The chat itself always is on.
//   stage 'ready': on unless switched off in that profile.
//   stage 'new':   on only in profiles that take new features, unless switched on. With the
//                  desktop app on Beta, on in every profile unless switched off.
// Add every new feature here as 'new'; change it to 'ready' once it has been tried.
export interface Feature {
  label: string;
  stage: 'ready' | 'new';
}

export const FEATURES = {
  automations: { label: 'Automations', stage: 'new' },
  twitchDesk: { label: 'Twitch moderation and whispers', stage: 'new' },
  kickTools: { label: 'Kick sending and moderation', stage: 'new' },
  tipFeeds: { label: 'Tip feeds', stage: 'new' },
  studioTools: { label: 'Stream assistant and performance', stage: 'new' },
  developerEvents: { label: 'Local event API and chat bridges', stage: 'new' },
  rehearsal: { label: 'Stream rehearsal and health', stage: 'new' },
  decks: { label: 'Decks', stage: 'new' },
  chatTools: { label: 'Advanced chat tools', stage: 'new' },
  plugins: { label: 'Plugins', stage: 'new' },
  overlayPresets: { label: 'Multiple chat overlays', stage: 'new' },
  workspaces: { label: 'Stream Workspaces (desktop)', stage: 'new' },
  titleLink: { label: 'Copy Twitch titles to this profile’s live YouTube video (requires Stream)', stage: 'new' },
  controls: { label: 'Stream window (titles and polls)', stage: 'ready' },
  channelPoints: { label: 'Twitch Channel Points', stage: 'new' },
  predictions: { label: 'Twitch Predictions', stage: 'ready' },
  commands: { label: 'Chat commands and timed messages', stage: 'ready' },
  viewerList: { label: 'Private Twitch viewer list and All time history', stage: 'new' },
  viewerGraph: { label: 'Viewer graph', stage: 'ready' },
  codex: { label: 'ChatGPT through Codex', stage: 'new' },
  streamQuestions: { label: 'Twitch transcript questions', stage: 'new' },
  speechSearch: { label: 'Ask AI about approved speech', stage: 'new' },
  ai: { label: 'Ask AI and !ask', stage: 'ready' },
  migration: { label: 'Import commands and automations', stage: 'new' },
  aiSetup: { label: 'Let local AI tools set up channels', stage: 'new' },
  onstream: { label: 'On-stream text and alerts', stage: 'ready' },
  activity: { label: 'Activity window', stage: 'ready' },
  tts: { label: 'Text to speech (TTS)', stage: 'new' },
  explosion: { label: 'Stream Deck explosion', stage: 'new' },
  obs: { label: 'OBS scenes and hotkeys', stage: 'ready' },
  counters: { label: 'Counters chat can change', stage: 'new' },
  triggers: { label: 'Triggers & Actions (in Voice)', stage: 'new' },
  voice: { label: 'Voice (live text, transcript and voice actions)', stage: 'new' },
  rotatingWords: { label: 'Rotating forbidden words overlay (mic and death events)', stage: 'new' },
  forbidden: { label: 'Forbidden words challenge', stage: 'new' },
  autoPredictions: { label: 'AI auto-Predictions', stage: 'new' },
  people: { label: 'Notes on people and your own chat buttons', stage: 'new' },
  chatPace: { label: 'Pace busy chat', stage: 'new' },
  spotlight: { label: 'Show a selected chat message on stream', stage: 'new' },
  chats: { label: 'Other people’s chats next to yours', stage: 'new' },
  popouts: { label: 'Pop-out windows and Game overlay', stage: 'new' },
  bannedWords: { label: 'Banned words (kept off your stream)', stage: 'new' },
  history: { label: 'History (past streams)', stage: 'new' },
} satisfies Record<string, Feature>;

export type FeatureId = keyof typeof FEATURES;
export const isFeatureId = (id: string): id is FeatureId => Object.hasOwn(FEATURES, id);
