// Settings live in the OS app-data folder, never inside the project folder,
// so your channel names can never end up in a Git commit.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Settings {
  twitchChannel: string;
  youtubeChannel: string;
}

const APP_FOLDER = 'ZeroZeroBot';
// Folder used before the app was called zerozero.bot; moved over once on start.
const OLD_APP_FOLDER = 'OpenStreamBot';

function appDataRoot(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
}

export function dataDir(): string {
  return process.env.ZEROZERO_BOT_DATA || join(appDataRoot(), APP_FOLDER);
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

const settingsFile = () => join(dataDir(), 'settings.json');

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = JSON.parse(await readFile(settingsFile(), 'utf8'));
    return {
      twitchChannel: String(raw.twitchChannel ?? ''),
      youtubeChannel: String(raw.youtubeChannel ?? ''),
    };
  } catch {
    return { twitchChannel: '', youtubeChannel: '' };
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  await mkdir(dataDir(), { recursive: true });
  await writeFile(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
}
