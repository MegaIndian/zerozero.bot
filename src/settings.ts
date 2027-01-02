// Settings live in the OS app-data folder, never inside the project folder,
// so your channel names can never end up in a Git commit.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { FEATURES, activeDir, activeProfile, appDataRoot, baseDir, type FeatureId } from './profiles.ts';
import { join } from 'node:path';

export interface Settings {
  twitchChannel: string;
  youtubeChannel: string;
  kickChannel?: string;
  tiktokChannel?: string;
}

// Folder used before the app was called zerozero.bot; moved over once on start.
const OLD_APP_FOLDER = 'OpenStreamBot';

/** The app's folder: sign-ins, viewer history, saved chat (the same in every profile). */
export function dataDir(): string {
  return baseDir();
}

/** The profile in use's folder: channels, commands, timed messages, AI settings, features. */
export function profileDataDir(): string {
  return activeDir();
}

// One-time move of settings, viewer history and Windows sign-ins from the old folder.
export async function moveOldDataDir(): Promise<void> {
  if (process.env.ZEROZERO_BOT_DATA) return;
  const oldDir = join(appDataRoot(), OLD_APP_FOLDER);
  if (existsSync(oldDir) && !existsSync(dataDir())) {
    await rename(oldDir, dataDir());
    console.log('Moved saved settings to the new zerozero.bot folder.');
  }
}

const settingsFile = () => join(profileDataDir(), 'settings.json');

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = JSON.parse(await readFile(settingsFile(), 'utf8'));
    return {
      twitchChannel: String(raw.twitchChannel ?? ''),
      youtubeChannel: String(raw.youtubeChannel ?? ''),
      kickChannel: String(raw.kickChannel ?? ''),
      tiktokChannel: raw.tiktokChannel === 'tikfinity' ? 'tikfinity' : '',
    };
  } catch {
    return { twitchChannel: '', youtubeChannel: '' };
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
}

// Which features are on in the profile in use. Only switches you changed are saved;
// the rest follow the feature's stage (see profiles.ts).
const featuresFile = () => join(profileDataDir(), 'features.json');
export const chatRates = [30, 60, 90, 120, 180, 240];
export let chatRate = 60;
export async function setChatRate(rate: number) {
  if (!chatRates.includes(rate)) throw new Error('Choose a chat speed from the list.');
  chatRate = rate;
  await saveChoices();
}
let featureChoices: Partial<Record<FeatureId, boolean>> = {};

export async function loadFeatureChoices(): Promise<void> {
  featureChoices = {};
  chatRate = 60;
  try {
    const raw = JSON.parse(await readFile(featuresFile(), 'utf8'));
    if (chatRates.includes(raw.chatRate)) chatRate = raw.chatRate;
    for (const id of Object.keys(FEATURES) as FeatureId[]) {
      if (typeof raw[id] === 'boolean') featureChoices[id] = raw[id];
    }
  } catch {
    /* none changed */
  }
}

/** Set by the desktop app (desktop/main.mjs) when it starts on the Beta channel. */
export const onBeta = () => process.env.ZZB_BETA === '1';

export function featureOn(id: FeatureId): boolean {
  // Voice overrides and external channel changes require an explicit profile choice.
  if (id === 'rotatingWords' || id === 'aiSetup' || id === 'titleLink') return featureChoices[id] === true;
  return featureChoices[id] ?? (FEATURES[id].stage === 'ready' || onBeta() || activeProfile().newFeaturesOn);
}

export async function setFeature(id: FeatureId, on: boolean): Promise<void> {
  // Do not start publishing titles until the profile choice has been saved.
  if (id === 'titleLink' && on) {
    await saveChoices({ ...featureChoices, titleLink: true });
    featureChoices.titleLink = true;
    return;
  }
  featureChoices[id] = on;
  await saveChoices();
}

async function saveChoices(choices = featureChoices) {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(featuresFile(), JSON.stringify({ ...choices, chatRate }, null, 2), 'utf8');
}
