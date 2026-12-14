// Minecraft commands for voice actions, over RCON: the remote console every Java server has
// (enable-rcon=true in server.properties). Plain node:net, no packages.
// Single-player worlds have no RCON; there the command is typed into the game's chat
// instead (press-keys.ts).
import { connect, type Socket } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';
import { deleteSecret, loadSecret, saveSecret } from './secrets.ts';

export interface MinecraftSettings {
  host: string;
  port: number;
  /** The player things happen around. */
  player: string;
}
const DEFAULTS: MinecraftSettings = { host: '127.0.0.1', port: 25575, player: '' };
const KEY = 'minecraft-rcon';
const file = () => join(profileDataDir(), 'minecraft.json');
let settings: MinecraftSettings = { ...DEFAULTS };
// One password per server address, so a password is never sent to another server than its own.
let passwords: Record<string, string> = {};
const address = (s: MinecraftSettings) => `${s.host.toLowerCase()}:${s.port}`;

export function cleanMinecraft(raw: any): MinecraftSettings {
  const host = String(raw?.host ?? '').trim() || DEFAULTS.host;
  if (!/^[A-Za-z0-9.\-:]{1,253}$/.test(host)) throw new Error('Type the server address, e.g. 127.0.0.1.');
  const port = Number(raw?.port ?? DEFAULTS.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('The RCON port is a number, usually 25575.');
  const player = String(raw?.player ?? '').trim();
  if (player && !/^[A-Za-z0-9_.]{1,20}$/.test(player)) throw new Error('Type your Minecraft name: letters, numbers and _ only.');
  return { host, port, player };
}

/** One line, no leading slash. Throws a readable error. */
export function cleanMcCommand(raw: unknown): string {
  const c = String(raw ?? '').replace(/[\p{Cc}]/gu, ' ').trim().replace(/^\/+/, '');
  if (!c) throw new Error('Type the Minecraft command, e.g. summon tnt ~ ~3 ~');
  if (c.length > 250) throw new Error('The Minecraft command can be at most 250 characters.');
  return c;
}

/** The console isn't standing anywhere, so "~ ~3 ~" needs a player to be measured from. */
export function serverCommand(command: string, player: string): string {
  const needsPlayer = /(^|\s)[~^]/.test(command) || command.includes('{player}') || /@s\b/.test(command);
  if (needsPlayer && !player) throw new Error('Type your Minecraft name in the Minecraft settings first.');
  const c = command.replaceAll('{player}', player);
  return /(^|\s)[~^]|@s\b/.test(c) ? `execute as ${player} at @s run ${c}` : c;
}
export const typedCommand = (command: string) => `/${command.replaceAll('{player}', '@s')}`;

export const minecraftState = () => ({ ...settings, hasPassword: Boolean(passwords[address(settings)]) });

// ---------- RCON ----------

const packet = (id: number, type: number, body: string) => {
  const b = Buffer.from(body, 'utf8');
  const out = Buffer.alloc(14 + b.length);
  out.writeInt32LE(10 + b.length, 0);
  out.writeInt32LE(id, 4);
  out.writeInt32LE(type, 8);
  b.copy(out, 12);
  return out;
};

/** Logs in, runs one command, hangs up. Returns what the server said. */
export function rcon(o: { host: string; port: number; password: string; command: string; timeoutMs?: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let done = false;
    const sock: Socket = connect({ host: o.host, port: o.port });
    const end = (err: Error | null, text = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(text);
    };
    const timer = setTimeout(() => end(new Error(`The Minecraft server at ${o.host}:${o.port} didn't answer.`)), o.timeoutMs ?? 4000);
    sock.setNoDelay(true);
    sock.on('connect', () => sock.write(packet(1, 3, o.password)));
    sock.on('error', () => end(new Error(`Couldn't reach the Minecraft server at ${o.host}:${o.port}. Is it running, with enable-rcon=true in server.properties?`)));
    sock.on('close', () => end(new Error('The Minecraft server closed the connection.')));
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4) {
        const len = buf.readInt32LE(0);
        if (len < 10 || len > 1_000_000) return end(new Error("That address isn't a Minecraft RCON port."));
        if (buf.length < 4 + len) return;
        const id = buf.readInt32LE(4);
        const type = buf.readInt32LE(8);
        const body = buf.subarray(12, 4 + len - 2).toString('utf8');
        buf = buf.subarray(4 + len);
        if (id === -1) return end(new Error('The Minecraft server refused the RCON password.'));
        // Some servers send an empty answer before the login result (type 2).
        if (id === 1 && type === 2) sock.write(packet(2, 2, o.command));
        else if (id === 2) return end(null, body.replace(/§./g, '').trim().slice(0, 500));
      }
    });
  });
}

/** Runs a saved command on the server. Minecraft answers mistakes in words, so those are errors here. */
export async function runOnServer(command: string): Promise<string> {
  const password = passwords[address(settings)];
  if (!password) throw new Error('Add the RCON password in the Minecraft settings first.');
  const said = await rcon({ ...settings, password, command: serverCommand(command, settings.player) });
  if (/^(unknown or incomplete command|incorrect argument|no entity was found|no player was found|expected |invalid )/i.test(said)) throw new Error(`Minecraft said: ${said.slice(0, 200)}`);
  return said;
}

// ---------- saving ----------

/** `password`: a new one to save, '' to forget it, undefined to keep the saved one. */
export async function saveMinecraft(raw: any, store = { saveSecret, deleteSecret }) {
  const next = cleanMinecraft({ ...settings, ...raw });
  if (typeof raw?.password === 'string') {
    const all = { ...passwords };
    if (raw.password) all[address(next)] = raw.password.slice(0, 200);
    else delete all[address(next)];
    if (Object.keys(all).length) await store.saveSecret(KEY, JSON.stringify(all));
    else await store.deleteSecret(KEY);
    passwords = all;
  }
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify(next, null, 2), 'utf8');
  settings = next;
  return minecraftState();
}

export async function reloadMinecraft(): Promise<void> {
  try {
    settings = cleanMinecraft(JSON.parse(await readFile(file(), 'utf8')));
  } catch {
    settings = { ...DEFAULTS };
  }
}

export async function initMinecraft(): Promise<void> {
  await reloadMinecraft();
  try {
    passwords = JSON.parse((await loadSecret(KEY)) ?? '{}');
  } catch {
    passwords = {};
  }
}
