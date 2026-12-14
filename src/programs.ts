// The programs and Steam games on this computer, for "When I say Minecraft, open it".
// Only things found here can be opened, by picking them from the list: a voice action never
// holds a command line.
//   Windows: the Start menu (Microsoft Store apps too) and Steam's installed games
//   Mac:     the Applications folders and Steam
//   Linux:   the desktop's program list and Steam
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export interface Program {
  /** "app:<id>" or "steam:<number>" */
  id: string;
  name: string;
}

const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 20_000 }, (err, out) => (err ? reject(err) : resolve(out))),
  );

// ---------- Steam ----------

/** Games from Steam's own files: steamapps/appmanifest_<id>.acf in every library folder. */
export async function steamGames(root: string): Promise<Program[]> {
  const libs = new Set([root]);
  try {
    const vdf = await readFile(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)) libs.add(m[1].replace(/\\\\/g, '\\'));
  } catch {
    /* no Steam here */
  }
  const out = new Map<string, Program>();
  for (const lib of libs) {
    let names: string[] = [];
    try {
      names = await readdir(join(lib, 'steamapps'));
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      const text = await readFile(join(lib, 'steamapps', f), 'utf8').catch(() => '');
      const id = text.match(/"appid"\s+"(\d+)"/)?.[1];
      const name = text.match(/"name"\s+"([^"]+)"/)?.[1];
      if (id && name && !/^(Steamworks Common|Proton|Steam Linux Runtime)/.test(name)) out.set(id, { id: `steam:${id}`, name: `${name} (Steam)` });
    }
  }
  return [...out.values()];
}

// ---------- each system ----------

const WINDOWS_LIST = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
$s = (Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath
ConvertTo-Json -Compress -InputObject @{ steam = "$s"; apps = @(Get-StartApps | ForEach-Object { @{ n = $_.Name; i = $_.AppID } }) }`;

async function listWindows(): Promise<Program[]> {
  const raw = JSON.parse(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_LIST, 'utf16le').toString('base64')]));
  const apps = (Array.isArray(raw.apps) ? raw.apps : [])
    .filter((a: any) => a?.n && a?.i && !/^https?:/i.test(a.i) && !/uninstall/i.test(a.n))
    .map((a: any) => ({ id: `app:${a.i}`, name: String(a.n) }));
  return [...apps, ...(raw.steam ? await steamGames(String(raw.steam).replaceAll('/', '\\')) : [])];
}

async function listMac(): Promise<Program[]> {
  const out: Program[] = [];
  for (const dir of ['/Applications', '/Applications/Utilities', '/System/Applications', join(homedir(), 'Applications')]) {
    for (const f of await readdir(dir).catch(() => [])) if (f.endsWith('.app')) out.push({ id: `app:${join(dir, f)}`, name: basename(f, '.app') });
  }
  return [...out, ...(await steamGames(join(homedir(), 'Library', 'Application Support', 'Steam')))];
}

async function listLinux(): Promise<Program[]> {
  const out = new Map<string, Program>();
  for (const dir of [join(homedir(), '.local/share/applications'), '/usr/share/applications', '/var/lib/flatpak/exports/share/applications', '/var/lib/snapd/desktop/applications']) {
    for (const f of await readdir(dir).catch(() => [])) {
      if (!f.endsWith('.desktop') || out.has(f)) continue;
      const text = (await readFile(join(dir, f), 'utf8').catch(() => '')).split(/^\[Desktop Action/m)[0];
      const name = text.match(/^Name=(.+)$/m)?.[1];
      if (name && !/^NoDisplay=true/m.test(text)) out.set(f, { id: `app:${f}`, name });
    }
  }
  const steam = [join(homedir(), '.steam/steam'), join(homedir(), '.local/share/Steam')].find((d) => existsSync(d));
  return [...out.values(), ...(steam ? await steamGames(steam) : [])];
}

let cache: { at: number; list: Promise<Program[]> } | null = null;

/** Everything that can be opened, by name. Looked up again after a minute. */
export function listPrograms(): Promise<Program[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.list;
  const list = (process.platform === 'win32' ? listWindows() : process.platform === 'darwin' ? listMac() : listLinux()).then((all) => {
    const seen = new Set<string>();
    for (const p of all) known.set(p.id, p);
    return all.filter((p) => !seen.has(p.id) && seen.add(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  });
  cache = { at: Date.now(), list };
  list.catch(() => { cache = null; });
  return list;
}

/** Every program found since the app started, so opening one doesn't wait for a new search. */
const known = new Map<string, Program>();
/** The program with this id, only when it was really found on this computer. */
export async function findProgram(id: string): Promise<Program> {
  if (!known.has(id)) await listPrograms();
  const p = known.get(id);
  if (!p) throw new Error("That program isn't on this computer. Pick it again.");
  return p;
}

/** What to start for an id, as a program and its arguments (never a shell line). */
export function launchArgs(id: string, platform = process.platform): [string, string[]] {
  const steam = id.match(/^steam:(\d{1,12})$/)?.[1];
  const app = id.startsWith('app:') ? id.slice(4) : '';
  if (steam) {
    const link = `steam://rungameid/${steam}`;
    return platform === 'win32' ? ['explorer.exe', [link]] : platform === 'darwin' ? ['open', [link]] : ['xdg-open', [link]];
  }
  if (!app || /[\p{Cc}"]/u.test(app)) throw new Error('Pick the program again.');
  if (platform === 'win32') return ['explorer.exe', [`shell:AppsFolder\\${app}`]];
  if (platform === 'darwin') {
    if (!app.startsWith('/') || !app.endsWith('.app')) throw new Error('Pick the program again.');
    return ['open', ['-a', app]];
  }
  if (!/^[\w.+-]+\.desktop$/.test(app)) throw new Error('Pick the program again.');
  return ['gtk-launch', [app]];
}

export async function openProgram(id: string): Promise<void> {
  const [cmd, args] = launchArgs((await findProgram(id)).id);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', (err) => reject(new Error(`Couldn't open it: ${err.message}`)));
    child.on('spawn', () => { child.unref(); resolve(); });
  });
}
