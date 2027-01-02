import { viewerList } from './viewer-list.ts';
import { allTime } from './all-time.ts';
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
  profileDir,
  setActive,
  startProfileFromArgs,
  updateProfile,
  type FeatureId,
} from './profiles.ts';
import { resetChangeLog } from './ai-build.ts';
import { pluginStore } from './plugins.ts';
import { twitchAvatars } from './twitch-badges.ts';
import { chatChannel, liveStream, normalizeTwitchChannel, startTwitch } from './twitch.ts';
import { startYouTube } from './youtube.ts';
import type { BotEvent, ChatSource, Platform, StatusEvent, ViewersEvent } from './types.ts';
import { channelPoints } from './channel-points.ts';
import { MANAGE_REWARDS, DESK_SCOPES, SCOPES, authState, bot, cancelLogin, hasScope, initAuth, onAuthChange, signedInUser, signOut, startLogin } from './twitch-auth.ts';
import { handleAiRoutes } from './ai-routes.ts';
import { aiSettings, speechScope, initAi, loadAiSettings, restoreCodex, onChat } from './ask.ts';
import { openRecent } from './recent-chat.ts';
import { logChat, flushChat, recentByUser } from './chat-log.ts';
import { chatSend } from './chat-send.ts';
import { chatEmotes } from './chat-emotes.ts';
import { startExtraChat } from './extra-chat.ts';
import { createDecks } from './decks.ts';
import { twitchDeskRequest } from './twitch-desk.ts';
import { twitchDeckControls, twitchDeckButtons, twitchDeckPress } from './deck-twitch.ts';
import { kickRoutes } from './kick-tools.ts';
import { bridgeMessage, dockEvent, eventHub, soundBank, templates } from './studio-tools.ts';
import { createTipFeeds } from './tip-feeds.ts';
import { stageBroadcast, alertsPaused, controlAlerts } from './onstream.ts';
import { obsHealth } from './obs.ts';
import { checkRecovery, recoverImport } from './migration-store.ts';
import { migration } from './migration.ts';
import { createAutomations, automationSchema } from './automations.ts';
import { creatorStatus, createWithAI } from './chat-creator.ts';
import { setupStatus, channelPlan, manage } from './ai-setup.ts';
import { setAutomationApi } from './mcp.ts';
import { findBanned } from './banned-words.ts';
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
  setPluginCommands,
  LIMITS as COMMAND_LIMITS,
  listCommands,
  preview as previewCommand,
  sendState,
  upsertCommand,
  reloadCommands,
} from './commands.ts';
import { handleControls } from './controls-routes.ts';
import { initYouTubeAuth, youtubeAuthState, signedInYouTubeId } from './google-auth.ts';
import { currentPolls, initStreamControls } from './stream-controls.ts';
import { deleteTimer, flushTimers, initTimers, noteChat, listTimers, postNow, reloadTimers, TIMER_LIMITS, timerState, upsertTimer } from './timers.ts';
import { initModeration, moderate, moderationState } from './moderation.ts';
import { ACTIVITY_KINDS, flushActivity, initActivity, loadActivity, summarize } from './activity.ts';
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
import { handleObsRoutes, migrateStreamDeck } from './obs-routes.ts';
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
import { rotatingWords } from './rotating-words.ts';
import { forbiddenChallenge, type ForbiddenEvent } from './forbidden.ts';
import { restrictVoice, voiceArmed, listenerSettings, confirmSpeech, setSpeechScope, initVoice, listening, onVoice, speechHidden, reloadVoice, voiceState, voiceSwitched } from './voice.ts';
import { voiceCommandPhrases, stopAttempt, actionsState, hearForActions, initVoiceActions, reloadVoiceActions, voiceActionsSwitched } from './voice-actions.ts';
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
import { addChat, chatsState, initChats, inOrder, reloadChats, removeChat, removeGroup, saveGroup, sequenceOf, stamp } from './other-chats.ts';
import { PEOPLE_LIMITS, buttonAudio, addNote, deleteButton, initPeople, pastRemovals, peopleState, pressButton, reloadButtons, removeNote, upsertButton } from './people.ts';
import { BANNED_LIMITS, activityBanned, bannedSettings, handleListCommand, initBanned, maskText, reloadBanned, saveBanned, screen, tryText } from './banned-words.ts';
import { historyCsv, historyInfo, historyMonth, historyRange, type ExportKind } from './history.ts';
import { titleLink } from './title-link.ts';
import { startTitleRecorder } from './stream-info-log.ts';
import { KEEP_OPTIONS, cutoffFor, currentRetention, locked, previewPrune, removeRange, setRetention, startRetention, type Keep } from './retention.ts';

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
const dockClients = new Set<ServerResponse>();
const history: BotEvent[] = [];
// EventSource returns this cursor on reconnect. Only replay missed rows and
// moderation actions, so an earlier clear cannot hide newer messages.
const streamPrefix = crypto.randomUUID() + '.';
function deskEvent(event:BotEvent) {
  const seq = sequenceOf(event);
  return (seq ? 'id: '+streamPrefix+seq+'\n' : '') + 'data: '+JSON.stringify(event)+'\n\n';
}
const lastStatus: Partial<Record<Platform, StatusEvent>> = {};
const lastViewers: Partial<Record<Platform, ViewersEvent>> = {};
let sources: ChatSource[] = [];
await moveOldDataDir();
for (const { id } of listProfiles()) {
  try { recoverImport(profileDir(id), id); }
  catch (err) { console.error((err as Error).message); }
}
await migrateStreamDeck();
// Before anything below reads or changes the settings.
if (process.versions.electron) backupBeforeBeta(onBeta());
startProfileFromArgs();
checkRecovery(profileDataDir());
let settings: Settings = await loadSettings();
let twitchChoice = settings.twitchChannel;
let recentChat = await openRecent(profileDataDir(), { root: dataDir(), profile: activeProfile().id });
let checkingTwitch: Promise<void> | undefined;
const chatClients = new Set<ServerResponse>();
function effectiveTwitch() {
  const auth = authState();
  return chatChannel(twitchChoice, auth.status === 'signed-in' ? auth.login : undefined);
}

// A sign-in can finish after the initial event stream has opened. Only the
// interactive desk and chat pop-out receive retained rows, never the overlay.
async function refreshChatClients() {
  if (!chatClients.size) return;
  const config = settings, owner = recentChat, recipients = [...chatClients];
  for (const res of recipients) res.write('data: ' + JSON.stringify({type:'chat-settings', settings:config}) + '\n\n');
  if (!aiSettings().saveChat) return;
  const rows = await owner.restore(config);
  if (changingProfile || !loadedProfile || settings !== config || owner !== recentChat || !aiSettings().saveChat) return;
  for (const res of recipients) if (chatClients.has(res)) writeRecent(res, rows);
}

function writeRecent(res:ServerResponse, rows:Awaited<ReturnType<typeof recentChat.restore>>) {
  const present = new Set(history.flatMap(e => e.type === 'chat' ? [e.platform + ':' + e.id] : []));
  for (const row of rows) {
    if (present.has(row.platform + ':' + row.id)) continue;
    const checked = screen(row, row.platform === 'twitch' || row.platform === 'youtube');
    if (!checked.quiet) res.write('data: ' + JSON.stringify({type:'recent-chat', message:checked.message}) + '\n\n');
  }
}
await loadFeatureChoices();
let lastPredictionEvent: BotEvent | null = null;

/** To every open page, and nothing else: other people's chat goes only here (other-chats.ts). */
function sendToPages(event: BotEvent) {
  if (dockClients.size) {
    const safe = dockEvent(event);
    if (safe) for (const dock of dockClients) {
      if (dock.writableLength > 512*1024) dock.destroy();
      else dock.write('data: '+JSON.stringify(safe)+'\n\n');
    }
  }
  if (!clients.size) return;
  const data = deskEvent(event);
  for (const res of clients) res.write(data);
}

let changingProfile = false;
const twitchChoices: Record<string, string> = {...DESK_SCOPES, rewards: MANAGE_REWARDS};
function availableTwitchChoices() {
  return Object.keys(twitchChoices).filter(k => k === 'rewards' ? featureOn('channelPoints') :
    featureOn('twitchDesk') && (k !== 'chatters' || featureOn('viewerList')));
}
function twitchAccess() {
  const account = signedInUser()?.login || '';
  return {account, profile:loadedProfile, channel:normalizeTwitchChannel(settings.twitchChannel),
    status:authState().status, error:authState().error, base:SCOPES.every(hasScope),
    allowed:availableTwitchChoices(), granted:Object.keys(twitchChoices).filter(k=>hasScope(twitchChoices[k]))};
}
let twitchStarting = false;
async function chooseTwitchAccess(body: {profile:string; account:string; channel:string; choices:string[]; reconnect?:boolean}) {
  const now = twitchAccess();
  if (!loadedProfile || changingProfile || body.profile !== now.profile || body.account !== now.account ||
      body.channel !== now.channel) throw Error('Account or profile changed. Reopen Twitch permissions.');
  if (!Array.isArray(body.choices) || body.choices.some(k=>!now.allowed.includes(k)))
    throw Error('Check the enabled features before connecting.');
  if (twitchStarting || now.status==='pending') throw Error('A sign-in is already in progress. Finish it or cancel first.');
  if (now.account && now.base && body.choices.every(k=>now.granted.includes(k)) && body.reconnect!==true)
    return {status:'signed-in',login:now.account};
  twitchStarting=true;
  try { return await startLogin(body.choices.map(k=>twitchChoices[k])); }
  finally { twitchStarting=false; }
}
let loadedProfile: string | null = activeProfile().id;
let sourceSettings: Settings | undefined;
const linkTitles = titleLink(() => ({
  profile: changingProfile ? null : loadedProfile,
  enabled: !changingProfile && !!loadedProfile && featureOn('controls') && featureOn('titleLink'),
  settings, chat: sourceSettings === settings ? lastStatus.youtube : undefined,
}));
// Live desktop clients only. Never put challenge hits in history, the dock or the event API.
function publishForbidden(event: ForbiddenEvent) {
  const data = 'data: ' + JSON.stringify(event) + '\n\n';
  for (const client of clients) client.write(data);
}
const loadForbidden = () => forbiddenChallenge(profileDataDir(),
  () => !changingProfile && !!loadedProfile && featureOn('forbidden') && !speechHidden() && listening(), publishForbidden);
let forbidden = loadForbidden();
const loadRotation = () => rotatingWords(profileDataDir(),
  () => !changingProfile && !!loadedProfile && featureOn('rotatingWords') && featureOn('voice') &&
    !speechHidden() && listening() && !forbidden.state().running, publishForbidden, voiceCommandPhrases);
let rotation = loadRotation();
function challengeState() {
  rotation.check();
  return rotation.state().running ? rotation.state() : forbidden.state();
}
let plugins = pluginStore(profileDataDir(), loadedProfile);
setPluginCommands(() => featureOn('plugins') ? plugins.commands() : []);
const hub = eventHub();
const bridgeIds = new Set<string>();
const dockStyles = new Map<string,object>();
let previousOBS: ReturnType<typeof obsState> | undefined;
function cueStage(cue: {type:'alert'|'draft'|'moderators';text:string}|{type:'sound';sound:string}) {
  if (changingProfile || !loadedProfile) return;
  if (cue.type === 'draft') {
    if (!featureOn('chatTools')) throw new Error('Enable Advanced chat tools to review drafts.');
    return sendToPages({type:'chat-draft',text:maskText(cue.text),profile:loadedProfile} as unknown as BotEvent);
  }
  if (cue.type === 'moderators') {
    if (!featureOn('decks')) throw new Error('Enable Decks to notify moderators.');
    return decks.notify(maskText(cue.text));
  }
  if (!featureOn('onstream') || alertsPaused()) throw new Error('Enable and resume on-stream alerts.');
  const time = Date.now();
  if (cue.type === 'alert') stageBroadcast({type:'alert', text:maskText(cue.text).slice(0,300),
    time, color:'#4789ff', animation:'slide', durationSeconds:4, sound:'none'});
  else if (cue.type === 'sound') {
    if (cue.sound.startsWith('clip-') && !soundBank(profileDataDir()).list().some(c => c.id === cue.sound))
      throw new Error('Sound was removed.');
    stageBroadcast({type:'sound',sound:cue.sound === 'success' ? 'fanfare' : cue.sound,time});
  }
}
function loadActions() {
  const id = activeProfile().id;
  return createAutomations(profileDataDir(), id, text => sendToPages({type:'automation-notice', text} as BotEvent),
    cue => { if (id === loadedProfile && featureOn('automations')) cueStage(cue); });
}
let actions = loadActions();

const feeds = createTipFeeds((event,profile) => {
  if (!changingProfile && profile === loadedProfile && featureOn('tipFeeds') && featureOn('automations'))
    actions.trigger({...event,user:maskText(event.user),message:maskText(event.message)});
});
function syncFeeds() {
  return feeds.start(featureOn('tipFeeds') && featureOn('automations') ? loadedProfile : null);
}
setInterval(() => {
  if (!changingProfile && loadedProfile && featureOn('automations')) actions.tick();
},1000).unref();
function deckControls() {
  if (changingProfile || !loadedProfile || !featureOn('decks')) return [];
  const manual = featureOn('automations') ? actions.availableActions()
    .filter(a => a.enabled && a.trigger.type === 'manual')
    .map(a => ({id:'action:'+a.id,label:a.name})) : [];
  const counts = countersOn() ? countersState().counters.filter(c => c.enabled).flatMap(c =>
    [1,-1].map(by => ({id:'count:'+c.id+':'+by,label:c.name+(by > 0 ? ' +1' : ' −1'),value:String(c.total)}))) : [];
  const stage = featureOn('onstream') ? ['bell','chime','pop','success'].map(sound =>
    ({id:'sound:'+sound,label:'Play '+sound})) : [];
  if (featureOn('onstream') && featureOn('automations')) {
    try {
      for (const clip of soundBank(profileDataDir()).list()) stage.push({id:'sound:'+clip.id,label:'Play '+clip.name});
    } catch { /* Soundboard reports unreadable files. Keep other controls available. */ }
  }
  const desk = featureOn('studioTools') ? ['Mark highlight','Request break','Review chat','Check audio'].map((label,i) =>
    ({id:'signal:'+i,label})) : [];
  const alertControls = featureOn('onstream') ? [{id:'alerts:toggle',label:'Pause or resume alerts',value:alertsPaused()?'Paused':'On'},
    {id:'alerts:clear',label:'Clear current alerts'}] : [];
  return [...manual,...counts,...stage,...desk,...alertControls,{id:'inbox',label:'Receive moderator notifications'},
    ...(featureOn('twitchDesk') ? twitchDeckControls(loadedProfile) : [])];
}
function pairedControls(ids:string[]) {
  const selected = deckControls().filter(c => ids.includes(c.id));
  const controls = selected.filter(c => !c.id.startsWith('twitch:') && c.id !== 'inbox');
  if (loadedProfile && selected.some(c=>c.id.startsWith('twitch:')))
    controls.push(...twitchDeckButtons(selected.map(c=>c.id),loadedProfile));
  return controls;
}
let nextDeckSound = 0;
const decks = createDecks(deckControls, async key => {
  if (key.startsWith('twitch:') && !changingProfile && loadedProfile && featureOn('decks') && featureOn('twitchDesk')) {
    await twitchDeckPress(key,loadedProfile);
    return;
  }
  if (!deckControls().some(c => c.id === key)) throw new Error('Control unavailable.');
  const [kind,id,by] = key.split(':');
  if (kind === 'alerts') controlAlerts(id === 'clear' ? 'clear' : alertsPaused() ? 'resume' : 'pause');
  else if (kind === 'signal') sendToPages({type:'mod-signal',text:deckControls().find(c => c.id === key)!.label,time:Date.now()} as unknown as BotEvent);
  else if (kind === 'sound') {
    if (Date.now() < nextDeckSound) throw new Error('Wait for the previous sound.');
    nextDeckSound = Date.now()+1000;
    cueStage({type:'sound', sound:id});
  }
  else if (kind === 'count') await bumpCounter(id,Number(by));
  else {
    const record = await actions.run(id);
    if (record.status !== 'completed') throw new Error('Action did not complete.');
  }
},pairedControls,undefined,profileDataDir);
process.once('exit', () => { feeds.stop(); decks.stop(); actions.stop(); });
async function automationApi(op:string, input:any) {
  if (!loadedProfile || changingProfile || !featureOn('automations')) throw new Error('Enable Automations in this profile.');
  if (op === 'schema') return automationSchema;
  if (op === 'rehearse' && featureOn('rehearsal')) {
    if (!input?.event || typeof input.event !== 'object') throw new Error('Choose a sample event.');
    return {runs:await actions.rehearse(input.event,normalizeTwitchChannel(settings.twitchChannel))};
  }
  const {profile,revision,actions:list} = actions.state();
  if (op === 'list') return {profile,revision,actions:list.map(({id,name,enabled,trigger}) => ({id,name,enabled,trigger}))};
  if (op === 'test') return (await actions.update({profile,revision,action:'test',draft:input.draft,context:input.context})).preview;
  if (op === 'draft') {
    const result = await actions.update({profile,revision,action:'save',draft:input.draft});
    return {draft:result.actions.at(-1),profile};
  }
  throw new Error('Unknown operation.');
}
setAutomationApi(automationApi);

// Read directly by Electron's main process. No HTTP endpoint for workspace data or actions.
export function workspaceDirectory() {
  return !changingProfile && loadedProfile && featureOn('workspaces') ? profileDataDir() : null;
}

let savingChannels = false;
const pendingAccounts = new Set<'auth' | 'youtube-auth'>();
function connectSignedInChannel(platform: 'auth' | 'youtube-auth') {
  if (savingChannels) { pendingAccounts.add(platform); return; }
  if (changingProfile || !loadedProfile) return;
  if (platform === 'auth') {
    const twitchChannel = effectiveTwitch();
    if (settings.twitchChannel === twitchChannel) return;
    settings = { ...settings, twitchChannel };
    resetSpotlight();
    for (let i = history.length - 1; i >= 0; i--) {
      const event = history[i];
      if ('platform' in event && event.platform === 'twitch') history.splice(i, 1);
    }
  } else {
    const channel = signedInYouTubeId();
    if (!channel || settings.youtubeChannel?.trim()) return;
    settings = { ...settings, youtubeChannel: 'https://www.youtube.com/channel/' + channel };
  }
  gate.reset();
  restartSources();
  void refreshChatClients();
  if (platform === 'youtube-auth') saveSettings({ ...settings, twitchChannel: twitchChoice }).catch(() => console.error('Could not persist connected channel.'));
}

function emit(event: BotEvent, login?: string) {
  if ((event.type === 'auth' && event.status !== 'pending') || (event.type === 'youtube-auth' && event.status === 'signed-in'))
    connectSignedInChannel(event.type);
  if (event.type === 'voice') { forbidden.check(); rotation.check(); }
  if (event.type === 'chat' && !loadedProfile) return;
  // Banned words (banned-words.ts): saved chat keeps the original; everything shown, read out
  // or acted on gets the screened copy. `quiet` = it must not set off anything in the app.
  let quiet = false;
  let screenedOut = false;
  if (event.type === 'chat') {
    if (!changingProfile && !event.otherChannel && aiSettings().saveChat) {
      const channel = normalizeTwitchChannel(settings.twitchChannel);
      logChat(event, event.platform === 'twitch' && channel && loadedProfile
        ? { profile: loadedProfile, channel, login } : undefined);
    }

    const readOnly = event.otherChannel || event.platform === 'kick' || event.platform === 'tiktok';
    if (!readOnly) handleListCommand(event).catch((err) => console.error('Banned words:', (err as Error).message));
    const screened = screen(event, !readOnly);
    event = screened.message;
    screenedOut = !!event.otherChannel || screened.quiet;
    quiet = readOnly || screened.quiet;
    if (!quiet && !changingProfile && featureOn('ai')) onChat(event);
    if (!readOnly && !event.hidden) onChatForStage(event);
    if (!quiet && autoOn()) onChatForAuto(event);
  } else if (event.type === 'ask') {
    const asked = { ...event };
    for (const key of ['question', 'answer'] as const) {
      if (typeof asked[key] === 'string') asked[key] = maskText(asked[key]);
    }
    event = asked;
  } else if (event.type === 'activity' && activityBanned(event as any)) {
    screenedOut = true;
    event = { ...event, offStream: true } as BotEvent; // the app still shows who it was
  }
  if (event.type === 'chat' || event.type === 'moderation') {
    trackSpotlight(event);
    if (!changingProfile && loadedProfile && (event.type === 'moderation' || aiSettings().saveChat))
      recentChat.track(event, settings);
  }
  if (event.type === 'auth' || event.type === 'youtube-auth' || (event.type === 'status' && event.platform === 'youtube'))
    linkTitles.reset();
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
  if ((event.type === 'chat' || event.type === 'activity') && !changingProfile && loadedProfile && featureOn('automations')) {
    const channel = event.platform === 'twitch' ? normalizeTwitchChannel(settings.twitchChannel)
      : event.platform === 'youtube' ? settings.youtubeChannel : event.platform === 'kick' ? settings.kickChannel : '';
    if (!screenedOut) actions.trigger(event,channel);
    if (!screenedOut && event.type === 'chat' && featureOn('plugins')) {
      for (const value of plugins.eventsFor(event)) {
        const custom = {type:'external',value,platform:event.platform,user:event.user,parts:event.parts};
        actions.trigger(custom,channel);
        hub.publish(custom);
      }
    }
  }
  if (!changingProfile && loadedProfile) {
    if (!screenedOut) hub.publish(event);
    if (event.type === 'chat' && event.rewardId && !quiet && featureOn('automations')) {
      const reward = {type:'reward', value:event.rewardId, rewardId:event.rewardId, platform:event.platform,
        user:event.user, userId:event.userId, parts:event.parts, otherChannel:event.otherChannel};
      actions.trigger(reward,normalizeTwitchChannel(settings.twitchChannel));
      hub.publish(reward);
    }
    if (event.type === 'obs') {
      const now = obsState(), prev = previousOBS;
      previousOBS = now;
      if (prev && featureOn('obs') && featureOn('automations')) {
        const fire = (value:string) => actions.trigger({type:'obs',value,message:now.current});
        if (prev.status !== now.status) fire(now.status);
        if (prev.status === 'connected' && now.status === 'connected') {
          if (prev.current !== now.current) fire('scene');
          if (prev.streaming !== now.streaming) fire(now.streaming ? 'stream-start' : 'stream-stop');
          if (prev.recording !== now.recording) fire(now.recording ? 'record-start' : 'record-stop');
        }
      }
    }
  }
  sendToPages(event);
  if (event.type === 'chat' && !changingProfile && !quiet && featureOn('commands')) {
    handleChat(event);
    noteChat(event);
  }
  if (event.type === 'chat' && !quiet && featureOn('tts')) handleChatForTts(event);
}

let audience: ReturnType<typeof viewerList> | undefined;
let audienceChannel = '';
function historyChanged() {
  resetAudience();
  sendToPages({ type: 'history-changed' } as unknown as BotEvent);
}
function resetAudience() {
  audience?.stop();
  audience = undefined;
}
function currentAudience() {
  if (changingProfile || !loadedProfile || !featureOn('viewerList')) return;
  const config = settings, index = recentChat;
  const channel = normalizeTwitchChannel(config.twitchChannel);
  if (audienceChannel !== channel) resetAudience();
  audienceChannel = channel;
  return audience ??= viewerList(dataDir(), loadedProfile, audienceChannel,
    () => aiSettings().saveChat, async () => (await index.restore(config))
      .filter(m => m.platform === 'twitch')
      .map(m => ({ login: m.user.toLowerCase(), name: m.user, id: m.id, t: m.time })));
}
let points: ReturnType<typeof channelPoints> | undefined;
function restartSources() {
  for (const s of sources) s.stop();
  for (const p of ['twitch', 'youtube'] as const) emit({ type: 'viewers', platform: p, count: null });
  // A delayed message from the previous channel must not query the new one.
  const current = settings;
  sourceSettings = current;
  const fromSource = (event: BotEvent, login?: string) => { if (current === settings) emit(event, login); };
  sources = [startTwitch(settings.twitchChannel, fromSource, {}, (stream, checked) => {
    confirmSpeech(stream, checked);
    if (current === settings) void points?.observe(stream, checked);
  }, {
    confirm(b, at) { if (current === settings) void currentAudience()?.confirm(b, at); },
    message(m) { if (current === settings) currentAudience()?.message(m); },
  }), startYouTube(settings.youtubeChannel, fromSource), ...startExtraChat(settings, fromSource)];
  refreshTwitchEvents();
}
function refreshTwitchEvents() {
  const profile = activeProfile().id;
  const me = signedInUser();
  const login = normalizeTwitchChannel(settings.twitchChannel);
  const manager: ReturnType<typeof channelPoints> | undefined = featureOn('channelPoints') && me && me.login === login
    ? channelPoints(profileDataDir(), me.userId, () => points === manager && !changingProfile &&
        loadedProfile === profile && featureOn('channelPoints') && signedInUser()?.userId === me.userId &&
        normalizeTwitchChannel(settings.twitchChannel) === login && hasScope(MANAGE_REWARDS))
    : undefined;
  points = manager;
  startTwitchEvents(settings.twitchChannel, emit, featureOn('twitchDesk') ? activeProfile().id : null,
    featureOn('automations') ? reward => {
      if (changingProfile || !loadedProfile || !featureOn('automations')) return;
      actions.trigger(reward,normalizeTwitchChannel(settings.twitchChannel));
      hub.publish(reward);
    } : undefined, hasScope(MANAGE_REWARDS) ? points : undefined);
}
initActivity(emit, channel => !changingProfile && loadedProfile && channel === normalizeTwitchChannel(settings.twitchChannel) ? loadedProfile : undefined);
// Follows and ban details need the Twitch sign-in: restart that feed when it changes.
let lastSignIn = '';
onAuthChange(() => {
  emit(ttsState() as BotEvent); // the TTS window's reward list needs the sign-in
  const key = [signedInUser()?.login,hasScope(FEED_SCOPES.follows),hasScope(FEED_SCOPES.bans),
    hasScope('moderator:manage:automod'),hasScope('user:read:whispers'),hasScope('moderator:manage:chat_settings'),
    hasScope('channel:read:redemptions'),hasScope(MANAGE_REWARDS),signedInUser()?.userId,hasScope('clips:edit'),hasScope('moderator:read:chatters')].join('|');
  if (key === lastSignIn) return;
  lastSignIn = key;
  resetAudience();
  refreshTwitchEvents();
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
onVoice((line, timedMic) => {
  if (!timedMic || speechHidden()) return;
  if (forbidden.state().running) forbidden.hear(line);
  else rotation.hear(line);
});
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
  req.setEncoding('utf8'); // Preserve multi-byte characters split across HTTP chunks.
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
  return origin === undefined || origin === `http://${req.headers.host}`;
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
    req.headers['content-type']?.split(';',1)[0].trim().toLowerCase() === 'application/json'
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

let profileMutation = false;

/** Switches the whole app to another profile, in place: nothing restarts or reconnects but chat. */
async function switchProfile(target: string | (() => string)): Promise<void> {
    if (loadedProfile === target && activeProfile().id === target) return;
    changingProfile = true;
    resetAudience();
    linkTitles.reset();
    stopAttempt();
    gate.reset();
    try {
      await flushTimers();
      await flushCommands();
      const id = typeof target === 'string' ? target : target();
      checkRecovery(profileDir(id));
      // Validate and persist the switch before tearing down a working session.
      resetSpotlight();
      forbidden.stop();
      rotation.stop();
      setActive(id);
      forbidden = loadForbidden();
      rotation = loadRotation();
      feeds.stop();
      decks.stop();
      hub.close();
      bridgeIds.clear();
      previousOBS = undefined;
      actions.stop();
      codex.close();
      loadedProfile = null; // A partial reload must remain retryable, even for the same ID.
      await recentChat.flush();
      recentChat = await openRecent(profileDataDir(), { root: dataDir(), profile: activeProfile().id });
      settings = await loadSettings();
      twitchChoice = settings.twitchChannel;
      await loadFeatureChoices();
      const results = await Promise.allSettled([reloadCommands(), reloadTimers(), loadAiSettings(), reloadOnStream(), reloadTts(), reloadHotkeys(), reloadMicBox(), reloadCounters(), reloadAutoPredictions(), reloadVoice(), reloadVoiceActions(), reloadMinecraft(), reloadButtons(), reloadChats(), reloadBanned()]);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      plugins = pluginStore(profileDataDir(), id);
      actions = loadActions();
      obsProfileChanged();
      resetChangeLog();
      history.length = 0;
      settings.twitchChannel = effectiveTwitch();
      restartSources();
      loadedProfile = id;
      await syncFeeds();
      console.log(`Switched to profile: ${activeProfile().label}`);
      emit({ type: 'profile', ...profileState() });
      publishForbidden(forbidden.state());
    } finally {
      changingProfile = false;
      if (authState().status !== 'pending') connectSignedInChannel('auth');
    }
}

async function profilesApi(req: IncomingMessage, res: ServerResponse, path: string) {
  if (req.method === 'GET' && path === '/api/profiles') return sendJson(res, 200, profileState());
  if (!allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
  const body = JSON.parse((await readBody(req)) || '{}');
  if (profileMutation || (!loadedProfile && path !== '/api/profiles/switch'))
    return sendJson(res,409,{error:'Wait for the current profile change to finish.'});
  if (path === '/api/profiles/feature' && body?.profile !== undefined && body.profile !== loadedProfile)
    return sendJson(res,409,{error:'Reopen the active profile before changing its features.'});
  if (path !== '/api/profiles/switch') {
    try { checkRecovery(profileDataDir()); }
    catch (err) { return sendJson(res, 409, { error: (err as Error).message }); }
  }
  profileMutation = true;
  const hadAutomations = featureOn('automations');
  try {
    switch (path) {
      case '/api/profiles/switch':
        await switchProfile(String(body.id ?? ''));
        break;
      case '/api/profiles/create': {
        if (body.copyFrom) checkRecovery(profileDir(String(body.copyFrom)));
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
        if (body.id === loadedProfile && typeof body.newFeaturesOn === 'boolean') {
          forbidden.check();
          await syncFeeds();
          refreshTwitchEvents();
          countersSwitched(); // it can switch counters and other chats on or off too
          await reloadChats();
        }
        break;
      case '/api/profiles/delete':
        checkRecovery(profileDir(String(body.id ?? '')));
        return sendJson(res, 200, { keptAt: deleteProfile(String(body.id ?? '')), ...profileState() });
      case '/api/profiles/chat-rate':
        await setChatRate(body.rate);
        break;
      case '/api/profiles/feature': {
        const f = String(body.feature ?? '');
        if (!isFeatureId(f) || typeof body.on !== 'boolean') throw new Error('Unknown feature.');
        if (f === 'titleLink' && body.profile !== loadedProfile) throw new Error('Reopen Stream in this profile.');
        await setFeature(f, body.on);
        if (f === 'viewerList') resetAudience();
        if (f === 'titleLink' || f === 'controls') {
          linkTitles.reset();
          void linkTitles.check();
        }
        if (f === 'forbidden' || f === 'voice' || f === 'rotatingWords') challengeState();
        if (f === 'tipFeeds' || f === 'automations') await syncFeeds();
        if (f === 'channelPoints' || f === 'twitchDesk' || f === 'automations') refreshTwitchEvents();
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
    if (!featureOn('viewerList')) resetAudience();
    if (!featureOn('decks')) decks.stop();
    if (!featureOn('developerEvents')) { hub.close(); bridgeIds.clear(); }
    if (!featureOn('developerEvents') || !featureOn('chatTools')) {
      for (const platform of ['kick','tiktok'] as const) {
        if (lastStatus[platform]?.detail === 'Local chat bridge') emit({type:'status',platform,state:'off',detail:'off'});
      }
    }
    if (!featureOn('chatTools')) for (const res of dockClients) res.end();
    if (hadAutomations && !featureOn('automations') && path !== '/api/profiles/switch' && path !== '/api/profiles/create') {
      actions.stop(); actions = loadActions();
    }
    if (!spotlightOn()) clearSpotlight();
    const state = profileState();
    if (path !== '/api/profiles/switch' && path !== '/api/profiles/create') emit({ type: 'profile', ...state, quiet: true });
    return sendJson(res, 200, state);
  } catch (err) {
    return sendJson(res, 400, { error: (err as Error).message });
  } finally { profileMutation = false; }
}

// Which feature each part of the API belongs to; switched-off features answer 404.
const FEATURE_ROUTES: [string, FeatureId][] = [
  ['/api/controls', 'controls'],
  ['/api/channel-points', 'channelPoints'],
  ['/api/predictions', 'predictions'],
  ['/api/autopredict', 'autoPredictions'],
  ['/api/rotating-words', 'rotatingWords'],
  ['/api/forbidden', 'forbidden'],
  ['/api/voice', 'voice'],
  ['/api/commands', 'commands'],
  ['/api/timers', 'commands'],
  ['/api/counters', 'counters'],
  ['/api/people', 'people'],
  ['/api/chats', 'chats'],
  ['/api/banned-words', 'bannedWords'],
  ['/api/viewer-list', 'viewerList'],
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

// Keep network model downloads and WASM confined to the speech worker. It
// verifies the pinned runtime bytes before importing them from a blob URL.
const pagePolicy = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "connect-src 'self'",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'",
  "object-src 'none'", "style-src 'self' 'unsafe-inline'", "font-src 'self' data:",
  "img-src 'self' https: data: blob:", "media-src 'self' blob: data:"
].join('; ');
const speechPolicy = [
  "default-src 'none'", "script-src 'self' blob: 'wasm-unsafe-eval'", "worker-src 'self' blob:",
  "connect-src 'self' blob: https://cdn.jsdelivr.net https://huggingface.co https://*.huggingface.co https://*.hf.co"
].join('; ');
const server = createServer(async (req, res) => {
  if (!localHost(req)) {
    res.writeHead(403).end();
    return;
  }
  // No other website may show the app inside its own page and trick you into clicking it.
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Permissions-Policy','camera=(), geolocation=(), payment=(), usb=(), display-capture=(), microphone=(self)');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',pagePolicy);
  let url: URL;
  try {
    url = new URL(req.url ?? '/', `http://${HOST}`);
  } catch {
    res.writeHead(400).end(); // "//" and the like: any website could ask for it
    return;
  }
  try {
    if (url.pathname === '/stt-worker.js') res.setHeader('Content-Security-Policy',speechPolicy);
    const site = req.headers['sec-fetch-site'];
    const internal = url.pathname.startsWith('/api/') || ['/mcp','/events','/dock-events','/onstream-events'].includes(url.pathname);
    if (internal && (!sameOrigin(req) || site === 'cross-site' || site === 'same-site'))
      return sendJson(res,403,{error:'Use the local app.'});
    if (url.pathname === '/mcp' && req.method === 'POST' && !allowedChange(req))
      return sendJson(res,415,{error:'Send MCP requests as application/json.'});
    if (url.pathname === '/kick/callback' || url.pathname === '/api/kick/tools') {
      return await kickRoutes(req,res,url,{allowed:allowedChange(req),read:()=>readBody(req),port:PORT,
        context:()=>({profile:!changingProfile && featureOn('kickTools') ? loadedProfile : null,
          channel:settings.kickChannel || '', messages:history.filter(e=>e.type==='chat' && e.platform==='kick'),
          send:featureOn('chatTools')})});
    }
    if (url.pathname === '/api/migration') {
      const read = req.method === 'GET';
      if (!read && !allowedChange(req)) return sendJson(res, 403, { error: 'Use a local JSON request.' });
      const owner = actions;
      let body;
      if (!read) {
        try { body = JSON.parse(await readBody(req, 2_000_000)); }
        catch { return sendJson(res, 400, { error: 'Invalid selection. Preview the export again.' }); }
      }
      if (profileMutation || changingProfile || !loadedProfile || owner !== actions || loadedProfile !== activeProfile().id)
        return sendJson(res, 409, { error: 'The profile changed. Reopen setup.' });
      try {
        return sendJson(res, 200, migration(loadedProfile, actions, plugins, body));
      } catch (err) {
        return sendJson(res, 409, { error: (err as Error).message });
      }
    }
    if (url.pathname === '/api/tip-feeds') {
      res.setHeader('Cache-Control','no-store');
      if (req.method !== 'POST' || !allowedChange(req)) return sendJson(res,403,{error:'Use a local JSON request.'});
      try {
        const body = JSON.parse(await readBody(req,12000));
        if (!loadedProfile || changingProfile || body.profile !== loadedProfile) throw new Error('Refresh the active profile.');
        if (!featureOn('tipFeeds') || !featureOn('automations')) throw new Error('Enable Tip feeds and Automations.');
        return sendJson(res,200,await feeds.request(body,loadedProfile));
      } catch(err) { return sendJson(res,400,{error:(err as Error).message}); }
    }
    if (url.pathname.startsWith('/api/studio/') || url.pathname.startsWith('/api/v1/events')) {
      res.setHeader('Cache-Control','no-store');
      const profile = loadedProfile;
      const read = req.method === 'GET';
      if (!sameOrigin(req) || (!read && !allowedChange(req))) return sendJson(res,403,{error:'Use a local JSON request.'});
      try {
        const path = url.pathname;
        const body = read ? null : JSON.parse(await readBody(req,path === '/api/studio/sounds' ? 1450000 : 12000));
        if (!profile || changingProfile || profile !== loadedProfile || (!read && body.profile !== profile)) throw new Error('Refresh the active profile.');
        if (path.startsWith('/api/v1/events') && featureOn('developerEvents')) {
          if (read && path === '/api/v1/events') return hub.subscribe(res,url.searchParams.get('types') || '');
          if (read && path === '/api/v1/events/schema') return sendJson(res,200,{profile,events:hub.kinds});
          if (!read && path === '/api/v1/events/chat' && featureOn('chatTools')) {
            const message = bridgeMessage(body);
            if (body.eventId !== undefined) {
              if (typeof body.eventId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(body.eventId))
                throw new Error('Invalid bridge event ID.');
              const key = message.platform+':'+body.eventId;
              if (bridgeIds.has(key)) return sendJson(res,200,{accepted:false,duplicate:true});
              bridgeIds.add(key);
              if (bridgeIds.size > 2000) bridgeIds.delete(bridgeIds.values().next().value!);
            }
            if (lastStatus[message.platform]?.state === 'off')
              emit({type:'status',platform:message.platform,state:'connected',detail:'Local chat bridge'});
            emit(message);
            return sendJson(res,202,{accepted:true});
          }
          if (!read && path === '/api/v1/events' && featureOn('automations')) {
            if (typeof body.name !== 'string' || !/^[\w.-]{1,60}$/.test(body.name)) throw new Error('Choose an event name.');
            const event = {type:'external',value:body.name,message:maskText(String(body.message ?? '').slice(0,500)),
              user:maskText(String(body.user ?? '').slice(0,50)),amount:Number.isFinite(body.amount) ? body.amount : 0};
            actions.trigger(event);
            hub.publish(event);
            return sendJson(res,202,{accepted:true});
          }
        }
        if (read && path === '/api/studio/health' && (featureOn('studioTools') || featureOn('rehearsal'))) {
          const obs = featureOn('obs') ? await obsHealth().catch(() => null) : null;
          if (profile !== loadedProfile || changingProfile) throw new Error('Profile changed.');
          return sendJson(res,200,{profile,obs,rss:process.memoryUsage.rss(),cpu:process.cpuUsage(),
            uptime:process.uptime(),clients:clients.size,history:history.length});
        }
        if (featureOn('onstream') && path.startsWith('/api/studio/') && path !== '/api/studio/rehearse') {
          if (!read && path === '/api/studio/alerts') {
            controlAlerts(body.operation);
            return sendJson(res,200,{paused:alertsPaused()});
          }
          if (!featureOn('automations')) throw new Error('Enable Automations to use the soundboard.');
          const bank = soundBank(profileDataDir());
          if (path === '/api/studio/sounds') return sendJson(res,200,{profile,paused:alertsPaused(),sounds:read ? bank.list() : bank.change(body)});
          if (read && path.startsWith('/api/studio/audio/')) {
            const clip = bank.get(path.slice('/api/studio/audio/'.length));
            if (!clip) return res.writeHead(404).end();
            res.writeHead(200,{'Content-Type':clip.mime,'X-Content-Type-Options':'nosniff'});
            return res.end(Buffer.from(clip.data,'base64'));
          }
          if (!read && path === '/api/studio/play' && (['bell','pop','success','chime'].includes(body.sound) || bank.list().some(c=>c.id===body.sound))) {
            cueStage({type:'sound',sound:body.sound});
            return sendJson(res,200,{ok:true});
          }
        }
        if (!read && path === '/api/studio/rehearse' && featureOn('rehearsal') && featureOn('automations')) {
          const runs = await actions.rehearse(body.event,normalizeTwitchChannel(settings.twitchChannel));
          return sendJson(res,200,{runs});
        }
        return sendJson(res,404,{error:'Enable the corresponding feature in this profile.'});
      } catch(err) { return sendJson(res,400,{error:(err as Error).message}); }
    }
    if (url.pathname === '/api/twitch/desk') {
      res.setHeader('Cache-Control','no-store');
      if (!allowedChange(req)) return sendJson(res,403,{error:'Use the local desk.'});
      try {
        const body = JSON.parse(await readBody(req));
        if (!loadedProfile || changingProfile || !featureOn('twitchDesk')) return sendJson(res,403,{error:'Enable Twitch moderation and whispers in this profile.'});
        if (!featureOn('viewerList')) delete body.chatters;
        return sendJson(res,200,await twitchDeskRequest(body,loadedProfile));
      } catch(err) { return sendJson(res,400,{error:(err as Error).message}); }
    }
    if (['/api/automations','/api/decks','/api/chat-creator'].includes(url.pathname) || url.pathname.startsWith('/api/v1/automations/')) {
      try {
        const read = req.method === 'GET';
        if (!read && !allowedChange(req)) return sendJson(res,403,{error:'Use a local JSON request.'});
        const body = read ? null : JSON.parse(await readBody(req,60000));
        if (!loadedProfile || changingProfile) throw new Error('Finish switching profiles first.');
        res.setHeader('Cache-Control','no-store');
        if (url.pathname === '/api/decks') {
          if (!featureOn('decks')) throw new Error('Enable Moderator decks in this profile.');
          if (!read && body.profile !== loadedProfile) throw new Error('Reopen Moderator decks.');
          const profile = loadedProfile;
          if (read && url.searchParams.get('approvals') === '1')
            return sendJson(res,200,{profile,approvals:decks.pendingApprovals()});
          if (!read && (body.action === 'history' || body.action === 'retention')) {
            const history = decks.history();
            const result = body.action === 'history' ? history.query(body) : history.setRetention(body);
            return sendJson(res,200,{profile,...result});
          }
          const save = !read && ['saveTemplate','removeTemplate'].includes(body.action);
          // A broken optional catalog must never prevent revocation or stopping the relay.
          const state = read || save ? decks.state() : await decks.update(body);
          if (profile !== loadedProfile || changingProfile) throw new Error('Profile changed.');
          let presets;
          try {
            presets = templates(profileDataDir(),save ? state.controls.filter(c => !c.id.startsWith('twitch:')).map(c => c.id) : [],save ? body : undefined);
          } catch (err) {
            if (save) throw err;
            return sendJson(res,200,{profile,templates:[],templateError:'Saved templates could not be read.',...state});
          }
          return sendJson(res,200,{profile,templates:presets,...state});
        }
        if (url.pathname === '/api/chat-creator') {
          if (!featureOn('ai')) throw new Error('Enable Ask AI in this profile.');
          return sendJson(res,200,read ? await creatorStatus(loadedProfile) : await createWithAI(body,loadedProfile));
        }
        if (!featureOn('automations')) throw new Error('Enable Automations in this profile.');
        if (url.pathname.startsWith('/api/v1/')) {
          const op = url.pathname.split('/').at(-1)!;
          if (read !== ['schema','list'].includes(op)) throw new Error('Wrong request method.');
          return sendJson(res,200,await automationApi(op,body));
        }
        const result = read ? actions.state() : await actions.update(body);
        return sendJson(res,200,result);
      } catch (err) { return sendJson(res,400,{error:(err as Error).message}); }
    }
    if (url.pathname.startsWith('/api/chat/')) {
      try {
        const body = allowedChange(req) ? JSON.parse(await readBody(req)) : null;
        if (changingProfile || !loadedProfile) throw new Error('Finish switching profiles first.');
        if (!featureOn('chatTools')) return sendJson(res, 404, { error: 'Enable Advanced chat tools in this profile.' });
        if (url.pathname === '/api/chat/dock-style') {
          if (!body || body.profile !== loadedProfile) return sendJson(res,403,{error:'Refresh the current profile.'});
          const {size,gap,font,badges,compact} = body;
          if (!Number.isInteger(size) || size < 11 || size > 32 || !Number.isInteger(gap) || gap < 2 || gap > 24 ||
            !['inherit','Arial','Verdana','Georgia','monospace'].includes(font) ||
            typeof badges !== 'boolean' || typeof compact !== 'boolean') throw new Error('Invalid dock appearance.');
          const style = {type:'dock-style',profile:loadedProfile,size,gap,font,badges,compact};
          dockStyles.set(loadedProfile,style);
          sendToPages(style as unknown as BotEvent);
          return sendJson(res,200,{ok:true});
        }
        if (url.pathname === '/api/chat/send') {
          if (!body) return sendJson(res, 403, { error: 'Use a local JSON request.' });
          return sendJson(res, 200, await chatSend(body, settings, lastStatus.youtube, activeProfile().id));
        }
        if (req.method === 'GET' && url.pathname === '/api/chat/emotes') {
          const id = url.searchParams.get('chat');
          const channel = id ? chatsState().chats.find(c => c.id === id && c.platform === 'twitch')?.label ?? '' : settings.twitchChannel;
          return sendJson(res, 200, await chatEmotes(channel));
        }
        if (req.method === 'GET' && url.pathname === '/api/chat/person' && featureOn('history')) {
          const { platform, id, name } = Object.fromEntries(url.searchParams);
          if (!platform || !name || name.length > 200) throw new Error('Choose a chatter.');
          const saved = await recentByUser(platform, id, name);
          return sendJson(res, 200, saved.filter(m => !findBanned(m.m)).map(m => ({ time: m.t, text: maskText(m.m), byName: !m.uid })));
        }
        return sendJson(res, 404, { error: 'Unavailable.' });
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
    }
    if (url.pathname === '/api/plugins') {
      try {
        const body = allowedChange(req) ? JSON.parse(await readBody(req, 16000)) : null;
        if (changingProfile || !loadedProfile) throw new Error('Finish switching profiles first.');
        if (!featureOn('plugins')) return sendJson(res, 404, { error: 'Turn on Plugins in this profile first.' });
        if (req.method === 'GET') return sendJson(res, 200, plugins.state());
        if (!body) return sendJson(res, 403, { error: 'Use a local JSON request.' });
        const state = plugins.update(body);
        sendToPages({ type: 'plugins' });
        return sendJson(res, 200, state);
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/twitch/avatars') {
      const ids = [...new Set(url.searchParams.getAll('id'))];
      if (!ids.length || ids.length > 100 || ids.some(id => !/^[0-9]{1,20}$/.test(id))) {
        return sendJson(res, 400, { error: 'Expected up to 100 Twitch user IDs.' });
      }
      return sendJson(res, 200, await twitchAvatars(ids).catch(() => ({})));
    }
    if (url.pathname === '/dock-events') {
      if (req.method !== 'GET' || !sameOrigin(req) || changingProfile || !loadedProfile ||
          !featureOn('chatTools') || dockClients.size >= 16) return res.writeHead(403).end();
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      const style = dockStyles.get(loadedProfile);
      if (style) res.write('data: '+JSON.stringify(style)+'\n\n');
      for (const e of inOrder(history)) {
        const safe = dockEvent(e);
        if (safe) res.write('data: '+JSON.stringify(safe)+'\n\n');
      }
      res.write('data: {"type":"chat-live"}\n\n');
      dockClients.add(res);
      res.once('close',()=>dockClients.delete(res));
      return;
    }
    if (streamOnly && url.pathname === '/api/voice/permission' && req.method === 'GET' && req.headers['x-voice-client'] === 'desktop') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      voiceClients.add(res);
      sendPermission(res);
      req.on('close', () => voiceClients.delete(res));
      return;
    }
    if (url.pathname === '/events') {
      // Only interactive chat asks for disk history. Never route restored messages
      // through emit(), commands, speech, game events or OBS browser sources.
      const owner = recentChat, config = settings;
      const cursor = req.headers['last-event-id'];
      const resume = typeof cursor === 'string' && cursor.startsWith(streamPrefix);
      const restore = url.searchParams.get('recent') === '1' && !resume &&
        !changingProfile && loadedProfile && aiSettings().saveChat;
      const savedRows = restore ? await owner.restore(config) : [];
      if (res.destroyed) return res.end();
      if (owner !== recentChat || config !== settings || changingProfile || !loadedProfile) {
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
        return res.end(': switching profiles\n\n');
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(deskEvent({type:'profile',...profileState(),quiet:true}));
      res.write('data: ' + JSON.stringify(challengeState()) + '\n\n');
      for (const s of Object.values(lastStatus)) res.write(`data: ${JSON.stringify(s)}\n\n`);
      if (loadedProfile && featureOn('chatTools') && dockStyles.has(loadedProfile))
        res.write(`data: ${JSON.stringify(dockStyles.get(loadedProfile))}\n\n`);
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
      if (url.searchParams.get('recent') === '1') {
        chatClients.add(res);
        res.write('data: ' + JSON.stringify({type:'chat-settings', settings:config}) + '\n\n');
        if (savedRows.length && aiSettings().saveChat) writeRecent(res, savedRows);
      }
      const after = resume ? Number(cursor.slice(streamPrefix.length)) : 0;
      for (const e of inOrder(history)) {
        if ((sequenceOf(e) ?? 0) > (Number.isSafeInteger(after) ? after : 0)) res.write(deskEvent(e));
      }
      res.write('data: {"type":"chat-live"}\n\n');
      res.write('event: live\ndata: {}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
        chatClients.delete(res);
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

    const routeGate = FEATURE_ROUTES.find(([prefix]) => url.pathname.startsWith(prefix));
    if (routeGate && !featureOn(routeGate[1])) {
      return sendJson(res, 404, { error: `${FEATURES[routeGate[1]].label} is switched off in the ${activeProfile().label} profile.` });
    }

    if (url.pathname === '/api/viewer-list' && req.method === 'GET') {
      res.setHeader('Cache-Control','no-store');
      if (!loadedProfile || req.headers['x-desk-profile'] !== encodeURIComponent(loadedProfile))
        return sendJson(res,409,{error:'Reopen the active profile.'});
      const list = currentAudience();
      if (list && url.searchParams.get('all') === '1') {
        const config = settings, profile = loadedProfile, dir = profileDataDir(), channel = audienceChannel;
        const save = aiSettings().saveChat, keep = currentRetention();
        await Promise.all([flushChat(), flushActivity(), recentChat.flush(), locked(async () => {})]);
        const now = Date.now();
        const result = await allTime({ dir: dataDir(), profileDir: dir, profile, channel, now, save,
          cutoff: cutoffFor(keep, now) ?? 0, unassigned: url.searchParams.get('unassigned') === '1' });
        if (changingProfile || profile !== loadedProfile || config !== settings || list !== audience ||
            !featureOn('viewerList') || keep !== currentRetention() || save !== aiSettings().saveChat)
          return sendJson(res, 409, { error: 'History changed. Reopen the viewer list.' });
        return sendJson(res, 200, result);
      }
      return list ? sendJson(res, 200, list.read()) : sendJson(res, 409, { error: 'Profile changing.' });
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
          try { return sendJson(res, 200, await setRetention(body.keep)); } finally { historyChanged(); }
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
          try { return sendJson(res, 200, await removeRange(Number(body.from), Number(body.to))); } finally { historyChanged(); }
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
          case '/api/twitch/access':
            return sendJson(res, 200, twitchAccess());
          case '/api/twitch/authorize':
            return sendJson(res, 200, await chooseTwitchAccess(body));
          case '/api/twitch/login':
            return sendJson(res, 409, { error: 'Open Channels → Twitch permissions.' });
          case '/api/twitch/cancel':
            cancelLogin();
            return sendJson(res, 200, authState());
          case '/api/twitch/logout':
            if (changingProfile || !loadedProfile || body.profile !== loadedProfile || !body.account ||
                body.account !== signedInUser()?.login || twitchStarting || authState().status === 'pending')
              return sendJson(res, 409, { error: 'Twitch account or profile changed. Reopen Twitch permissions.' });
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


    if (url.pathname === '/api/rotating-words') {
      if (changingProfile || !loadedProfile) return sendJson(res, 409, { error: 'Profile changing.' });
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'Use GET.' });
      res.setHeader('Cache-Control', 'no-store');
      return sendJson(res, 200, rotation.snapshot());
    }

    if (url.pathname === '/api/forbidden' || url.pathname === '/api/forbidden/overlay') {
      const owner = forbidden;
      if (changingProfile || !loadedProfile) return sendJson(res, 409, { error: 'Wait for the profile change to finish.' });
      const overlay = url.pathname.endsWith('/overlay');
      if (req.method === 'GET') return sendJson(res, 200, overlay ? owner.overlay() : owner.status());
      if (overlay || req.method !== 'POST') return sendJson(res, 405, { error: overlay ? 'Use GET for the overlay.' : 'Use GET or POST.' });
      if (!allowedChange(req)) return sendJson(res, 403, { error: 'Use a local JSON request.' });
      let body;
      // 5000 phrases of 120 characters, including JSON escaping and trigger names.
      try { body = JSON.parse(await readBody(req, 1_500_000)); }
      catch { return sendJson(res, 400, { error: 'Send valid JSON with at most 5000 phrases.' }); }
      if (changingProfile || !loadedProfile || owner !== forbidden || !featureOn('forbidden') ||
          (body?.profile !== undefined && body.profile !== loadedProfile))
        return sendJson(res, 409, { error: 'Reopen the challenge in the active profile.' });
      if (body?.action === 'start' && speechHidden())
        return sendJson(res, 400, { error: 'End the challenge in Voice triggers first.' });
      try {
        if (body?.action === 'start') rotation.stop();
        return sendJson(res, 200, owner.change(body));
      }
      catch (err) { return sendJson(res, 400, { error: (err as Error).message }); }
      finally { rotation.check(); }
    }

    if (url.pathname.startsWith('/api/voice')) {
      const profile = activeProfile().id;
      if (changingProfile) return sendJson(res, 409, { error: 'Switching profiles.' });
      const readVoiceBody = async () => {
        const body = await readBody(req, url.pathname === '/api/voice/triggers' ? 256000 : 10000);
        if (changingProfile || activeProfile().id !== profile || !featureOn('voice')) throw new Error('Profile changed.');
        return body;
      };
      if (await handleVoiceRoutes(req, res, url, {
        allowedChange: allowedChange(req), readBody: readVoiceBody, sendJson,
        forbiddenRunning: () => forbidden.state().running,
      })) return;
    }

    if (url.pathname === '/api/channel-points') {
      const read = req.method === 'GET';
      if (!read && !allowedChange(req)) return sendJson(res, 403, { error: 'Not allowed.' });
      try {
        const body = read ? null : JSON.parse(await readBody(req));
        if (!loadedProfile || changingProfile || !featureOn('channelPoints')) throw new Error('Enable Channel Points in this profile.');
        const channel = normalizeTwitchChannel(settings.twitchChannel);
        const owner = signedInUser()?.userId;
        const manage = !!points && hasScope(MANAGE_REWARDS);
        const info = { channel, profile: loadedProfile, owner, manage };
        if (read) {
          if (!channel) return sendJson(res, 200, { ...info, status: 'Set your Twitch channel in Channels first.' });
          if (!points || (!manage && !hasScope('channel:read:redemptions')))
            return sendJson(res, 200, { ...info, status: !signedInUser() ? 'Sign in as the channel owner to see rewards.'
              : signedInUser()?.login !== channel ? 'Switch to the broadcaster account to manage rewards.'
              : !manage && !hasScope('channel:read:redemptions') ? 'Signed in, but permission to read rewards is missing.'
              : 'Reward service unavailable. Refresh to try again.' });
          try { return sendJson(res, 200, { ...info, ...await points.list(manage) }); }
          catch (err) { return sendJson(res, 200, { ...info, status: 'Could not load rewards. ' + (err as Error).message }); }
        }
        if (!channel || body.profile !== loadedProfile || body.channel !== channel || body.owner !== owner)
          throw new Error('Profile or channel changed. Refresh Channel Points.');
        if (body.action === 'connect') throw new Error('Open Channels → Twitch permissions.');
        if (!points || !manage) throw new Error('Connect as the broadcaster with permission to manage rewards.');
        if (body.action === 'create') await points.create(body);
        else if (body.action === 'save') await points.save(body.id, body.rule);
        else throw new Error('Unknown reward action.');
        return sendJson(res, 200, { ok: true });
      } catch (err) { return sendJson(res, 400, { error: (err as Error).message }); }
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

    if (await handleControls(req, res, url, { link: linkTitles, allowedChange, readBody, sendJson })) return;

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
            if (body.profile !== undefined && body.profile !== loadedProfile)
              return sendJson(res, 409, { error: 'Profile changed. Reopen Commands and try again.' });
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

    if (url.pathname === '/api/ai-setup') {
      const read = req.method === 'GET';
      if (!read && !allowedChange(req)) return sendJson(res, 403, { error: 'Use a local JSON request.' });
      const body = read ? null : JSON.parse(await readBody(req));
      if (profileMutation || changingProfile || !loadedProfile || (!read && body?.profile !== loadedProfile))
        return sendJson(res, 409, { error: 'Run doctor and check the active profile.' });
      const profile = loadedProfile;
      const status = () => setupStatus(profile, settings, lastStatus);
      if (read) return sendJson(res, 200, status());
      profileMutation = true;
      try {
        if (body.action !== 'setup') return sendJson(res, 200, { profile, ...await manage(body) });
        if (!featureOn('aiSetup')) return sendJson(res, 403, { error: 'Enable Let local AI tools set up channels in Profile > Features.' });
        const { next, changed } = channelPlan(settings, body);
        if (changed.length) {
          savingChannels = true;
          try {
            const choice = changed.includes('twitch') ? next.twitchChannel : twitchChoice;
            await saveSettings({ ...next, twitchChannel: choice });
            twitchChoice = choice;
            settings = next;
            gate.reset();
            resetSpotlight();
            history.length = 0;
            restartSources();
            void refreshChatClients();
          } finally {
            savingChannels = false;
            for (const platform of pendingAccounts) connectSignedInChannel(platform);
            pendingAccounts.clear();
          }
        }
        return sendJson(res, 200, { ...status(), changed });
      } catch (err) {
        return sendJson(res, 400, { error: (err as NodeJS.ErrnoException).code ? 'Could not save. Check the app and run doctor.' : (err as Error).message });
      } finally { profileMutation = false; }
    }

    if (url.pathname === '/api/settings') {
      if (req.method === 'GET') {
        // Don't prompt for setup while the saved sign-in is still loading.
        if (url.searchParams.has('startup') && !settings.twitchChannel && checkingTwitch)
          await Promise.race([checkingTwitch, new Promise(resolve => setTimeout(resolve, 5000))]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...settings, automaticTwitch: !twitchChoice.trim() }));
        return;
      }
      if (req.method === 'POST') {
        if (!allowedChange(req)) {
          res.writeHead(403).end();
          return;
        }
        const body = JSON.parse(await readBody(req));
        if (profileMutation) return sendJson(res, 409, { error: 'Wait for the current profile change to finish.' });
        const next = {
          twitchChannel: String(body.twitchChannel ?? twitchChoice).trim().slice(0, 200),
          youtubeChannel: String(body.youtubeChannel ?? '').trim().slice(0, 300),
          kickChannel: String(body.kickChannel ?? settings.kickChannel ?? '').trim().slice(0, 200),
          tiktokChannel: (body.tiktokChannel ?? settings.tiktokChannel) === 'tikfinity' ? 'tikfinity' : '',
        };
        profileMutation = savingChannels = true;
        try {
          await saveSettings(next);
          twitchChoice = next.twitchChannel;
          settings = { ...next, twitchChannel: effectiveTwitch() };
          gate.reset();
          resetSpotlight();
          history.length = 0;
          restartSources();
          void refreshChatClients();
        } finally {
          profileMutation = savingChannels = false;
          for (const platform of pendingAccounts) connectSignedInChannel(platform);
          pendingAccounts.clear();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(settings));
        return;
      }
    }

    if (await handleObsRoutes(req, res, url, { allowedChange: allowedChange(req), readBody: () => readBody(req), sendJson })) return;
    if (await handleOnStreamRoutes(req, res, url, { allowedChange: allowedChange(req), readBody: () => readBody(req), sendJson })) return;
    if (await handleAiRoutes(req, res, url, { historyChanged, allowedChange: allowedChange(req), sameOrigin: sameOrigin(req), readBody: () => readBody(req), sendJson })) return;

    // Static files from public/
    const file = normalize(join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(normalize(PUBLIC_DIR))) {
      res.writeHead(403).end();
      return;
    }
    // Revalidate local assets on each load, including after an app update.
    const info = await stat(file, { bigint: true });
    if (!info.isFile()) return res.writeHead(404).end();
    const tag = `W/"${info.ino}-${info.size}-${info.mtimeNs}-${info.ctimeNs}"`;
    const headers = { 'Cache-Control': 'no-cache', ETag: tag };
    if ((req.method === 'GET' || req.method === 'HEAD') && req.headers['if-none-match'] === tag) {
      return res.writeHead(304, headers).end();
    }
    const content = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Length': content.length, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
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

await initCommands(emit, () => settings.twitchChannel);
server.listen(PORT, HOST, () => {
  const link = `http://${HOST}:${PORT}`;
  console.log(`zerozero.bot is running: ${link} (profile: ${activeProfile().label})`);
  console.log(`OBS overlay version: ${link}/?overlay=1`);
  console.log(`Overlay studio (previews, colours, copy links): ${link}/overlays.html`);
  console.log(`Settings are saved in: ${dataDir().replace(homedir(), '~')} (outside the project, never committed)`);
  if (streamOnly) launchListener();
  restartSources();
  initPredictions(emit);
  syncFeeds().catch(() => console.error('Could not start tip feeds.'));
  initStreamControls(emit);
  initModeration(emit);
  initYouTubeAuth(emit).catch((err) => console.error('YouTube sign-in check failed:', (err as Error).message));
  // History shows viewer counts too, so either window being on keeps them coming.
  startRecorder(() =>
    featureOn('viewerGraph') || featureOn('history')
      ? { twitch: lastViewers.twitch?.count, youtube: lastViewers.youtube?.count }
      : null,
  );
  setInterval(() => void linkTitles.check(), 30_000).unref();
  startTitleRecorder(() => featureOn('history') && lastViewers.twitch?.count != null);
  startRetention().catch((err) => console.error('Could not load the history setting:', (err as Error).message));

  initTts(emit, () => settings.twitchChannel).catch((err) => console.error('Could not load TTS settings:', (err as Error).message));
  initTimers(emit, () => lastViewers.twitch?.count != null, () => !changingProfile && !!loadedProfile && featureOn('commands')).catch((err) =>
    console.error('Could not load timed messages:', (err as Error).message),
  );
  checkingTwitch = initAuth(emit).catch((err) => console.error('Twitch sign-in check failed:', (err as Error).message));
  bot.init(emit).catch((err) => console.error('Twitch bot sign-in check failed:', (err as Error).message));
  openBrowser(link);
});
