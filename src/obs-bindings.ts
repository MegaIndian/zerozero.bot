// OBS's own hotkeys, read from its settings files, so a zerozero.bot hotkey never takes
// a key OBS already uses without you knowing. Read-only: nothing in OBS is changed.
//   Per source and scene ("Mute MIC", "Switch to scene 2 Gameplay"): the scene collection's
//     JSON, basic/scenes/<collection>.json, a "hotkeys" block on each source.
//   Everything else (Start Streaming, Save Replay…): the OBS profile's basic.ini, [Hotkeys].
// OBS saves these files when it changes them, so a key set a moment ago is seen once OBS saved.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { comboText, fromObs, sameCombo, type Combo } from './keys.ts';

export interface ObsBinding {
  combo: Combo;
  /** What it does in OBS, in plain words. */
  what: string;
}

export function obsConfigDir(platform = process.platform, env = process.env, home = homedir()): string {
  if (env.ZZB_OBS_CONFIG) return env.ZZB_OBS_CONFIG;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'obs-studio');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'obs-studio');
  const xdg = env.XDG_CONFIG_HOME;
  const native = join(xdg && isAbsolute(xdg) ? xdg : join(home, '.config'), 'obs-studio');
  // Prefer the native installation. Never mix hotkeys and credentials from different installations.
  const dirs = [native, join(home, '.var', 'app', 'com.obsproject.Studio', 'config', 'obs-studio'),
    join(home, 'snap', 'obs-studio', 'current', '.config', 'obs-studio')];
  return dirs.find(existsSync) ?? native;
}

export function obsWebsocketFile(dir = obsConfigDir()) {
  return join(dir, 'plugin_config', 'obs-websocket', 'config.json');
}

export async function localObsConnection() {
  try {
    const local = JSON.parse(await readFile(obsWebsocketFile(), 'utf8'));
    if (local?.server_enabled === true && Number.isInteger(local.server_port) &&
        local.server_port >= 1 && local.server_port <= 65535 && local.auth_required === true &&
        typeof local.server_password === 'string' && local.server_password) {
      return { port: local.server_port as number, password: local.server_password as string };
    }
  } catch { /* OBS may not have saved its settings yet. */ }
  return null;
}

const ACTION_NAMES: Record<string, string> = {
  'libobs.mute': 'Mute',
  'libobs.unmute': 'Unmute',
  'libobs.push-to-mute': 'Push-to-mute',
  'libobs.push-to-talk': 'Push-to-talk',
  'libobs.show_scene_item': 'Show',
  'libobs.hide_scene_item': 'Hide',
  'OBSBasic.SelectScene': 'Switch to scene',
  'OBSBasic.StartStreaming': 'Start streaming',
  'OBSBasic.StopStreaming': 'Stop streaming',
  'OBSBasic.StartRecording': 'Start recording',
  'OBSBasic.StopRecording': 'Stop recording',
  'OBSBasic.PauseRecording': 'Pause recording',
  'OBSBasic.UnpauseRecording': 'Unpause recording',
  'OBSBasic.SplitFile': 'Split recording file',
  'OBSBasic.AddChapterMarker': 'Add chapter marker',
  'OBSBasic.StartReplayBuffer': 'Start replay buffer',
  'OBSBasic.StopReplayBuffer': 'Stop replay buffer',
  'OBSBasic.SaveReplayBuffer': 'Save replay',
  'OBSBasic.StartVirtualCam': 'Start virtual camera',
  'OBSBasic.StopVirtualCam': 'Stop virtual camera',
  'OBSBasic.EnablePreview': 'Enable preview',
  'OBSBasic.DisablePreview': 'Disable preview',
  'OBSBasic.Transition': 'Transition',
  'OBSBasic.ResetStats': 'Reset stats',
  'OBSBasic.Screenshot': 'Screenshot',
  'OBSBasic.SelectedSourceScreenshot': 'Screenshot of selected source',
};

const describe = (fullAction: string, owner?: string) => {
  // Scene-item keys end in the item's number: libobs.show_scene_item.5
  const action = fullAction.replace(/\.\d+$/, '');
  const name = ACTION_NAMES[action] ?? action.replace(/^(OBSBasic|libobs)\./, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]/g, ' ');
  return owner ? `${name} ${owner}` : name;
};

function addBindings(out: ObsBinding[], list: unknown, what: string) {
  for (const b of Array.isArray(list) ? list : []) {
    const combo = fromObs(b);
    if (combo) out.push({ combo, what });
  }
}

// Every "hotkeys" block in a collection: sources, scenes, groups, transitions.
function walk(node: any, out: ObsBinding[], owner?: string) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out, owner);
    return;
  }
  const name = typeof node.name === 'string' ? node.name : owner;
  if (node.hotkeys && typeof node.hotkeys === 'object' && !Array.isArray(node.hotkeys)) {
    for (const [action, list] of Object.entries(node.hotkeys)) addBindings(out, list, describe(action, name));
  }
  for (const [k, v] of Object.entries(node)) if (k !== 'hotkeys' && typeof v === 'object') walk(v, out, name);
}

/** Finds a collection or profile file by the name OBS shows (file names can differ from it). */
async function findCollection(dir: string, name: string): Promise<any | null> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    try {
      const j = JSON.parse(await readFile(join(dir, f), 'utf8'));
      if (j?.name === name) return j;
    } catch {
      /* not a collection */
    }
  }
  return null;
}

async function findProfileIni(dir: string, name: string): Promise<string | null> {
  for (const d of await readdir(dir).catch(() => [] as string[])) {
    const ini = await readFile(join(dir, d, 'basic.ini'), 'utf8').catch(() => '');
    if (new RegExp(`^Name=${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').test(ini)) return ini;
  }
  return null;
}

export interface ObsBindingsResult {
  bindings: ObsBinding[];
  /** Why some or all of OBS's keys couldn't be read; '' when everything was read. */
  note: string;
}

/** OBS's hotkeys for its collection and profile in use. */
export async function readObsBindings(collection: string, profile: string): Promise<ObsBindingsResult> {
  const base = join(obsConfigDir(), 'basic');
  const out: ObsBinding[] = [];
  const missing: string[] = [];
  if (collection) {
    const j = await findCollection(join(base, 'scenes'), collection);
    if (j) walk(j, out);
    else missing.push(`scene collection "${collection}"`);
  }
  if (profile) {
    const ini = await findProfileIni(join(base, 'profiles'), profile);
    if (ini) {
      const section = ini.split(/^\[Hotkeys\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
      for (const line of section.split(/\r?\n/)) {
        const m = /^([^=]+)=(.*)$/.exec(line.trim());
        if (!m) continue;
        try {
          addBindings(out, JSON.parse(m[2]).bindings, describe(m[1]));
        } catch {
          /* not a binding */
        }
      }
    } else missing.push(`profile "${profile}"`);
  }
  return { bindings: out, note: missing.length ? `Couldn't read OBS's ${missing.join(' or ')} to check its hotkeys.` : '' };
}

/** What OBS does with this combo, if anything. */
export function conflictsWith(bindings: ObsBinding[], combo: Combo): string[] {
  return [...new Set(bindings.filter((b) => sameCombo(b.combo, combo)).map((b) => `OBS: ${b.what} (${comboText(b.combo)})`))];
}

/**
 * OBS's collection and profile in use, from its own settings (user.ini in OBS 31+,
 * global.ini before), for when OBS isn't connected. As last saved by OBS.
 */
export async function obsInUseFromFiles(): Promise<{ collection: string; profile: string }> {
  for (const f of ['user.ini', 'global.ini']) {
    const ini = await readFile(join(obsConfigDir(), f), 'utf8').catch(() => '');
    const basic = ini.split(/^\[Basic\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
    const get = (k: string) => new RegExp(`^${k}=(.*)$`, 'm').exec(basic)?.[1]?.trim() ?? '';
    if (get('SceneCollection') || get('Profile')) return { collection: get('SceneCollection'), profile: get('Profile') };
  }
  return { collection: '', profile: '' };
}
