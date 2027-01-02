// OBS control: switches between the scenes you made in OBS, shows or hides their
// sources, mutes audio, and writes counter numbers into text sources you picked. It never
// creates, renames or deletes anything in OBS: your scenes stay yours, the app only manages them.
//
// Talks to OBS's built-in remote control (obs-websocket 5, in OBS 28 and newer:
// Tools > WebSocket Server Settings). No dependencies: Node's own WebSocket and crypto.
// The connection (address and port) is saved in obs.json in the app folder and is the
// same in every profile; the password goes in your computer's password store
// (secrets.ts), never in a file here, and the chat screen never sees it.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localObsConnection } from './obs-bindings.ts';
import { baseDir } from './profiles.ts';
import { deleteSecret, loadSecret, saveSecret } from './secrets.ts';
import type { Emit } from './types.ts';

const SECRET_ACCOUNT = 'obs-websocket';
const RETRY_MS = 5_000;
const REQUEST_TIMEOUT_MS = 5_000;
const REFRESH_DELAY_MS = 150;

// obs-websocket event groups: General, Config (collection and profile changes), Scenes,
// Inputs, Outputs, SceneItems, Ui.
const EVENTS = 1 | 2 | 4 | 8 | 64 | 128 | 1024;

export interface ObsConfig {
  host: string;
  port: number;
  /** Connect whenever the app runs (and OBS is open). */
  enabled: boolean;
  useLocalSettings?: boolean;
}

export interface ObsSource {
  id: number;
  name: string;
  visible: boolean;
  kind: string;
}

export interface ObsScene {
  name: string;
  sources: ObsSource[];
}

export interface ObsAudio {
  name: string;
  muted: boolean;
}

export type ObsStatus = 'off' | 'connecting' | 'connected' | 'error';

export interface ObsState {
  status: ObsStatus;
  /** Why it isn't connected, in plain words. */
  error: string;
  host: string;
  port: number;
  enabled: boolean;
  useLocalSettings?: boolean;
  hasPassword: boolean;
  obsVersion: string;
  /** In OBS's own order, top of the Scenes list first. */
  scenes: ObsScene[];
  current: string;
  /** Studio Mode's preview scene, or '' when Studio Mode is off. */
  preview: string;
  audio: ObsAudio[];
  /** Names of the text sources, for counters that show their number in one. */
  textSources: string[];
  streaming: boolean;
  recording: boolean;
  /** OBS's scene collection and profile in use (for reading OBS's own hotkeys). */
  collection: string;
  profile: string;
  /** True when OBS runs on this computer, so its settings files can be read. */
  local: boolean;
}

const DEFAULT_CONFIG: ObsConfig = { host: '127.0.0.1', port: 4455, enabled: false };
const configFile = () => join(baseDir(), 'obs.json');

let config: ObsConfig = { ...DEFAULT_CONFIG };
let password: string | null = null;
let emit: Emit = () => {};
let socket: WebSocket | null = null;
let status: ObsStatus = 'off';
let lastError = '';
let obsVersion = '';
let scenes: ObsScene[] = [];
let current = '';
let preview = '';
let audio: ObsAudio[] = [];
let textSources: string[] = [];
let streaming = false;
let recording = false;
let collection = '';
let obsProfile = '';
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let allowed: () => boolean = () => true;
const pending = new Map<string, { resolve: (data: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();

export function obsState(): ObsState {
  return {
    status,
    error: lastError,
    host: config.host,
    port: config.port,
    enabled: config.enabled,
    useLocalSettings: !!config.useLocalSettings,
    hasPassword: Boolean(password),
    obsVersion,
    scenes,
    current,
    preview,
    audio,
    textSources,
    streaming,
    recording,
    collection,
    profile: obsProfile,
    local: isLocalHost(config.host),
  };
}

const isLocalHost = (h: string) => ['127.0.0.1', 'localhost', '::1'].includes(h.toLowerCase());

// Other parts of the app (hotkeys, the MIC MUTED box on stage) follow OBS through these.
const listeners = new Set<() => void>();
/** Calls `fn` whenever anything about OBS changes. */
export function onObsChange(fn: () => void): void {
  listeners.add(fn);
}

function publish() {
  emit({ type: 'obs', ...obsState() });
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      console.error('OBS listener failed:', (err as Error).message);
    }
  }
}

function setStatus(s: ObsStatus, error = '') {
  status = s;
  lastError = error;
  if (s !== 'connected') {
    scenes = [];
    current = preview = collection = obsProfile = '';
    audio = [];
    textSources = [];
    streaming = recording = false;
  }
  publish();
}

// ---------- connection ----------

const sha256 = (s: string) => createHash('sha256').update(s).digest('base64');

/** obs-websocket 5 login: base64(sha256(base64(sha256(password + salt)) + challenge)). */
export function authString(pass: string, salt: string, challenge: string): string {
  return sha256(sha256(pass + salt) + challenge);
}

function wanted(): boolean {
  return config.enabled && allowed();
}

function scheduleRetry() {
  if (retryTimer || !wanted()) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (wanted() && !socket) connect();
  }, RETRY_MS);
}

function closeSocket() {
  const s = socket;
  socket = null;
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error('OBS disconnected.'));
    pending.delete(id);
  }
  try {
    s?.close();
  } catch {
    /* already closed */
  }
}

// Local pairing is opt-in. The OBS credential belongs only to this connection,
// never to a manually entered host or the browser's state.
async function connect() {
  if (socket || !wanted()) return;
  const owner = config;
  let sessionPassword = password;
  if (owner.useLocalSettings) {
    const local = await localObsConnection();
    if (config !== owner || socket || !wanted()) return;
    if (!local) {
      const message = 'In OBS, open Tools → WebSocket Server Settings. Enable the server and authentication, then click Apply. Zero Zero will retry automatically.';
      if (lastError !== message) setStatus('error', message);
      scheduleRetry();
      return;
    }
    owner.port = local.port;
    sessionPassword = local.password;
  }
  const host = owner.useLocalSettings ? '127.0.0.1' : owner.host;
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://${host.includes(':') ? `[${host}]` : host}:${owner.port}`, 'obswebsocket.json');
  } catch {
    setStatus('error', `"${config.host}" is not an address OBS can be reached at.`);
    return;
  }
  socket = ws;
  if (status !== 'error') setStatus('connecting');
  let identified = false;
  let closeReason = '';

  ws.onmessage = (ev) => {
    if (socket !== ws) return;
    let msg: any;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    const d = msg.d ?? {};
    switch (msg.op) {
      case 0: {
        // Hello
        obsVersion = String(d.obsWebSocketVersion ?? '');
        const identify: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: EVENTS };
        if (owner.useLocalSettings && !d.authentication) {
          closeReason = 'Enable authentication in OBS WebSocket Server Settings, then reconnect.';
          ws.close();
          return;
        }
        if (d.authentication) {
          if (!sessionPassword) {
            closeReason = 'OBS asks for a password. Paste it from OBS: Tools > WebSocket Server Settings > Show Connect Info.';
            ws.close();
            return;
          }
          identify.authentication = authString(sessionPassword, d.authentication.salt, d.authentication.challenge);
        }
        ws.send(JSON.stringify({ op: 1, d: identify }));
        return;
      }
      case 2: // Identified
        identified = true;
        setStatus('connected');
        console.log(`Connected to OBS at ${config.host}:${config.port}`);
        refresh();
        return;
      case 5:
        onObsEvent(String(d.eventType ?? ''), d.eventData ?? {});
        return;
      case 7: {
        const p = pending.get(d.requestId);
        if (!p) return;
        pending.delete(d.requestId);
        clearTimeout(p.timer);
        if (d.requestStatus?.result) p.resolve(d.responseData ?? {});
        else p.reject(new Error(d.requestStatus?.comment || `OBS refused ${d.requestType} (code ${d.requestStatus?.code}).`));
        return;
      }
    }
  };

  const ended = (code: number) => {
    if (socket !== ws) return;
    closeSocket();
    // 4009 = wrong password (obs-websocket's AuthenticationFailed).
    const why =
      closeReason ||
      (code === 4009 && owner.useLocalSettings
        ? 'OBS rejected the connection. Apply your WebSocket settings in OBS and click Connect to local OBS again.'
        : code === 4009
        ? 'Wrong OBS password. Copy it again from OBS: Tools > WebSocket Server Settings > Show Connect Info.'
        : identified
          ? 'OBS closed the connection (OBS was closed or its WebSocket server was turned off). Trying again…'
          : `Can't reach OBS at ${config.host}:${config.port}. Is OBS open, with Tools > WebSocket Server Settings > Enable WebSocket server ticked?`);
    if (!wanted()) setStatus('off');
    else setStatus('error', why);
    // A wrong or missing password won't fix itself: wait for a new one.
    if (code !== 4009 && !closeReason) scheduleRetry();
  };
  ws.onclose = (ev) => ended(ev.code);
  ws.onerror = () => {
    // onclose follows with the reason, except on Node 22 when OBS is closed: there the socket
    // stays "connecting" for good, and the app would never try again.
    if (ws.readyState === WebSocket.CONNECTING) ended(1006);
  };
}

function request(requestType: string, requestData?: Record<string, unknown>): Promise<any> {
  const ws = socket;
  if (!ws || status !== 'connected') return Promise.reject(new Error(notConnectedMessage()));
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`OBS didn't answer ${requestType} in time.`));
    }, REQUEST_TIMEOUT_MS);
    pending.set(requestId, { resolve, reject, timer });
    ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
  });
}

function notConnectedMessage(): string {
  if (!allowed()) return 'OBS scenes are switched off in this profile.';
  if (!config.enabled) return 'OBS is not connected. Connect it in the app: OBS in the sidebar.';
  return lastError || 'Still connecting to OBS.';
}

// ---------- what's in OBS ----------

/** Reads scenes, their sources, audio and output state again. */
let refreshing: Promise<void> | null = null;
let refreshAgain = false;
function refresh(): Promise<void> {
  // One read at a time; changes that arrive meanwhile get one more read afterwards.
  if (refreshing) {
    refreshAgain = true;
    return refreshing;
  }
  refreshing = readAll().finally(() => {
    refreshing = null;
    if (refreshAgain) {
      refreshAgain = false;
      refresh();
    }
  });
  return refreshing;
}

async function readAll() {
  try {
    const list = await request('GetSceneList');
    // OBS lists scenes bottom-first; show them the way the Scenes dock does.
    const names: string[] = (list.scenes ?? []).slice().sort((a: any, b: any) => b.sceneIndex - a.sceneIndex).map((s: any) => String(s.sceneName));
    current = String(list.currentProgramSceneName ?? '');
    preview = String(list.currentPreviewSceneName ?? '');
    scenes = await Promise.all(
      names.map(async (name) => {
        const items = await request('GetSceneItemList', { sceneName: name }).catch(() => ({ sceneItems: [] }));
        return {
          name,
          // Top of OBS's Sources list first.
          sources: (items.sceneItems ?? [])
            .slice()
            .sort((a: any, b: any) => b.sceneItemIndex - a.sceneItemIndex)
            .map((i: any) => ({
              id: Number(i.sceneItemId),
              name: String(i.sourceName),
              visible: Boolean(i.sceneItemEnabled),
              kind: String(i.inputKind ?? (i.isGroup ? 'group' : i.sourceType === 'OBS_SOURCE_TYPE_SCENE' ? 'scene' : '')),
            })),
        };
      }),
    );
    const inputs = await request('GetInputList');
    // text_gdiplus on Windows, text_ft2_source on Mac and Linux.
    textSources = (inputs.inputs ?? [])
      .filter((i: any) => /^text_/.test(String(i.unversionedInputKind ?? i.inputKind ?? '')))
      .map((i: any) => String(i.inputName));
    const withAudio = await Promise.all(
      (inputs.inputs ?? []).map(async (i: any) => {
        try {
          const m = await request('GetInputMute', { inputName: i.inputName });
          return { name: String(i.inputName), muted: Boolean(m.inputMuted) };
        } catch {
          return null; // no audio (images, text, video capture without sound)
        }
      }),
    );
    audio = withAudio.filter((a): a is ObsAudio => a !== null);
    streaming = Boolean((await request('GetStreamStatus').catch(() => ({}))).outputActive);
    recording = Boolean((await request('GetRecordStatus').catch(() => ({}))).outputActive);
    collection = String((await request('GetSceneCollectionList').catch(() => ({}))).currentSceneCollectionName ?? '');
    obsProfile = String((await request('GetProfileList').catch(() => ({}))).currentProfileName ?? '');
    publish();
  } catch (err) {
    if (status === 'connected') console.error('Could not read OBS:', (err as Error).message);
  }
}

function refreshSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refresh();
  }, REFRESH_DELAY_MS);
}

function onObsEvent(type: string, data: any) {
  switch (type) {
    case 'CurrentProgramSceneChanged':
      current = String(data.sceneName ?? '');
      return publish();
    case 'CurrentPreviewSceneChanged':
      preview = String(data.sceneName ?? '');
      return publish();
    case 'StudioModeStateChanged':
      if (!data.studioModeEnabled) preview = '';
      return refreshSoon();
    case 'SceneItemEnableStateChanged': {
      const src = scenes.find((s) => s.name === data.sceneName)?.sources.find((i) => i.id === data.sceneItemId);
      if (src) src.visible = Boolean(data.sceneItemEnabled);
      return publish();
    }
    case 'InputMuteStateChanged': {
      const a = audio.find((x) => x.name === data.inputName);
      if (a) a.muted = Boolean(data.inputMuted);
      return publish();
    }
    case 'StreamStateChanged':
      streaming = Boolean(data.outputActive);
      return publish();
    case 'RecordStateChanged':
      recording = Boolean(data.outputActive);
      return publish();
    case 'ExitStarted':
      return; // onclose follows
    case 'SceneCreated':
    case 'SceneRemoved':
    case 'SceneNameChanged':
    case 'SceneListChanged':
    case 'CurrentSceneCollectionChanged':
    case 'CurrentProfileChanged':
    case 'SceneItemCreated':
    case 'SceneItemRemoved':
    case 'SceneItemListReindexed':
    case 'InputCreated':
    case 'InputRemoved':
    case 'InputNameChanged':
      return refreshSoon();
  }
}

// ---------- finding things by name ----------

/** Exact name first (any case), then a single partial match, so "brb" finds "BRB Screen". */
function findName(names: string[], wantedName: unknown, what: string): string {
  const w = String(wantedName ?? '').trim().toLowerCase();
  if (!w) throw new Error(`Which ${what}?`);
  const exact = names.filter((n) => n.toLowerCase() === w);
  if (exact.length) return exact[0];
  const partial = names.filter((n) => n.toLowerCase().includes(w));
  if (partial.length === 1) return partial[0];
  const list = names.length ? names.map((n) => `"${n}"`).join(', ') : 'none';
  throw new Error(
    partial.length > 1
      ? `More than one ${what} matches "${wantedName}": ${partial.map((n) => `"${n}"`).join(', ')}.`
      : `No ${what} called "${wantedName}". There are: ${list}.`,
  );
}

function sceneFor(name: unknown): ObsScene {
  const n = name ? findName(scenes.map((s) => s.name), name, 'scene') : current;
  const scene = scenes.find((s) => s.name === n);
  if (!scene) throw new Error('OBS has no scene in use.');
  return scene;
}

// ---------- what the app can change ----------

function needConnected() {
  if (status !== 'connected') throw new Error(notConnectedMessage());
}

/** Switches the live (program) scene. In Studio Mode, `toPreview` puts it in Preview instead. */
export async function switchScene(name: unknown, toPreview = false): Promise<string> {
  needConnected();
  const scene = sceneFor(name).name;
  if (toPreview) {
    if (!preview) throw new Error('Studio Mode is off in OBS, so there is no preview.');
    await request('SetCurrentPreviewScene', { sceneName: scene });
    preview = scene;
  } else {
    await request('SetCurrentProgramScene', { sceneName: scene });
    current = scene;
  }
  publish();
  return scene;
}

/** Shows or hides a source in a scene (the scene in use when none is given). `visible` undefined flips it. */
export async function setSourceVisible(
  sourceName: unknown,
  visible: boolean | undefined,
  sceneName?: unknown,
): Promise<{ scene: string; source: string; visible: boolean }> {
  needConnected();
  const scene = sceneFor(sceneName || undefined);
  const source = findName(scene.sources.map((s) => s.name), sourceName, `source in "${scene.name}"`);
  const item = scene.sources.find((s) => s.name === source)!;
  const next = visible ?? !item.visible;
  await request('SetSceneItemEnabled', { sceneName: scene.name, sceneItemId: item.id, sceneItemEnabled: next });
  item.visible = next;
  publish();
  return { scene: scene.name, source, visible: next };
}

/**
 * Mutes or unmutes an audio source (mic, game, music). `muted` undefined flips it with
 * OBS's own ToggleInputMute, so a toggle is right even if the app's copy is a moment old.
 */
export async function setMute(inputName: unknown, muted?: boolean): Promise<{ input: string; muted: boolean }> {
  needConnected();
  const input = findName(audio.map((a) => a.name), inputName, 'audio source');
  let next: boolean;
  if (muted === undefined) {
    next = Boolean((await request('ToggleInputMute', { inputName: input })).inputMuted);
  } else {
    next = muted;
    await request('SetInputMute', { inputName: input, inputMuted: next });
  }
  const a = audio.find((x) => x.name === input);
  if (a) a.muted = next;
  publish();
  return { input, muted: next };
}

/** False while OBS is closed, and from the moment a profile with OBS switched off is chosen. */
export async function obsHealth() {
  if (status !== 'connected' || !allowed()) return null;
  const [stats,out] = await Promise.all([request('GetStats'),request('GetStreamStatus')]);
  return { fps:stats.activeFps, renderMs:stats.averageFrameRenderTime, renderLag:stats.renderSkippedFrames,
    encodeLag:stats.outputSkippedFrames, dropped:out.outputSkippedFrames, frames:out.outputTotalFrames,
    bytes:out.outputBytes, duration:out.outputDuration, congestion:out.outputCongestion, streaming:out.outputActive };
}

export const canWriteObs = () => status === 'connected' && allowed();

/**
 * Writes text in a text source. Only the text is sent, on top of the settings it has, so its
 * font, colour and place stay as the streamer made them. Any other kind of source is refused.
 */
export async function setSourceText(inputName: string, text: string): Promise<void> {
  needConnected();
  if (!textSources.includes(inputName)) throw new Error(`OBS has no text source called "${inputName}".`);
  await request('SetInputSettings', { inputName, inputSettings: { text }, overlay: true });
}

// ---------- settings ----------

async function saveConfig(next = config) {
  await mkdir(baseDir(), { recursive: true });
  await writeFile(configFile(), JSON.stringify(next, null, 2), 'utf8');
}

function cleanHost(h: unknown): string {
  const host = String(h ?? '').trim().replace(/^wss?:\/\//i, '').replace(/\/.*$/, '');
  // Strip a port typed into the address box (not for IPv6, which has colons of its own).
  const bare = /^[^:]+:\d+$/.test(host) ? host.split(':')[0] : host.replace(/^\[|\]$/g, '');
  if (!bare || bare.length > 253 || !/^[A-Za-z0-9.\-:]+$/.test(bare)) throw new Error('Type the address of the computer running OBS, e.g. 127.0.0.1.');
  return bare;
}

export async function connectLocalObs(): Promise<ObsState> {
  const next = { ...DEFAULT_CONFIG, enabled: true, useLocalSettings: true };
  await saveConfig(next);
  config = next;
  reconnect();
  return obsState();
}

/**
 * Saves the connection and (re)connects. `password`: a new one to save, '' to forget it,
 * undefined to keep the saved one.
 */
export async function connectObs(opts: { host?: unknown; port?: unknown; password?: unknown }): Promise<ObsState> {
  const port = opts.port === undefined || opts.port === '' ? config.port : Number(opts.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The port is a number from 1 to 65535 (OBS uses 4455).');
  config = { host: opts.host === undefined ? config.host : cleanHost(opts.host), port, enabled: true };
  if (typeof opts.password === 'string') {
    const pw = opts.password.trim();
    if (pw.length > 200) throw new Error('That password is too long.');
    if (pw) await saveSecret(SECRET_ACCOUNT, pw);
    else await deleteSecret(SECRET_ACCOUNT);
    password = pw || null;
  }
  await saveConfig();
  reconnect();
  return obsState();
}

export async function disconnectObs(): Promise<ObsState> {
  config = { ...config, enabled: false };
  await saveConfig();
  reconnect();
  return obsState();
}

function reconnect() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  closeSocket();
  if (wanted()) {
    setStatus('connecting');
    connect();
  } else {
    setStatus('off');
  }
}

/** Call when the profile changes: connects or lets go of OBS as the profile's switch says. */
export function obsProfileChanged() {
  if (wanted() ? !socket : socket || status !== 'off') reconnect();
}

export async function initObs(e: Emit, featureAllowed: () => boolean): Promise<void> {
  emit = e;
  allowed = featureAllowed;
  try {
    const raw = JSON.parse(await readFile(configFile(), 'utf8'));
    config = {
      useLocalSettings: raw.useLocalSettings === true,
      host: raw.useLocalSettings === true ? DEFAULT_CONFIG.host : typeof raw.host === 'string' && raw.host ? raw.host : DEFAULT_CONFIG.host,
      port: Number.isInteger(raw.port) ? raw.port : DEFAULT_CONFIG.port,
      enabled: Boolean(raw.enabled),
    };
  } catch {
    config = { ...DEFAULT_CONFIG };
  }
  password = await loadSecret(SECRET_ACCOUNT);
  if (wanted()) connect();
}
