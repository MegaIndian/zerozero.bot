// Plugins describe a fixed set of effects. Never evaluate imported code or HTML.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { cleanCommand, type Command } from './commands.ts';

interface Manifest {
  version: 1;
  name: string;
  event?: { name: string };
  match?: { platform?: 'twitch' | 'youtube' | 'kick' | 'tiktok'; contains?: string; badge?: string };
  style?: { accent?: string; label?: string };
  widget?: { title: string; metric: 'matches' | 'latest' | 'viewers' | 'obs' };
  command?: Pick<Command, 'trigger' | 'response'> & Partial<Pick<Command, 'permission' | 'cooldownSeconds'>>;
}
interface Plugin { id: string; enabled: boolean; manifest: Manifest }

function fields(obj: any, allowed: string[]) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected a JSON object.');
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error('Unknown plugin field: ' + k);
}
function text(value: unknown, key: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value))
    throw new Error('Use 1 to ' + max + ' characters on one line for ' + key + '.');
}

export function validateManifest(m: Manifest) {
  fields(m, ['version', 'name', 'match', 'style', 'widget', 'command', 'event']);
  if (m.event !== undefined) {
    fields(m.event,['name']);
    if (typeof m.event.name !== 'string' || !/^[a-z0-9_-]{1,45}$/i.test(m.event.name))
      throw new Error('Use letters, digits, underscores or hyphens for a plugin event name.');
  }
  if (m.version !== 1) throw new Error('Use plugin version 1.');
  text(m.name, 'name', 60);
  if (m.match !== undefined) {
    fields(m.match, ['platform', 'contains', 'badge']);
    if (m.match.platform !== undefined && !['twitch', 'youtube', 'kick', 'tiktok'].includes(m.match.platform)) throw new Error('Choose a supported platform.');
    if (m.match.contains !== undefined) text(m.match.contains, 'contains', 100);
    if (m.match.badge !== undefined) text(m.match.badge, 'badge', 30);
  }
  if (m.style !== undefined) {
    fields(m.style, ['label', 'accent']);
    if (!m.style.label && !m.style.accent) throw new Error('Set a label or accent.');
    if (m.style.label !== undefined) text(m.style.label, 'label', 24);
    if (m.style.accent !== undefined && (typeof m.style.accent !== 'string' || !/^#[a-f0-9]{6}$/i.test(m.style.accent)))
      throw new Error('Use an accent like #22cc88.');
  }
  if (m.widget !== undefined) {
    fields(m.widget, ['title', 'metric']);
    text(m.widget.title, 'title', 50);
    if (!['latest', 'matches', 'viewers', 'obs'].includes(m.widget.metric)) throw new Error('Unknown widget metric.');
  }
  if (m.command !== undefined) {
    const c = m.command;
    fields(c, ['trigger', 'response', 'permission', 'cooldownSeconds']);
    text(c.trigger, 'trigger', 30);
    if (!/^![\p{L}\p{N}_-]+$/u.test(c.trigger)) throw new Error('Use a trigger like !hello.');
    text(c.response, 'response', 500);
    if (c.permission !== undefined && !['everyone', 'mods', 'subs', 'streamer'].includes(c.permission)) throw new Error('Unknown command permission.');
    const delay = c.cooldownSeconds ?? 5;
    if (!Number.isInteger(delay) || delay < 0 || delay > 3600) throw new Error('Use a cooldown of 0 to 3600 seconds.');
  }
  if (!m.style && !m.widget && !m.command && !m.event) throw new Error('Add a style, widget, event or command.');
  return m;
}

export function pluginStore(dir: string, profile: string) {
  const path = join(dir, 'plugins.json');
  let revision = randomUUID();
  let plugins: Plugin[] = [];
  let commands: Command[] = [];
  let damaged = false;
  function compile(items: Plugin[]) {
    const next: Command[] = [];
    for (const { id, enabled, manifest } of items) {
      validateManifest(manifest);
      if (!enabled || !manifest.command) continue;
      const c = cleanCommand(manifest.command, undefined, false);
      if (next.some(other => other.trigger === c.trigger)) throw new Error(c.trigger + ' is already used by another plugin.');
      c.id = 'plugin-' + profile + '-' + id;
      c.uses = commands.find(old => old.id === c.id)?.uses ?? 0;
      next.push(c);
    }
    return next;
  }
  try {
    if (existsSync(path)) {
      const saved = JSON.parse(readFileSync(path, 'utf8'));
      if (!Array.isArray(saved) || saved.length > 50 || saved.some(p => typeof p.id !== 'string' || typeof p.enabled !== 'boolean')) throw new Error();
      commands = compile(saved);
      plugins = saved;
    }
  } catch {
    damaged = true;
    console.warn('Could not load plugins.json. Plugins for this profile are paused.');
  }
  function state() {
    if (damaged) throw new Error('Check plugins.json for invalid data or conflicting commands. The file was left untouched.');
    return { profile, revision, plugins };
  }
  function update(body: any) {
    state();
    if (body.profile !== profile || body.revision !== revision) throw new Error('Plugins changed. Reopen Plugins to refresh.');
    const old = plugins.find(p => p.id === body.id);
    if (!old && (body.id !== undefined || body.action !== 'save')) throw new Error('Plugin not found.');
    let next = [...plugins];
    if (body.action === 'remove') next = next.filter(p => p !== old);
    else if (body.action === 'toggle' && old && typeof body.enabled === 'boolean') {
      next[next.indexOf(old)] = { ...old, enabled: body.enabled };
    } else if (body.action === 'save') {
      const manifest = validateManifest(body.manifest);
      if (old) next[next.indexOf(old)] = { ...old, manifest, enabled: old.enabled && body.enabled !== false };
      else next.push({ id: randomUUID(), enabled: false, manifest });
    } else throw new Error('Unknown plugin action.');
    if (next.length > 50) throw new Error('Each profile can hold up to 50 plugins.');
    const compiled = compile(next);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path + '.tmp', JSON.stringify(next));
    renameSync(path + '.tmp', path);
    plugins = next;
    commands = compiled;
    revision = randomUUID();
    return state();
  }
  function eventsFor(msg: import('./types.ts').ChatMessage) {
    if (msg.hidden || msg.banned || msg.otherChannel) return [];
    const events = new Set<string>();
    let lower;
    for (const {manifest,enabled} of plugins) {
      if (!enabled || !manifest.event) continue;
      const m = manifest.match;
      if (m?.platform && m.platform !== msg.platform || m?.badge && !msg.badges.includes(m.badge)) continue;
      if (m?.contains) {
        lower ??= msg.parts.map(p => p.type === 'text' ? p.text : p.alt).join('').toLowerCase();
        if (!lower.includes(m.contains.toLowerCase())) continue;
      }
      events.add('plugin.'+manifest.event.name.toLowerCase());
    }
    return [...events];
  }
  return { state, update, commands: () => commands, eventsFor };
}
