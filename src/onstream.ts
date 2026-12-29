// On-stream graphics: text boxes ("Viewers: {viewers}", "Last sub: {last_sub}") and alerts
// (a sub, gift, raid, bits, Super Chat or membership pops up with a sound). All of it shows
// in one OBS Browser Source: http://127.0.0.1:4777/stage.html (1920x1080, transparent).
// Saved in the app-data folder (onstream.json). The Ask AI builder and the On stream window
// both change them through the functions here.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { profileDataDir } from './settings.ts';
import { activeProfile } from './profiles.ts';
import { loadSamples } from './viewer-history.ts';
import { loadChat } from './chat-log.ts';
import { screenName } from './banned-words.ts';
import type { ChatMessage, Platform, StreamEventType } from './types.ts';

export const POSITIONS = [
  'top-left', 'top-center', 'top-right',
  'middle-left', 'center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
] as const;
export type Position = (typeof POSITIONS)[number];
export const BACKGROUNDS = ['none', 'dark', 'light', 'accent'] as const;
export const SOUNDS = ['none', 'chime', 'bell', 'pop', 'fanfare'] as const;
export const ANIMATIONS = ['pop', 'slide', 'fade'] as const;
export const EVENT_TYPES: StreamEventType[] = ['sub', 'resub', 'gift', 'bits', 'raid', 'superchat', 'member'];
export const LIMITS = { nameMax: 40, textMax: 300, messageMax: 200, minFont: 12, maxFont: 160, maxDuration: 30, maxItems: 50 };

/** Words in {braces} that text boxes fill in live. */
export const PLACEHOLDERS: Record<string, string> = {
  viewers: 'live viewers, Twitch + YouTube',
  twitch_viewers: 'live viewers on Twitch',
  youtube_viewers: 'live viewers on YouTube',
  peak_today: 'highest total viewers today',
  messages_today: 'chat messages today',
  chatters_today: 'different chatters today',
  last_chatter: 'who chatted last',
  last_sub: 'latest sub or resub',
  last_gift: 'latest sub gifter',
  last_bits: 'latest cheer, e.g. "viewer_01 (100 bits)"',
  last_raid: 'latest raider',
  last_superchat: 'latest Super Chat, e.g. "viewer_01 ($5.00)"',
  last_member: 'latest new member',
  time: 'the current time',
};

export interface TextBox {
  id: string;
  name: string;
  /** What it shows; can use the {placeholders}. */
  text: string;
  position: Position;
  fontSize: number;
  color: string;
  background: (typeof BACKGROUNDS)[number];
  enabled: boolean;
}

export interface Alert {
  id: string;
  name: string;
  event: StreamEventType;
  /** Only for at least this many bits / gifted subs / raiders / months, or this Super Chat value. Bigger tiers win. */
  minAmount: number;
  /** What it says; {user}, {amount}, {message}, {platform}. */
  message: string;
  durationSeconds: number;
  sound: (typeof SOUNDS)[number];
  animation: (typeof ANIMATIONS)[number];
  color: string;
  /** A short emoji shown above the text, e.g. "🎉". */
  emoji: string;
  platforms: Platform[];
  enabled: boolean;
}

let textBoxes: TextBox[] = [];
let alerts: Alert[] = [];
const file = () => join(profileDataDir(), 'onstream.json');

// ---------- checking input ----------

const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i;
const pickFrom = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const int = (v: unknown, min: number, max: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d;
};
const color = (v: unknown, d: string) => (COLOR.test(String(v ?? '').trim()) ? String(v).trim() : d);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function cleanTextBox(raw: any, existing?: TextBox): TextBox {
  const text = String(raw?.text ?? '').trim();
  if (!text) throw new Error('Write what the text box should show.');
  if (text.length > LIMITS.textMax) throw new Error(`The text is too long (${LIMITS.textMax} characters max).`);
  const name = (String(raw?.name ?? '').trim() || text.replace(/[{}]/g, '').slice(0, 24)).slice(0, LIMITS.nameMax);
  if (textBoxes.some((t) => t.id !== existing?.id && sameName(t.name, name))) throw new Error(`There is already a text box called "${name}".`);
  return {
    id: existing?.id ?? randomUUID(),
    name,
    text,
    position: pickFrom(POSITIONS, raw?.position, 'top-right'),
    fontSize: int(raw?.fontSize, LIMITS.minFont, LIMITS.maxFont, 36),
    color: color(raw?.color, '#ffffff'),
    background: pickFrom(BACKGROUNDS, raw?.background, 'dark'),
    enabled: raw?.enabled !== false,
  };
}

export function cleanAlert(raw: any, existing?: Alert): Alert {
  const event = pickFrom(EVENT_TYPES, raw?.event, '' as StreamEventType);
  if (!event) throw new Error(`Pick what the alert is for: ${EVENT_TYPES.join(', ')}.`);
  const message = String(raw?.message ?? '').trim();
  if (!message) throw new Error('Write what the alert should say.');
  if (message.length > LIMITS.messageMax) throw new Error(`The alert text is too long (${LIMITS.messageMax} characters max).`);
  const name = (String(raw?.name ?? '').trim() || `${event} alert`).slice(0, LIMITS.nameMax);
  if (alerts.some((a) => a.id !== existing?.id && sameName(a.name, name))) throw new Error(`There is already an alert called "${name}".`);
  const platforms = (Array.isArray(raw?.platforms) ? raw.platforms : ['twitch', 'youtube']).filter(
    (p: string): p is Platform => p === 'twitch' || p === 'youtube',
  );
  return {
    id: existing?.id ?? randomUUID(),
    name,
    event,
    minAmount: Math.max(0, Number(raw?.minAmount) || 0),
    message,
    durationSeconds: int(raw?.durationSeconds, 2, LIMITS.maxDuration, 6),
    sound: pickFrom(SOUNDS, raw?.sound, 'chime'),
    animation: pickFrom(ANIMATIONS, raw?.animation, 'pop'),
    color: color(raw?.color, '#a970ff'),
    emoji: [...String(raw?.emoji ?? '🎉').trim()].slice(0, 4).join(''),
    platforms: platforms.length ? platforms : ['twitch', 'youtube'],
    enabled: raw?.enabled !== false,
  };
}

// ---------- saving ----------

async function load() {
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    const tb: TextBox[] = [];
    const al: Alert[] = [];
    textBoxes = tb;
    alerts = al;
    for (const t of raw?.textBoxes ?? []) try { tb.push(cleanTextBox(t, t)); } catch { /* skip a broken one */ }
    for (const a of raw?.alerts ?? []) try { al.push(cleanAlert(a, a)); } catch { /* skip a broken one */ }
  } catch {
    textBoxes = [];
    alerts = [];
  }
}

/** Loads the text boxes and alerts of the profile in use (after a profile switch). */
export async function reloadOnStream() {
  paused = false;
  broadcast({type:'clear-alerts'});
  await load();
  broadcast(stageSetup());
}

async function save() {
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify({ version: 1, textBoxes, alerts }, null, 2), 'utf8');
  broadcast(stageSetup());
}

export const listTextBoxes = () => textBoxes;
export const listAlerts = () => alerts;

export async function upsertTextBox(raw: any): Promise<TextBox> {
  const existing = raw?.id ? textBoxes.find((t) => t.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That text box was deleted.');
  if (!existing && textBoxes.length >= LIMITS.maxItems) throw new Error(`That's the most text boxes (${LIMITS.maxItems}).`);
  const t = cleanTextBox(raw, existing);
  textBoxes = existing ? textBoxes.map((x) => (x.id === t.id ? t : x)) : [...textBoxes, t];
  await save();
  return t;
}

export async function deleteTextBox(id: string): Promise<void> {
  textBoxes = textBoxes.filter((t) => t.id !== id);
  await save();
}

export async function upsertAlert(raw: any): Promise<Alert> {
  const existing = raw?.id ? alerts.find((a) => a.id === raw.id) : undefined;
  if (raw?.id && !existing) throw new Error('That alert was deleted.');
  if (!existing && alerts.length >= LIMITS.maxItems) throw new Error(`That's the most alerts (${LIMITS.maxItems}).`);
  const a = cleanAlert(raw, existing);
  alerts = existing ? alerts.map((x) => (x.id === a.id ? a : x)) : [...alerts, a];
  await save();
  return a;
}

export async function deleteAlert(id: string): Promise<void> {
  alerts = alerts.filter((a) => a.id !== id);
  await save();
}

// ---------- live values for {placeholders} ----------

const values: Record<string, string> = {};
/** More values from other parts of the app (counters.ts). Asked for each time and never kept in `values`,
 *  which outlives a profile switch: the old profile's numbers would stay on stream. */
let extraValues: () => Record<string, string> = () => ({});
export const setExtraValues = (current: typeof extraValues) => { extraValues = current; };
/** Who is in {last_sub} and friends. Kept as they are and checked against the banned words each time they are
 *  sent: they also come back from saved chat, which keeps the original names. */
const people: Record<string, { user: string; show: (name: string) => string }> = {};
const valuesEvent = () => ({
  type: 'values',
  values: { ...values, ...Object.fromEntries(Object.entries(people).map(([k, p]) => [k, p.show(screenName(p.user))])), ...extraValues() },
});
/** Sends the values to the stage pages now, e.g. when a counter changed. */
export const pushValues = () => broadcast(valuesEvent());
let todayStart = 0;
const chattersToday = new Set<string>();
let liveCounts: () => { twitch: number | null; youtube: number | null } = () => ({ twitch: null, youtube: null });

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function setViewerValues() {
  const { twitch, youtube } = liveCounts();
  const live = twitch != null || youtube != null;
  values.viewers = live ? String((twitch ?? 0) + (youtube ?? 0)) : '0';
  values.twitch_viewers = String(twitch ?? 0);
  values.youtube_viewers = String(youtube ?? 0);
  const total = (twitch ?? 0) + (youtube ?? 0);
  if (live && total > Number(values.peak_today ?? 0)) values.peak_today = String(total);
}

async function resetDay() {
  todayStart = startOfToday();
  chattersToday.clear();
  values.messages_today = '0';
  values.chatters_today = '0';
  values.peak_today = '0';
  try {
    const chat = (await loadChat(todayStart, Date.now())).filter((m) => !m.e); // sub/bits notices aren't chat
    for (const m of chat) chattersToday.add(`${m.p}:${m.u.toLowerCase()}`);
    values.messages_today = String(chat.length);
    values.chatters_today = String(chattersToday.size);
    if (chat.length) people.last_chatter = { user: chat.at(-1)!.u, show: (name) => name };
    let peak = 0;
    for (const s of await loadSamples(todayStart, Date.now())) peak = Math.max(peak, (s[1] ?? 0) + (s[2] ?? 0));
    values.peak_today = String(peak);
  } catch {
    /* start from zero */
  }
}

let pushTimer: NodeJS.Timeout | undefined;
function pushValuesSoon() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    pushValues();
  }, 500);
}

const LAST_KEY: Record<StreamEventType, string> = {
  sub: 'last_sub', resub: 'last_sub', gift: 'last_gift', bits: 'last_bits', raid: 'last_raid', superchat: 'last_superchat', member: 'last_member',
};

const lastText = (user: string, type: StreamEventType, amountText?: string, n?: number) =>
  amountText ? `${user} (${amountText})` : type === 'gift' && n ? `${user} (${n} gifted)` : user;

const setLast = (user: string, type: StreamEventType, amountText?: string, n?: number) =>
  void (people[LAST_KEY[type]] = { user, show: (name) => lastText(name, type, amountText, n) });

/** "Last sub", "last raid" and friends from the past week of saved chat, so a restart doesn't blank them. */
async function loadLastEvents() {
  try {
    for (const m of await loadChat(Date.now() - 7 * 86_400_000, Date.now())) {
      if (m.e) setLast(m.u, m.e, m.a, m.n);
    }
  } catch {
    /* nothing saved yet */
  }
}

// ---------- alerts ----------

/** The alert for this event: the enabled one with the highest minimum the amount reaches. */
export function matchAlert(type: StreamEventType, amount: number | undefined, platform: Platform): Alert | undefined {
  return alerts
    .filter((a) => a.enabled && a.event === type && a.platforms.includes(platform) && (amount ?? 0) >= a.minAmount)
    .sort((a, b) => b.minAmount - a.minAmount)[0];
}

function fillAlert(a: Alert, ctx: { user: string; amount?: string; message: string; platform: Platform }) {
  return a.message.replace(/\{(\w+)\}/g, (whole, key: string) => {
    switch (key.toLowerCase()) {
      case 'user': return ctx.user;
      case 'amount': return ctx.amount ?? '';
      case 'message': return ctx.message;
      case 'platform': return ctx.platform === 'twitch' ? 'Twitch' : 'YouTube';
      default: return whole;
    }
  });
}

function show(a: Alert, text: string) {
  broadcast({
    type: 'alert',
    id: randomUUID(),
    time: Date.now(),
    text,
    emoji: a.emoji,
    color: a.color,
    sound: a.sound,
    animation: a.animation,
    durationSeconds: a.durationSeconds,
  });
}

/** Called for every chat message: updates the live values and plays a matching alert. */
export function onChatForStage(msg: ChatMessage) {
  if (msg.time >= todayStart + 86_400_000) void resetDay();
  const text = msg.parts.map((p) => (p.type === 'text' ? p.text : p.alt)).join('');
  if (!msg.event) {
    people.last_chatter = { user: msg.user, show: (name) => name };
    chattersToday.add(`${msg.platform}:${msg.user.toLowerCase()}`);
    values.messages_today = String(Number(values.messages_today ?? 0) + 1);
    values.chatters_today = String(chattersToday.size);
    pushValuesSoon();
    return;
  }
  const { type, amount } = msg.event;
  setLast(msg.user, type, msg.amount, amount);
  pushValuesSoon();
  const a = matchAlert(type, amount, msg.platform);
  if (!a) return;
  const amountText = msg.amount ?? (amount != null ? String(amount) : '');
  // For subs and gifts the first part is Twitch's own "X subscribed…" line; {message} is what the viewer wrote.
  const said = msg.parts.slice(1).map((p) => (p.type === 'text' ? p.text : p.alt)).join('').replace(/^\s*—\s*/, '');
  show(a, fillAlert(a, { user: msg.user, amount: amountText, message: msg.platform === 'youtube' ? text : said, platform: msg.platform }));
}

const SAMPLE_AMOUNT: Record<StreamEventType, number> = { sub: 1, resub: 6, gift: 5, bits: 100, raid: 25, superchat: 5, member: 1 };

/** Plays an alert on stream with made-up details, to see how it looks. */
export function testAlert(id: string): Alert {
  const a = alerts.find((x) => x.id === id);
  if (!a) throw new Error('That alert was deleted.');
  const n = Math.max(a.minAmount, SAMPLE_AMOUNT[a.event]);
  const amount = a.event === 'bits' ? `${n} bits` : a.event === 'superchat' ? `$${n.toFixed(2)}` : String(n);
  show(a, fillAlert(a, { user: 'viewer_01', amount, message: 'This is a test alert!', platform: a.platforms[0] }));
  return a;
}

// ---------- the stage page's event stream ----------

const clients = new Set<ServerResponse>();
let paused = false;
function stageSetup() {
  return { type:'setup', profile:activeProfile().id, paused, textBoxes, alerts };
}
export const alertsPaused = () => paused;
export function controlAlerts(operation:string) {
  if (!['pause','resume','clear'].includes(operation)) throw new Error('Unknown alert control.');
  if (operation !== 'clear') paused = operation === 'pause';
  if (operation !== 'resume') broadcast({type:'clear-alerts'});
  broadcast({type:'alert-status',paused});
}

function broadcast(event: object) {
  if (paused && 'type' in event && (event.type === 'alert' || event.type === 'sound')) return;
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

// Other parts of the app put things on stage too (the MIC MUTED box, obs-stage.ts):
// they send updates with stageBroadcast and give the current state to new pages here.
const stageStates: (() => object)[] = [];
export const stageBroadcast = (event: object) => broadcast(event);
export function addStageState(current: () => object) {
  stageStates.push(current);
}

export async function initOnStream(counts: typeof liveCounts) {
  liveCounts = counts;
  await load();
  await resetDay();
  await loadLastEvents();
  // Anything with no value yet shows a dash on stream rather than {last_sub}.
  for (const k of Object.keys(PLACEHOLDERS)) if (k !== 'time') values[k] ??= '—';
  setViewerValues();
  // Viewer counts change every 30 s; refresh the boxes a little more often than that.
  setInterval(() => {
    if (Date.now() >= todayStart + 86_400_000) void resetDay();
    setViewerValues();
    pushValues();
  }, 10_000).unref();
}

/** Returns true when it handled the request. */
export async function handleOnStreamRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  h: { allowedChange: boolean; readBody: () => Promise<string>; sendJson: (res: ServerResponse, status: number, body: unknown) => void },
): Promise<boolean> {
  const path = url.pathname;
  if (path === '/onstream-events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    setViewerValues();
    res.write(`data: ${JSON.stringify(stageSetup())}\n\n`);
    res.write(`data: ${JSON.stringify(valuesEvent())}\n\n`);
    for (const current of stageStates) res.write(`data: ${JSON.stringify(current())}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return true;
  }
  if (path === '/api/onstream' && req.method === 'GET') {
    h.sendJson(res, 200, { profile:activeProfile().id, paused, textBoxes, alerts, placeholders: PLACEHOLDERS, positions: POSITIONS, sounds: SOUNDS, events: EVENT_TYPES });
    return true;
  }
  if (!path.startsWith('/api/onstream/')) return false;
  if (!h.allowedChange) {
    h.sendJson(res, 403, { error: 'Not allowed.' });
    return true;
  }
  const body = JSON.parse((await h.readBody()) || '{}');
  try {
    if (body.profile !== undefined && body.profile !== activeProfile().id) throw new Error('The active profile changed. Reopen the editor.');
    switch (path) {
      case '/api/onstream/text/save':
        h.sendJson(res, 200, { textBox: await upsertTextBox(body) });
        return true;
      case '/api/onstream/text/delete':
        await deleteTextBox(String(body.id));
        h.sendJson(res, 200, { ok: true });
        return true;
      case '/api/onstream/alert/save':
        h.sendJson(res, 200, { alert: await upsertAlert(body) });
        return true;
      case '/api/onstream/alert/delete':
        await deleteAlert(String(body.id));
        h.sendJson(res, 200, { ok: true });
        return true;
      case '/api/onstream/alert/test':
        h.sendJson(res, 200, { alert: testAlert(String(body.id)) });
        return true;
    }
  } catch (err) {
    h.sendJson(res, 400, { error: (err as Error).message });
    return true;
  }
  h.sendJson(res, 404, { error: 'Unknown request.' });
  return true;
}
