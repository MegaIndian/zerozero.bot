// Narrow local interface. Never return raw auth, OBS or provider settings.
import { existsSync } from 'node:fs';
import { obsConfigDir, obsWebsocketFile } from './obs-bindings.ts';
import { obsState } from './obs.ts';
import { aiSettings } from './ask.ts';
import { buildTools } from './ai-build.ts';
import { commandUsing, listCommands, sendState } from './commands.ts';
import { countersState } from './counters.ts';
import { featureOn, type Settings } from './settings.ts';
import { authState } from './twitch-auth.ts';
import { youtubeAuthState } from './google-auth.ts';
import type { Platform, StatusEvent } from './types.ts';

const twitch = /^(?:https:\/\/(?:www\.)?twitch\.tv\/|[@#]?)([a-z0-9_]{1,25})\/?$/i;
const youtube = /^(?:https:\/\/(?:www\.)?youtube\.com\/(?:channel\/(UC[\w-]{22})|@([\w.-]{1,100}))|(UC[\w-]{22})|@?([\w.-]{1,100}))\/?$/;

function channel(platform: 'twitch' | 'youtube', input: unknown) {
  if (typeof input !== 'string') return null;
  if (platform === 'twitch') return twitch.exec(input.trim())?.[1].toLowerCase() ?? null;
  const match = youtube.exec(input.trim());
  if (!match) return null;
  const id = match[1] || match[3];
  return id ? 'https://www.youtube.com/channel/' + id : '@' + (match[2] || match[4]);
}

export function channelPlan(current: Settings, input: Record<string, unknown>) {
  const next = { ...current };
  const changed: string[] = [];
  if (input.twitch === undefined && input.youtube === undefined) throw new Error('Choose --twitch or --youtube.');
  for (const platform of ['twitch', 'youtube'] as const) {
    if (input[platform] === undefined) continue;
    const key = platform === 'twitch' ? 'twitchChannel' : 'youtubeChannel';
    const value = channel(platform, input[platform]);
    if (!value) throw new Error('Check the ' + platform + ' channel. Use a channel name or channel URL.');
    if (value === channel(platform, current[key])) continue;
    if (current[key] && input.replace !== true) throw new Error('Review the existing ' + platform + ' channel before using --replace.');
    next[key] = value;
    changed.push(platform);
  }
  return { next, changed };
}

export function setupStatus(profile: string, settings: Settings, states: Partial<Record<Platform, StatusEvent>>) {
  const obs = obsState();
  const config = obsConfigDir();
  const steps: string[] = [];
  const setup = featureOn('aiSetup');
  const build = aiSettings().mcpCanBuild;
  const commands = featureOn('commands');
  if (!setup) steps.push('For channel changes, enable Let local AI tools set up channels in Profile > Features.');
  if (!settings.twitchChannel && !settings.youtubeChannel) steps.push('Choose a Twitch or YouTube channel.');
  if (settings.twitchChannel && authState().status !== 'signed-in') steps.push('For Twitch account features, choose Channels > Connect Twitch.');
  if (settings.youtubeChannel && youtubeAuthState().status !== 'signed-in') steps.push('For YouTube account features, choose Channels > Connect YouTube.');
  if (!build) steps.push('For command changes, review local MCP build access in Ask AI settings.');
  if (!commands) steps.push('Enable Chat commands and timed messages to manage commands.');
  if (!featureOn('obs')) steps.push('For OBS, enable OBS scenes and hotkeys in Features.');
  else if (!obs.enabled) steps.push('Only if you want OBS control, choose OBS > Connect to local OBS yourself.');
  else if (obs.status !== 'connected') steps.push('Check OBS and its WebSocket server in the OBS window.');
  return {
    app: 'zerozero.bot', version: 1, profile,
    twitch: { configured: !!settings.twitchChannel, channel: channel('twitch', settings.twitchChannel),
      chat: states.twitch?.state ?? 'off', account: authState().status, canSend: sendState().canSend },
    youtube: { configured: !!settings.youtubeChannel, channel: channel('youtube', settings.youtubeChannel),
      chat: states.youtube?.state ?? 'off', account: youtubeAuthState().status },
    obs: { feature: featureOn('obs'), configFound: existsSync(config),
      websocketConfigFound: existsSync(obsWebsocketFile(config)),
      enabled: obs.enabled, status: obs.status },
    permissions: { setup, commands, counters: commands && featureOn('counters'), mcpCanBuild: build,
      mcpCanControlObs: build && featureOn('obs') && aiSettings().mcpCanControlObs },
    steps,
  };
}

export function counterSummary() {
  return countersState().counters.map(({ name, trigger, enabled, total, stream }) => ({ name, trigger, enabled, total, stream }));
}

export async function manage(input: Record<string, unknown>) {
  if (!aiSettings().mcpCanBuild || !featureOn('commands'))
    throw new Error('Review MCP build access in Ask AI and enable chat commands in this profile.');
  if (input.action === 'counters') {
    if (!featureOn('counters')) throw new Error('Enable Counters in Features first.');
    return { counters: counterSummary() };
  }
  if (input.action === 'commands') return { commands: listCommands() };
  const starter = input.action === 'starter';
  const trigger = starter ? '!welcome' : input.trigger;
  if (typeof trigger !== 'string' || !/^![a-z0-9_-]{1,29}$/i.test(trigger)) throw new Error('Use a trigger like !welcome.');
  const existing = commandUsing([trigger.toLowerCase()]);
  if (starter && existing) return { changed: false, reason: 'The starter trigger is already in use.' };
  const create = starter || input.action === 'create';
  if (!create && input.action !== 'update') throw new Error('Unknown action.');
  if (!create && existing?.trigger !== trigger.toLowerCase()) throw new Error('Use the existing primary trigger.');
  const args: Record<string, unknown> = create ? { trigger, enabled: false } : { command: trigger };
  if (starter) args.response = 'Welcome to the stream, {user}!';
  else {
    if (input.response !== undefined) {
      if (typeof input.response !== 'string' || !input.response.trim()) throw new Error('Provide a nonempty reply.');
      args.response = input.response.trim();
    }
    if (!create && typeof input.enabled === 'boolean') args.enabled = input.enabled;
    if (args.response === undefined && (create || args.enabled === undefined))
      throw new Error('Provide a reply or change the enabled state.');
  }
  const tool = buildTools(() => 'Zero Zero CLI').find(t => t.name === (create ? 'create_command' : 'update_command'))!;
  return { changed: true, result: await tool.run(args) };
}
