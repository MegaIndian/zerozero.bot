// Settings live in the OS app-data folder, never inside the project folder,
// so your channel names can never end up in a Git commit.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Settings {
  twitchChannel: string;
  youtubeChannel: string;
}

const APP_FOLDER = 'OpenStreamBot'; // Old name kept on purpose: saved settings live in this folder.

export function dataDir(): string {
  if (process.env.OPEN_STREAM_BOT_DATA) return process.env.OPEN_STREAM_BOT_DATA;
  if (process.platform === 'win32') {
    return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), APP_FOLDER);
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', APP_FOLDER);
  }
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), APP_FOLDER);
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
