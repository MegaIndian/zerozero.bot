import { superviseListener } from './listener-supervisor.ts';
// Local server: serves the chat screen and streams chat to it.
// Listens on 127.0.0.1 only, so nothing outside this computer can reach it.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import {
  loadSettings,
  saveSettings,
  dataDir,
  profileDataDir,
  moveOldDataDir,
  loadFeatureChoices,
  featureOn,
  onBeta,
  setFeature,
  chatRate, chatRates, setChatRate,
  type Settings,
} from './settings.ts';
import {
  DEFAULT_PROFILE,
  FEATURES,
  backupBeforeBeta,
  activeProfile,
  createProfile,
  deleteProfile,
  isFeatureId,
  listProfiles,
  setActive,
  startProfileFromArgs,
  updateProfile,
  type FeatureId,
} from './profiles.ts';
import { resetChangeLog } from './ai-build.ts';
import { liveStream, normalizeTwitchChannel, startTwitch } from './twitch.ts';
import { startYouTube } from './youtube.ts';
import type { BotEvent, ChatSource, Platform, StatusEvent, ViewersEvent } from './types.ts';
import { authState, bot, cancelLogin, hasScope, initAuth, onAuthChange, signedInUser, signOut, startLogin } from './twitch-auth.ts';
import { handleAiRoutes } from './ai-routes.ts';
import { aiSettings, speechScope, initAi, loadAiSettings, restoreCodex, onChat } from './ask.ts';
import { logChat } from './chat-log.ts';
import { setLiveSource, liveNow } from './stats.ts';
import { clearSpotlight, resetSpotlight, spotlightOn, trackSpotlight } from './spotlight.ts';
import { handleOnStreamRoutes, initOnStream, onChatForStage, reloadOnStream } from './onstream.ts';
import {
  currentPrediction,
  endPrediction,
  initPredictions,
  LIMITS,
  refreshNow as refreshPrediction,
  startPrediction,
} from './predictions.ts';
import { MAX_RANGE_MS, SAMPLE_MS, startRecorder, viewerHistory, type Series } from './viewer-history.ts';
import {
  deleteCommand,
  flushCommands,
  handleChat,
  initCommands,
  LIMITS as COMMAND_LIMITS,
  listCommands,
  preview as previewCommand,
  sendState,
  upsertCommand,
  reloadCommands,
} from './commands.ts';
import { handleControls } from './controls-routes.ts';
import { initYouTubeAuth, youtubeAuthState } from './google-auth.ts';
import { currentPolls, initStreamControls } from './stream-controls.ts';
import { deleteTimer, flushTimers, initTimers, noteChat, listTimers, postNow, reloadTimers, TIMER_LIMITS, timerState, upsertTimer } from './timers.ts';
import { initModeration, moderate, moderationState } from './moderation.ts';
import { ACTIVITY_KINDS, initActivity, loadActivity, summarize } from './activity.ts';
import { FEED_SCOPES, feedState, startTwitchEvents } from './twitch-eventsub.ts';
import {
  handleChatForTts,
  initTts,
  reloadTts,
  listRewards,
  listVoices,
  removeFromQueue,
  spokeSince,
  setCapture,
  skip as ttsSkip,
  stopAll as ttsStopAll,
  testVoice,
  ttsLog,
  ttsState,
  updateSettings as updateTts,
} from './tts.ts';
import { initObs, obsProfileChanged, obsState } from './obs.ts';
import { applyHotkeys, checkCombo, hotkeyStatus, initHotkeys, listHotkeys, reloadHotkeys } from './hotkeys.ts';
import { initMicBox, reloadMicBox, updateMicBox } from './obs-stage.ts';
import { handleObsRoutes } from './obs-routes.ts';
import {
  bumpCounter,
  COUNTER_LIMITS,
  countersState,
  countersSwitched,
  deleteCounter,
  initCounters,
  newStream,
  reloadCounters,
  undoChange,
  upsertCounter,
} from './counters.ts';
import { setSpeechChannels } from './speech-source.ts';
import { streamGate, watchOutput } from './stream-gate.ts';
import { codex } from './codex.ts';
import { restrictVoice, voiceArmed, listenerSettings, confirmSpeech, setSpeechScope, initVoice, onVoice, speechHidden, reloadVoice, voiceState, voiceSwitched } from './voice.ts';
import { stopAttempt, actionsState, hearForActions, initVoiceActions, reloadVoiceActions, voiceActionsSwitched } from './voice-actions.ts';
import { initMinecraft, reloadMinecraft } from './minecraft.ts';
import { handleVoiceRoutes } from './voice-routes.ts';
import {
  autoState,
  clearSuggestions,
  featureSwitchedOff as autoSwitchedOff,
  featureSwitchedOn as autoSwitchedOn,
  initAutoPredictions,
  onChatForAuto,
  onVoiceForAuto,
  reloadAutoPredictions,
  removeSuggestion,
  saveAutoSettings,
  settleByHand,
  tick as autoCheckNow,
} from './auto-predictions.ts';
import { addChat, chatsState, initChats, inOrder, reloadChats, removeChat, removeGroup, saveGroup, stamp } from './other-chats.ts';
import { PEOPLE_LIMITS, buttonAudio, addNote, deleteButton, initPeople, pastRemovals, peopleState, pressButton, reloadButtons, removeNote, upsertButton } from './people.ts';
import { BANNED_LIMITS, activityBanned, bannedSettings, handleListCommand, initBanned, maskText, reloadBanned, saveBanned, screen, tryText } from './banned-words.ts';
import { historyCsv, historyInfo, historyMonth, historyRange, type ExportKind } from './history.ts';
import { startTitleRecorder } from './stream-info-log.ts';
import { KEEP_OPTIONS, previewPrune, removeRange, setRetention, startRetention, type Keep } from './retention.ts';

/** Set by the desktop app (desktop/main.mjs) so the chat screen can offer updates. */
type UpdateHook = {
  status: () => { current: string; channel: string; state: string; version?: string; older?: boolean; percent?: number; detail?: string };
  check: () => Promise<void>;
  install: () => void;
  setChannel: (channel: string) => Promise<void>;
};

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4777;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const HISTORY_SIZE = 200;

const clients = new Set<ServerResponse>();
const history: BotEvent[] = [];
const lastStatus: Partial<Record<Platform, StatusEvent>> = {};
const lastViewers: Partial<Record<Platform, ViewersEvent>> = {};
let sources: ChatSource[] = [];
await moveOldDataDir();
// Before anything below reads or changes the settings.
if (process.versions.electron) backupBeforeBeta(onBeta());
startProfileFromArgs();
let settings: Settings = await loadSettings();
await loadFeatureChoices();
let lastPredictionEvent: BotEvent | null = null;

/** To every open page, and nothing else: other people's chat goes only here (other-chats.ts). */
function sendToPages(event: BotEvent) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

let changingProfile = false;
let loadedProfile: string | null = activeProfile().id;

// Read directly by Electron's main process. No HTTP endpoint for workspace data or actions.
export function workspaceDirectory() {
  return !changingProfile && loadedProfile && featureOn('workspaces') ? profileDataDir() : null;
}

function emit(event: BotEvent) {
  if (event.type === 'chat' && !loadedProfile) return;
  // Banned words (banned-words.ts): saved chat keeps the original; everything shown, read out
  // or acted on gets the screened copy. `quiet` = it must not set off anything in the app.
  let quiet = false;
  if (event.type === 'chat') {
    if (aiSettings().saveChat) logChat(event);
    handleListCommand(event).catch((err) => console.error('Banned words:', (err as Error).message));
    const screened = screen(event);
    event = screened.message;
    quiet = screened.quiet;
    if (!quiet && !changingProfile && featureOn('ai')) onChat(event);
    if (!event.hidden) onChatForStage(event);
    if (!quiet && autoOn()) onChatForAuto(event);
  } else if (event.type === 'ask') {
    const asked = { ...event };
    for (const key of ['question', 'answer'] as const) {
      if (typeof asked[key] === 'string') asked[key] = maskText(asked[key]);
    }
    event = asked;
  } else if (event.type === 'activity' && activityBanned(event as any)) {
    event = { ...event, offStream: true } as BotEvent; // the app still shows who it was
  }
  if (event.type === 'chat' || event.type === 'moderation') trackSpotlight(event);
  if (event.type === 'status') lastStatus[event.platform] = event;
  else if (event.type === 'viewers') lastViewers[event.platform] = event;
  else if (event.type === 'prediction') lastPredictionEvent = event;
  else if (
    event.type === 'auth' ||
    event.type === 'bot-auth' ||
    event.type === 'youtube-auth' ||
    event.type === 'poll' ||
    event.type === 'activity' ||
    event.type === 'activity-feed' ||
    event.type === 'profile' ||
    event.type === 'tts' ||
    event.type === 'tts-log' ||
    event.type === 'obs' ||
    event.type === 'obs-hotkeys' ||
    event.type === 'counters' ||
    event.type === 'autopredict' ||
    (event.type === 'ask' && event.speech) || // Never replay quoted speech to a reconnecting overlay.
    event.type === 'voice' ||
    event.type === 'voice-line' ||
    event.type === 'voice-actions' ||
    event.type === 'people' ||
    event.type === 'banned-words'
  ) {
    /* replayed from authState() / feedState() / ttsState() / obsState(); activity, the TTS log, counters, people and banned words are loaded by their windows */
  } else {
    stamp(event);
    history.push(event);
    if (history.length > HISTORY_SIZE) history.shift();
  }
  sendToPages(event);
  if (event.type === 'chat' && !changingProfile && !quiet && featureOn('commands')) {
    handleChat(event);
    noteChat(event);
  }
  if (event.type === 'chat' && !quiet && featureOn('tts')) handleChatForTts(event);
}

function restartSources() {
  for (const s of sources) s.stop();
  for (const p of ['twitch', 'youtube'] as const) emit({ type: 'viewers', platform: p, count: null });
  // A delayed message from the previous channel must not query the new one.
  const current = settings;
  const fromSource = (event: BotEvent) => { if (current === settings) emit(event); };
  sources = [startTwitch(settings.twitchChannel, fromSource, {}, confirmSpeech), startYouTube(settings.youtubeChannel, fromSource)];
  startTwitchEvents(settings.twitchChannel, emit);
}
initActivity(emit);
// Follows and ban details need the Twitch sign-in: restart that feed when it changes.
let lastSignIn = '';
onAuthChange(() => {
  emit(ttsState() as BotEvent); // the TTS window's reward list needs the sign-in
  const key = `${signedInUser()?.login ?? ''}|${hasScope(FEED_SCOPES.follows)}|${hasScope(FEED_SCOPES.bans)}`;
  if (key === lastSignIn) return;
  lastSignIn = key;
  startTwitchEvents(settings.twitchChannel, emit);
});

// Ask AI, the stats API and MCP (ai-routes.ts) read live counts and the channel from here.
await initAi(emit);
// AI auto-Predictions (auto-predictions.ts) needs Predictions on too.
const autoOn = () => featureOn('autoPredictions') && featureOn('predictions');
await initAutoPredictions(emit, autoOn);
// Voice (voice.ts): live text of what you say. Voice actions and, when on, the AI listen to it.
setSpeechChannels(() => changingProfile || !loadedProfile ? null : settings);

const streamOnly = process.env.ZZB_STREAM_VOICE === '1';
const listenerKey = crypto.randomUUID();
function launchListener() {
  const exe = process.env.ZZB_LISTENER_EXE;
  if (!exe) return;
  const env: NodeJS.ProcessEnv = { ...process.env, ZZB_LISTENER_KEY: listenerKey, PORT: String(PORT) };
  delete env.ELECTRON_RUN_AS_NODE;
  const script = fileURLToPath(new URL('../desktop/stream-listener.mjs', import.meta.url));
  const stop = superviseListener(() => spawn(exe, [script], { windowsHide: true, stdio: 'ignore', env }));
  server.once('close', stop);
  process.once('exit', stop);
}
const voiceClients = new Set<ServerResponse>();
function sendPermission(res: ServerResponse) {
  res.write(JSON.stringify({ key: listenerKey, ...listenerSettings(), at: Date.now() }) + '\n');
}
function refreshPermission() {
  voiceSwitched();
  for (const res of voiceClients) sendPermission(res);
}
const gate = streamGate(refreshPermission);
if (streamOnly) {
  const eligible = () => !changingProfile && loadedProfile === 'stream' && voiceArmed();
  restrictVoice(() => eligible() && gate.open());
  const connect = () => {
    watchOutput(active => {
      void gate.update(active && eligible() ? settings : null);
      if (active === null) setTimeout(connect, 5000).unref();
    }).catch(() => setTimeout(connect, 5000).unref());
  };
  connect();
  setInterval(() => {
    for (const res of voiceClients) sendPermission(res);
  }, 500).unref();
}
await initVoice(emit, () => featureOn('voice'), spokeSince);
setSpeechScope(t => {
  const scope = loadedProfile && !changingProfile && speechScope();
  const stream = scope && liveStream(scope.channel, t);
  return scope && stream ? { ...scope, stream } : undefined;
});
await initMinecraft();
await initVoiceActions(emit, featureOn);
onVoice(hearForActions);
onVoice(line => { if (!speechHidden()) onVoiceForAuto(line); });
setLiveSource(() => ({ twitch: lastViewers.twitch?.count ?? null, youtube: lastViewers.youtube?.count ?? null }));
// On-stream text and alerts (onstream.ts), shown at /stage.html.
await initOnStream(() => ({ twitch: lastViewers.twitch?.count ?? null, youtube: lastViewers.youtube?.count ?? null }));
// OBS: scenes, sources and mute (obs.ts), hotkeys (hotkeys.ts) and MIC MUTED on stage (obs-stage.ts).
await initObs(emit, () => featureOn('obs'));
await initMicBox(() => featureOn('obs'));
await initHotkeys(emit, () => featureOn('obs'));
// Counters (counters.ts) are typed like commands and live in the Commands window, so they need both.
const countersOn = () => featureOn('counters') && featureOn('commands');
await initCounters(emit, countersOn);
// Banned words (banned-words.ts): loaded before chat connects, so the first message is screened.
await initBanned(emit, () => featureOn('bannedWords'));
// Notes on people and the streamer's own buttons on chat messages (people.ts).
await initPeople(emit, () => normalizeTwitchChannel(settings.twitchChannel), () => settings.youtubeChannel);
// Other people's chats, next to yours (other-chats.ts).
await initChats(sendToPages, () => settings);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function readBody(req: IncomingMessage, max = 10_000): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > max) throw new Error('too large');
  }
  return body;
}

/** Blocks other websites open in your browser from changing anything. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return !origin || origin === `http://${HOST}:${PORT}` || origin === `http://localhost:${PORT}`;
}

/** Only answers requests addressed to this computer (stops DNS-rebinding tricks). */
function localHost(req: IncomingMessage): boolean {
  const host = req.headers.host ?? '';
  return host === `${HOST}:${PORT}` || host === `localhost:${PORT}`;
}

/** Changes need a same-origin JSON request, which other websites cannot send. */
function allowedChange(req: IncomingMessage): boolean {
  return (
    req.method === 'POST' &&
    sameOrigin(req) &&
    (req.headers['content-type'] ?? '').startsWith('application/json')
  );
}

// ---------- Profiles (like OBS: one app, switch setups from the Profile menu) ----------

function profileState() {
  const me = activeProfile();
  return {
    active: me.id,
    label: me.label,
    newFeaturesOn: me.newFeaturesOn,
    beta: onBeta(),
    chatRate, chatRates,
    isDefault: me.id === DEFAULT_PROFILE,
    profiles: listProfiles().map((p) => ({ ...p, isDefault: p.id === DEFAULT_PROFILE })),
    features: (Object.keys(FEATURES) as FeatureId[]).map((id) => ({
      id,
      label: FEATURES[id].label,
      stage: FEATURES[id].stage,
      on: featureOn(id),
    })),
  };
}

let switching: Promise<void> = Promise.resolve();

/** Switches the whole app to another profile, in place: nothing restarts or reconnects but chat. */
function switchProfile(target: string | (() => string)): Promise<void> {
  const attempt = switching.then(async () => {
    if (loadedProfile === target && activeProfile().id === target) return;
    changingProfile = true;
    stopAttempt();
    gate.reset();
    try {
      await flushTimers();
      await flushCommands();
      const id = typeof target === 'string' ? target : target();
      resetSpotlight();
      setActive(id);
      codex.close();
      loadedProfile = null; // A partial reload must remain retryable, even for the same ID.
      settings = await loadSettings();
      await loadFeatureChoices();
      const results = await Promise.allSettled([reloadCommands(), reloadTimers(), loadAiSettings(), reloadOnStream(), reloadTts(), reloadHotkeys(), reloadMicBox(), reloadCounters(), reloadAutoPredictions(), reloadVoice(), reloadVoiceActions(), reloadMinecraft(), reloadButtons(), reloadChats(), reloadBanned()]);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      obsProfileChanged();
      resetChangeLog();
      history.length = 0;
      restartSources();
      loadedProfile = id;
      console.log(`Switched to profile: ${activeProfile().label}`);
      emit({ type: 'profile', ...profileState() });
    } finally {
      changingProfile = false;
    }
  });
  // Report this failure to its caller without blocking later switches.
  switching = attempt.catch(() => {});
  return attempt;
}

async function profilesApi(req: IncomingMessage, res: ServerResponse, path: string) {
  if (req.method === 'GET' && path === '/api/profiles') return sendJson(res, 200, profileState());
  if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
  const body = JSON.parse((await readBody(req)) || '{}');
  try {
    switch (path) {
      case '/api/profiles/switch':
        await switchProfile(String(body.id ?? ''));
        break;
      case '/api/profiles/create': {
        const create = () => createProfile({
          label: String(body.label ?? ''),
          copyFrom: body.copyFrom ? String(body.copyFrom) : undefined,
          newFeaturesOn: Boolean(body.newFeaturesOn),
        });
        if (body.switchTo === false) create();
        else await switchProfile(() => create().id);
        break;
      }
      case '/api/profiles/update':
        updateProfile(String(body.id ?? ''), {
          label: body.label === undefined ? undefined : String(body.label),
          newFeaturesOn: typeof body.newFeaturesOn === 'boolean' ? body.newFeaturesOn : undefined,
        });
        if (typeof body.newFeaturesOn === 'boolean') {
          countersSwitched(); // it can switch counters and other chats on or off too
          await reloadChats();
        }
        break;
      case '/api/profiles/delete':
        return sendJson(res, 200, { keptAt: deleteProfile(String(body.id ?? '')), ...profileState() });
      case '/api/profiles/chat-rate':
        await setChatRate(body.rate);
        break;
      case '/api/profiles/feature': {
        const f = String(body.feature ?? '');
        if (!isFeatureId(f) || typeof body.on !== 'boolean') throw new Error('Unknown feature.');
        await setFeature(f, body.on);
        if (f === 'codex' || f === 'ai') {
          if (body.on) await restoreCodex();
          else codex.close();
        }
        if (f === 'tts' && !body.on) ttsStopAll();
        if (f === 'counters' || f === 'commands') countersSwitched();
        if (f === 'autoPredictions' || f === 'predictions') {
          if (!body.on) autoSwitchedOff();
          else if (autoOn()) autoSwitchedOn();
        }
        if (f === 'chats') await reloadChats();
        if (f === 'triggers') voiceActionsSwitched();
        if (f === 'voice') {
          if (!body.on) gate.reset();
          voiceSwitched();
          voiceActionsSwitched();
        }
        if (f === 'obs') {
          obsProfileChanged();
          applyHotkeys();
          updateMicBox();
        }
        break;
      }
      default:
        return sendJson(res, 404, { error: 'Unknown request.' });
    }
    if (!spotlightOn()) clearSpotlight();
    const state = profileState();
    if (path !== '/api/profiles/switch' && path !== '/api/profiles/create') emit({ type: 'profile', ...state, quiet: true });
    return sendJson(res, 200, state);
  } catch (err) {
    return sendJson(res, 400, { error: (err as Error).message });
  }
}

// Which feature each part of the API belongs to; switched-off features answer 404.
const FEATURE_ROUTES: [string, FeatureId][] = [
  ['/api/controls', 'controls'],
  ['/api/predictions', 'predictions'],
  ['/api/autopredict', 'autoPredictions'],
  ['/api/voice', 'voice'],
  ['/api/commands', 'commands'],
  ['/api/timers', 'commands'],
  ['/api/counters', 'counters'],
  ['/api/people', 'people'],
  ['/api/chats', 'chats'],
  ['/api/banned-words', 'bannedWords'],
  ['/api/viewers/history', 'viewerGraph'],
  ['/api/ai/', 'ai'],
  ['/api/onstream/', 'onstream'],
  ['/api/activity', 'activity'],
  ['/api/history', 'history'],
  ['/api/tts', 'tts'],
  ['/api/obs', 'obs'],
  ['/deck/', 'obs'],
];

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  if (!localHost(req)) {
    res.writeHead(403).end();
    return;
  }
  // No other website may show the app inside its own page and trick you into clicking it.
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  let url: URL;
  try {
    url = new URL(req.url ?? '/', `http://${HOST}`);
  } catch {
    res.writeHead(400).end(); // "//" and the like: any website could ask for it
    return;
  }
  try {
    // Another website can't read an answer from here, but it could keep the app busy asking.
    if (url.pathname.startsWith('/api/') && req.headers['sec-fetch-site'] === 'cross-site') {
      return sendJson(res, 403, { error: 'Not allowed.' });
    }
    if (streamOnly && url.pathname === '/api/voice/permission' && req.method === 'GET' && req.headers['x-voice-client'] === 'desktop') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      voiceClients.add(res);
      sendPermission(res);
      req.on('close', () => voiceClients.delete(res));
      return;
    }
    if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      for (const s of Object.values(lastStatus)) res.write(`data: ${JSON.stringify(s)}\n\n`);
      for (const v of Object.values(lastViewers)) res.write(`data: ${JSON.stringify(v)}\n\n`);
      res.write(`data: ${JSON.stringify(authState())}\n\n`);
      res.write(`data: ${JSON.stringify(bot.authState())}\n\n`);
      res.write(`data: ${JSON.stringify(youtubeAuthState())}\n\n`);
      res.write(`data: ${JSON.stringify(currentPolls())}\n\n`);
      res.write(`data: ${JSON.stringify(feedState())}\n\n`);
      res.write(`data: ${JSON.stringify(ttsState())}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'obs', ...obsState() })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'obs-hotkeys', hotkeys: listHotkeys(), status: hotkeyStatus() })}\n\n`);
      if (featureOn('voice')) for (const st of [voiceState(), actionsState()]) res.write(`data: ${JSON.stringify(st)}\n\n`);
      if (autoOn()) res.write(`data: ${JSON.stringify(autoState())}\n\n`);
      if (lastPredictionEvent) res.write(`data: ${JSON.stringify(lastPredictionEvent)}\n\n`);
      res.write(`data: ${JSON.stringify(chatsState())}\n\n`);
      for (const e of inOrder(history)) res.write(`data: ${JSON.stringify(e)}\n\n`);
      res.write('event: live\ndata: {}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (url.pathname === '/api/profiles' || url.pathname.startsWith('/api/profiles/')) {
      return await profilesApi(req, res, url.pathname);
    }

    // What else uses a key combo, for keys that work whether OBS is on in the profile or not
    // (the desktop app's Game overlay key): {combo, id?} like /api/obs/hotkeys/check.
    if (url.pathname === '/api/hotkeys/check') {
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        return sendJson(res, 200, await checkCombo(body.combo, body.id ? String(body.id) : undefined));
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
    }

    const gate = FEATURE_ROUTES.find(([prefix]) => url.pathname.startsWith(prefix));
    if (gate && !featureOn(gate[1])) {
      return sendJson(res, 404, { error: `${FEATURES[gate[1]].label} is switched off in the ${activeProfile().label} profile.` });
    }

    if (url.pathname === '/api/activity' && req.method === 'GET') {
      // ?days=7 (default 1, up to 366) or ?from=<ms>&to=<ms>; &kind=sub,gift; &platform=twitch; &q=name
      const now = Date.now();
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 1, 1 / 24), 366);
      const to = Number(url.searchParams.get('to')) || now;
      const from = Number(url.searchParams.get('from')) || to - days * 86_400_000;
      if (to - from > 367 * 86_400_000) return sendJson(res, 400, { error: 'Pick a range of a year or less.' });
      const kinds = (url.searchParams.get('kind') ?? '').split(',').filter((k) => (ACTIVITY_KINDS as string[]).includes(k));
      const platform = url.searchParams.get('platform');
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      let items = await loadActivity(from, to);
      if (platform === 'twitch' || platform === 'youtube') items = items.filter((a) => a.platform === platform);
      if (q) items = items.filter((a) => [a.user, a.recipient, a.moderator].some((n) => n?.toLowerCase().includes(q)));
      const summary = summarize(items);
      if (kinds.length) items = items.filter((a) => kinds.includes(a.kind));
      return sendJson(res, 200, { items: items.slice(0, 5000), total: items.length, summary, feed: feedState() });
    }

    if (url.pathname === '/api/history/keep') {
      // GET ?keep=1w: what that setting would delete now. POST {keep}: save it and delete.
      try {
        if (req.method === 'GET') {
          const k = url.searchParams.get('keep') as Keep;
          if (!KEEP_OPTIONS.includes(k)) return sendJson(res, 400, { error: 'Unknown choice.' });
          return sendJson(res, 200, await previewPrune(k));
        }
        if (req.method === 'POST') {
          if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
          const body = JSON.parse((await readBody(req)) || '{}');
          return sendJson(res, 200, await setRetention(body.keep));
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 405, { error: 'Use GET or POST.' });
    }

    if (url.pathname === '/api/history/clear') {
      // GET ?from=<ms>&to=<ms>: what clearing that stream or day would delete. POST {from, to}: delete it.
      try {
        if (req.method === 'GET') {
          return sendJson(res, 200, await removeRange(Number(url.searchParams.get('from')), Number(url.searchParams.get('to')), true));
        }
        if (req.method === 'POST') {
          if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
          const body = JSON.parse((await readBody(req)) || '{}');
          return sendJson(res, 200, await removeRange(Number(body.from), Number(body.to)));
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 405, { error: 'Use GET or POST.' });
    }

    if (url.pathname.startsWith('/api/history') && req.method === 'GET') {
      // Look back at past streams: /api/history/info, /month?y=2026&m=6, /range?from=<ms>&to=<ms>,
      // /export?kind=chat|activity|viewers&from=<ms>&to=<ms> (a CSV download).
      const num = (k: string) => Number(url.searchParams.get(k));
      try {
        if (url.pathname === '/api/history/info') return sendJson(res, 200, { ...(await historyInfo()), saveChat: aiSettings().saveChat });
        if (url.pathname === '/api/history/month') return sendJson(res, 200, await historyMonth(num('y'), num('m')));
        if (url.pathname === '/api/history/range') return sendJson(res, 200, await historyRange(num('from'), num('to')));
        if (url.pathname === '/api/history/export') {
          const kind = url.searchParams.get('kind') as ExportKind;
          if (!['chat', 'activity', 'viewers'].includes(kind)) return sendJson(res, 400, { error: 'Unknown export.' });
          const body = await historyCsv(kind, num('from'), num('to'));
          const day = new Date(num('from')).toLocaleDateString('sv-SE');
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="zerozero-${kind}-${day}.csv"`,
          });
          res.end('\ufeff' + body); // BOM so Excel reads names in any language
          return;
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/twitch/') || url.pathname.startsWith('/api/predictions')) {
      if (req.method === 'GET' && url.pathname === '/api/twitch/auth') return sendJson(res, 200, authState());
      if (req.method === 'GET' && url.pathname === '/api/predictions') {
        return sendJson(res, 200, { prediction: currentPrediction(), limits: LIMITS });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        switch (url.pathname) {
          case '/api/twitch/login':
            return sendJson(res, 200, await startLogin());
          case '/api/twitch/cancel':
            cancelLogin();
            return sendJson(res, 200, authState());
          case '/api/twitch/logout':
            await signOut();
            return sendJson(res, 200, authState());
          case '/api/twitch/bot/login':
            return sendJson(res, 200, await bot.startLogin());
          case '/api/twitch/bot/cancel':
            bot.cancelLogin();
            return sendJson(res, 200, bot.authState());
          case '/api/twitch/bot/logout':
            await bot.signOut();
            return sendJson(res, 200, bot.authState());
          case '/api/predictions/start':
            return sendJson(res, 200, {
              prediction: await startPrediction({
                title: String(body.title ?? ''),
                outcomes: Array.isArray(body.outcomes) ? body.outcomes.map(String) : [],
                windowSeconds: Number(body.windowSeconds),
              }),
            });
          case '/api/predictions/lock':
          case '/api/predictions/resolve':
          case '/api/predictions/cancel': {
            const action = url.pathname.split('/').pop() as 'lock' | 'resolve' | 'cancel';
            return sendJson(res, 200, { prediction: await endPrediction(action, body.winningOutcomeId) });
          }
          case '/api/predictions/refresh':
            await refreshPrediction();
            return sendJson(res, 200, { prediction: currentPrediction() });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/voice')) {
      const profile = activeProfile().id;
      if (changingProfile) return sendJson(res, 409, { error: 'Switching profiles.' });
      const readVoiceBody = async () => {
        const body = await readBody(req, url.pathname === '/api/voice/triggers' ? 256000 : 10000);
        if (changingProfile || activeProfile().id !== profile || !featureOn('voice')) throw new Error('Profile changed.');
        return body;
      };
      if (await handleVoiceRoutes(req, res, url, { allowedChange: allowedChange(req), readBody: readVoiceBody, sendJson })) return;
    }

    // AI auto-Predictions: the window's settings and buttons.
    if (url.pathname.startsWith('/api/autopredict')) {
      if (!featureOn('predictions')) return sendJson(res, 404, { error: 'Turn on Twitch Predictions in this profile first.' });
      if (req.method === 'GET' && url.pathname === '/api/autopredict') return sendJson(res, 200, autoState());
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        switch (url.pathname) {
          case '/api/autopredict/settings':
            return sendJson(res, 200, await saveAutoSettings(body));
          case '/api/autopredict/settle':
            await settleByHand(body.outcomeId ? String(body.outcomeId) : null, String(body.predictionId ?? ''));
            return sendJson(res, 200, autoState());
          case '/api/autopredict/check':
            await autoCheckNow(true);
            return sendJson(res, 200, autoState());
          case '/api/autopredict/suggestions/remove':
            removeSuggestion(String(body.id ?? ''));
            return sendJson(res, 200, autoState());
          case '/api/autopredict/suggestions/clear':
            clearSuggestions();
            return sendJson(res, 200, autoState());
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname === '/api/moderation') {
      if (req.method === 'GET') return sendJson(res, 200, moderationState());
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      try {
        return sendJson(res, 200, await moderate(JSON.parse((await readBody(req)) || '{}')));
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
    }

    if (url.pathname.startsWith('/api/chats')) {
      if (req.method === 'GET' && url.pathname === '/api/chats') return sendJson(res, 200, chatsState());
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        if (url.pathname === '/api/chats/add') return sendJson(res, 200, { added: (await addChat(body)).id, ...chatsState() });
        if (url.pathname === '/api/chats/group') return sendJson(res, 200, { saved: (await saveGroup(body)).id, ...chatsState() });
        if (url.pathname === '/api/chats/group/remove') {
          await removeGroup(String(body.id ?? ''));
          return sendJson(res, 200, chatsState());
        }
        if (url.pathname === '/api/chats/remove') {
          await removeChat(String(body.id ?? ''));
          return sendJson(res, 200, chatsState());
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/people')) {
      if (req.method === 'GET' && url.pathname === '/api/people') return sendJson(res, 200, peopleState());
      if (req.method === 'GET' && url.pathname === '/api/people/sound') {
        const audio = spotlightOn() && buttonAudio(url.searchParams.get('id') ?? '');
        if (!audio) return res.writeHead(404).end();
        const { size } = await stat(audio.path);
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        const start = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
        if (start > end) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.writeHead(range ? 206 : 200, { 'Content-Type': audio.type, 'Content-Length': end - start + 1,
          'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        await pipeline(createReadStream(audio.path, { start, end }), res);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/people/past') {
        try {
          return sendJson(res, 200, await pastRemovals(Object.fromEntries(url.searchParams)));
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      // Binary uploads require a same-origin POST and a custom header. A cross-origin
      // form cannot supply that header. Keep the JSON size guard for all other requests.
      const metadata = req.headers['x-chat-button'];
      const upload = url.pathname === '/api/people/button' && req.method === 'POST' && sameOrigin(req) &&
        req.headers['content-type'] === 'application/octet-stream' && typeof metadata === 'string';
      if (!upload && !allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      let done = {};
      try {
        const buttonMax = PEOPLE_LIMITS.steps * (6 * PEOPLE_LIMITS.textMax + 1024);
        const body = JSON.parse(upload ? decodeURIComponent(metadata) : (await readBody(req, url.pathname === '/api/people/button' ? buttonMax : undefined)) || '{}');
        switch (url.pathname) {
          case '/api/people/note':
            await addNote(body);
            break;
          case '/api/people/note/remove':
            await removeNote(body);
            break;
          case '/api/people/clear-spotlight':
            clearSpotlight();
            break;
          case '/api/people/press':
            done = await pressButton(body);
            break;
          case '/api/people/button':
            await upsertButton(body, upload ? req : undefined);
            break;
          case '/api/people/button/delete':
            await deleteButton(String(body.id ?? ''));
            break;
          default:
            return sendJson(res, 404, { error: 'Unknown request.' });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 200, { ...done, ...peopleState() });
    }

    if (await handleControls(req, res, url, { allowedChange, readBody, sendJson })) return;

    if (url.pathname === '/api/viewers/history' && req.method === 'GET') {
      const clamp = (v: string | null, min: number, fallback: number) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, min), MAX_RANGE_MS) : fallback;
      };
      const series = url.searchParams.get('series');
      return sendJson(
        res,
        200,
        await viewerHistory({
          spanMs: clamp(url.searchParams.get('span'), 5 * SAMPLE_MS, 24 * 3_600_000),
          windowMs: clamp(url.searchParams.get('window'), SAMPLE_MS, 3_600_000),
          series: (['twitch', 'youtube'].includes(series ?? '') ? series : 'total') as Series,
        }),
      );
    }

    if (url.pathname.startsWith('/api/banned-words')) {
      if (req.method === 'GET' && url.pathname === '/api/banned-words') {
        return sendJson(res, 200, { settings: bannedSettings(), limits: BANNED_LIMITS, twitchChannel: settings.twitchChannel });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req, 500_000)) || '{}');
      if (url.pathname === '/api/banned-words/save') return sendJson(res, 200, { settings: await saveBanned(body) });
      if (url.pathname === '/api/banned-words/try') return sendJson(res, 200, tryText(String(body.text ?? '').slice(0, 600)));
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/tts')) {
      if (req.method === 'GET') {
        if (url.pathname === '/api/tts') return sendJson(res, 200, { state: ttsState(), log: ttsLog() });
        if (url.pathname === '/api/tts/voices') return sendJson(res, 200, { voices: await listVoices() });
        if (url.pathname === '/api/tts/rewards') {
          try {
            return sendJson(res, 200, { rewards: await listRewards() });
          } catch (err) {
            return sendJson(res, 400, { error: (err as Error).message });
          }
        }
        return sendJson(res, 404, { error: 'Unknown request.' });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        switch (url.pathname) {
          case '/api/tts/save':
            return sendJson(res, 200, { state: await updateTts(body) });
          case '/api/tts/capture':
            return sendJson(res, 200, { state: setCapture(body.on !== false) });
          case '/api/tts/skip':
            ttsSkip();
            return sendJson(res, 200, { state: ttsState() });
          case '/api/tts/stop':
            ttsStopAll();
            return sendJson(res, 200, { state: ttsState() });
          case '/api/tts/remove':
            removeFromQueue(String(body.id ?? ''));
            return sendJson(res, 200, { state: ttsState() });
          case '/api/tts/test':
            testVoice(String(body.text ?? '').slice(0, 500));
            return sendJson(res, 200, { state: ttsState() });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/timers')) {
      if (req.method === 'GET' && url.pathname === '/api/timers') {
        return sendJson(res, 200, { timers: listTimers(), state: timerState(), limits: TIMER_LIMITS });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        if (changingProfile || !loadedProfile) throw new Error('Finish switching profiles first.');
        switch (url.pathname) {
          case '/api/timers/save':
            return sendJson(res, 200, { timer: await upsertTimer(body), timers: listTimers() });
          case '/api/timers/delete':
            await deleteTimer(String(body.id ?? ''));
            return sendJson(res, 200, { timers: listTimers() });
          case '/api/timers/post':
            await postNow(String(body.id ?? ''));
            return sendJson(res, 200, { timers: listTimers() });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/commands')) {
      if (req.method === 'GET' && url.pathname === '/api/commands') {
        return sendJson(res, 200, { commands: listCommands(), send: sendState(), limits: COMMAND_LIMITS });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        if (changingProfile || !loadedProfile) throw new Error('Finish switching profiles first.');
        switch (url.pathname) {
          case '/api/commands/save':
            return sendJson(res, 200, { command: await upsertCommand(body), commands: listCommands() });
          case '/api/commands/delete':
            await deleteCommand(String(body.id ?? ''));
            return sendJson(res, 200, { commands: listCommands() });
          case '/api/commands/preview':
            return sendJson(res, 200, { reply: previewCommand(String(body.response ?? ''), String(body.input ?? '')) });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 404, { error: 'Unknown request.' });
    }

    if (url.pathname.startsWith('/api/counters')) {
      if (!countersOn()) return sendJson(res, 404, { error: 'Turn on chat commands in this profile first.' });
      if (req.method === 'GET' && url.pathname === '/api/counters') {
        const { status, textSources } = obsState();
        return sendJson(res, 200, { ...countersState(), limits: COUNTER_LIMITS, obs: { status, textSources } });
      }
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      const id = String(body.id ?? '');
      try {
        switch (url.pathname) {
          case '/api/counters/save':
            await upsertCounter(body);
            break;
          case '/api/counters/delete':
            await deleteCounter(id);
            break;
          case '/api/counters/bump':
            await bumpCounter(id, body.by);
            break;
          case '/api/counters/new-stream':
            await newStream(id);
            break;
          case '/api/counters/undo':
            await undoChange(id, String(body.change ?? ''));
            break;
          default:
            return sendJson(res, 404, { error: 'Unknown request.' });
        }
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
      return sendJson(res, 200, countersState());
    }

    // Updates: only the desktop app can update itself; it plugs in this hook
    // before starting the server. Run from source (`npm start`), there is none.
    if (['/api/update', '/api/update/check', '/api/update/install', '/api/update/channel'].includes(url.pathname)) {
      const hook = (globalThis as { __zzbUpdate?: UpdateHook }).__zzbUpdate;
      if (!hook) return sendJson(res, 200, { desktop: false });
      const status = async () => ({ desktop: true, ...hook.status(), live: (await liveNow()).live });
      if (url.pathname === '/api/update' && req.method === 'GET') return sendJson(res, 200, await status());
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      if (url.pathname === '/api/update/channel') {
        try {
          const { channel } = JSON.parse((await readBody(req)) || '{}');
          await hook.setChannel(channel);
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      } else if (url.pathname === '/api/update/check') await hook.check();
      else if (url.pathname === '/api/update/install') hook.install();
      return sendJson(res, 200, await status());
    }

    if (url.pathname === '/api/settings') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(settings));
        return;
      }
      if (req.method === 'POST') {
        if (!allowedChange(req)) {
          res.writeHead(403).end();
          return;
        }
        const body = JSON.parse(await readBody(req));
        settings = {
          twitchChannel: String(body.twitchChannel ?? '').trim().slice(0, 200),
          youtubeChannel: String(body.youtubeChannel ?? '').trim().slice(0, 300),
        };
        gate.reset();
        await saveSettings(settings);
        resetSpotlight();
        history.length = 0;
        restartSources();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(settings));
        return;
      }
    }

    if (await handleObsRoutes(req, res, url, { allowedChange: allowedChange(req), readBody: () => readBody(req), sendJson })) return;
    if (await handleOnStreamRoutes(req, res, url, { allowedChange: allowedChange(req), readBody: () => readBody(req), sendJson })) return;
    if (await handleAiRoutes(req, res, url, { allowedChange: allowedChange(req), sameOrigin: sameOrigin(req), readBody: () => readBody(req), sendJson })) return;

    // Static files from public/
    const file = normalize(join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(normalize(PUBLIC_DIR))) {
      res.writeHead(403).end();
      return;
    }
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});

function openBrowser(link: string) {
  if (process.argv.includes('--no-open')) return;
  const cmd =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', link]]
      : process.platform === 'darwin'
        ? ['open', [link]]
        : ['xdg-open', [link]];
  try {
    spawn(cmd[0] as string, cmd[1] as string[], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* no browser available; the link is printed below */
  }
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is busy. Is the app already running? Or start with PORT=4778 npm start`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  const link = `http://${HOST}:${PORT}`;
  console.log(`zerozero.bot is running: ${link} (profile: ${activeProfile().label})`);
  console.log(`OBS overlay version: ${link}/?overlay=1`);
  console.log(`Overlay studio (previews, colours, copy links): ${link}/overlays.html`);
  console.log(`Settings are saved in: ${dataDir().replace(homedir(), '~')} (outside the project, never committed)`);
  if (streamOnly) launchListener();
  restartSources();
  initPredictions(emit);
  initStreamControls(emit);
  initModeration(emit);
  initYouTubeAuth(emit).catch((err) => console.error('YouTube sign-in check failed:', (err as Error).message));
  // History shows viewer counts too, so either window being on keeps them coming.
  startRecorder(() =>
    featureOn('viewerGraph') || featureOn('history')
      ? { twitch: lastViewers.twitch?.count, youtube: lastViewers.youtube?.count }
      : null,
  );
  startTitleRecorder(() => featureOn('history') && lastViewers.twitch?.count != null);
  startRetention().catch((err) => console.error('Could not load the history setting:', (err as Error).message));
  initCommands(emit, () => settings.twitchChannel).catch((err) => console.error('Could not load commands:', (err as Error).message));
  initTts(emit, () => settings.twitchChannel).catch((err) => console.error('Could not load TTS settings:', (err as Error).message));
  initTimers(emit, () => lastViewers.twitch?.count != null, () => !changingProfile && !!loadedProfile && featureOn('commands')).catch((err) =>
    console.error('Could not load timed messages:', (err as Error).message),
  );
  initAuth(emit).catch((err) => console.error('Twitch sign-in check failed:', (err as Error).message));
  bot.init(emit).catch((err) => console.error('Twitch bot sign-in check failed:', (err as Error).message));
  openBrowser(link);
});
