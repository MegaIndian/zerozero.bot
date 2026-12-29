// Answers questions about your streams from the files the app saves on this computer:
// viewer counts (viewer-history.ts) and chat (chat-log.ts). Read-only: nothing here
// changes any file or touches Twitch or YouTube. Used by the local API, the MCP
// server and the Ask AI feature, so all three always give the same answers.
import { loadSamples, SAMPLE_MS, type Sample } from './viewer-history.ts';
import { loadChat, type LoggedMessage } from './chat-log.ts';
import type { Platform } from './types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A gap longer than this between viewer samples starts a new stream. */
const STREAM_GAP_MS = 10 * MINUTE;
/** Longest range any question may cover. */
const MAX_SPAN_MS = 5 * 365 * DAY;

export type SeriesName = 'total' | Platform;

export class StatsError extends Error {}

// ---------- time ----------

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "Sat, Dec 5, 2026, 9:30 PM" in this computer's time zone. */
export function fmt(t: number): string {
  return new Date(t).toLocaleString('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function fmtDuration(ms: number): string {
  const mins = Math.round(ms / MINUTE);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const localMidnight = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const UNITS: Record<string, number> = { m: MINUTE, min: MINUTE, h: HOUR, d: DAY, w: 7 * DAY };

/**
 * Reads a time the way people (and AI models) write it:
 * "now", "today", "yesterday", "this hour", "this week", "this month",
 * "-90m", "2h ago", "7d", "2026-12-04" (local midnight), "2026-12-04T21:00" (local),
 * or a full ISO time with offset.
 */
export function parseTime(input: unknown, now = Date.now()): number {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  const s = String(input ?? '').trim().toLowerCase();
  if (!s || s === 'now') return now;
  if (s === 'today') return localMidnight(now);
  if (s === 'yesterday') return localMidnight(localMidnight(now) - 1);
  if (s === 'this hour') {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    return d.getTime();
  }
  if (s === 'this week') {
    const d = new Date(localMidnight(now));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
    return d.getTime();
  }
  if (s === 'this month') {
    const d = new Date(localMidnight(now));
    d.setDate(1);
    return d.getTime();
  }
  const rel = s.match(/^-?\s*(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?)(?:\s+ago)?$/);
  if (rel) {
    const unit = UNITS[rel[2][0] === 'm' ? 'm' : rel[2][0]];
    return now - Number(rel[1]) * unit;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }
  const t = Date.parse(String(input).trim());
  if (Number.isFinite(t)) return t;
  throw new StatsError(
    `Could not read the time "${input}". Use an ISO time like 2026-12-05T21:00, a date like 2026-12-05, ` +
      `or words like now, today, yesterday, this hour, this week, 2h ago.`,
  );
}

function range(from: unknown, to: unknown, defaultSpan: number, now = Date.now()) {
  const end = to === undefined || to === null || to === '' ? now : parseTime(to, now);
  const start = from === undefined || from === null || from === '' ? end - defaultSpan : parseTime(from, now);
  if (start > end) throw new StatsError('"from" is after "to".');
  if (end - start > MAX_SPAN_MS) throw new StatsError('That range is too long (5 years at most).');
  return { from: start, to: end };
}

const period = (from: number, to: number) => ({ from: fmt(from), to: fmt(to), timeZone: timeZone() });

// ---------- viewers ----------

function value(s: Sample, series: SeriesName): number | null {
  if (series === 'twitch') return s[1];
  if (series === 'youtube') return s[2];
  if (s[1] == null && s[2] == null) return null;
  return (s[1] ?? 0) + (s[2] ?? 0);
}

const round = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

function counts(s: Sample) {
  return { twitch: s[1], youtube: s[2], total: value(s, 'total') };
}

/** Live counts right now. The running app plugs in its live numbers; otherwise the newest saved sample. */
let liveSource: (() => { twitch: number | null; youtube: number | null }) | null = null;
export function setLiveSource(fn: typeof liveSource) {
  liveSource = fn;
}

export async function liveNow() {
  const now = Date.now();
  if (liveSource) {
    const v = liveSource();
    const live = v.twitch != null || v.youtube != null;
    return {
      now: fmt(now),
      timeZone: timeZone(),
      live,
      viewers: live ? { twitch: v.twitch, youtube: v.youtube, total: (v.twitch ?? 0) + (v.youtube ?? 0) } : null,
      source: 'the running app',
    };
  }
  const recent = await loadSamples(now - 3 * SAMPLE_MS, now);
  const last = recent.at(-1);
  return {
    now: fmt(now),
    timeZone: timeZone(),
    live: Boolean(last),
    viewers: last ? counts(last) : null,
    source: last ? `saved sample from ${fmt(last[0])}` : 'no recent samples (the app may not be running)',
  };
}

/** Viewer counts at one moment, e.g. "how many viewers did I have at 9 PM?" */
export async function viewersAt(time: unknown) {
  const now = Date.now();
  const t = parseTime(time, now);
  const near = await loadSamples(t - 6 * HOUR, t + 6 * HOUR);
  let best: Sample | undefined;
  for (const s of near) if (!best || Math.abs(s[0] - t) < Math.abs(best[0] - t)) best = s;
  const base = { askedFor: fmt(t), timeZone: timeZone() };
  if (best && Math.abs(best[0] - t) <= 2 * SAMPLE_MS) {
    return { ...base, live: true, sampleTime: fmt(best[0]), viewers: counts(best) };
  }
  const before = near.filter((s) => s[0] < t).at(-1);
  const after = near.find((s) => s[0] > t);
  return {
    ...base,
    live: false,
    note: 'Not live (or the app was not running) at that time.',
    nearestBefore: before ? { time: fmt(before[0]), viewers: counts(before) } : null,
    nearestAfter: after ? { time: fmt(after[0]), viewers: counts(after) } : null,
  };
}

type Bucket = '5m' | '15m' | 'hour' | 'day';
const BUCKET_MS: Record<Bucket, number> = { '5m': 5 * MINUTE, '15m': 15 * MINUTE, hour: HOUR, day: DAY };

function bucketStart(t: number, bucket: Bucket): number {
  if (bucket === 'day') return localMidnight(t);
  // Align to the local clock (works for half-hour time zones too).
  const off = -new Date(t).getTimezoneOffset() * MINUTE;
  const size = BUCKET_MS[bucket];
  return Math.floor((t + off) / size) * size - off;
}

function autoBucket(span: number): Bucket {
  if (span <= 6 * HOUR) return '15m';
  if (span <= 3 * DAY) return 'hour';
  return 'day';
}

/** Average, peak and lowest viewers over a time range, with a per-hour (or other) breakdown. */
export async function viewerStats(opts: { from?: unknown; to?: unknown; platform?: unknown; bucket?: unknown }) {
  const { from, to } = range(opts.from, opts.to, DAY);
  const series: SeriesName = opts.platform === 'twitch' || opts.platform === 'youtube' ? opts.platform : 'total';
  const bucket: Bucket =
    typeof opts.bucket === 'string' && opts.bucket in BUCKET_MS ? (opts.bucket as Bucket) : autoBucket(to - from);
  const samples = await loadSamples(from, to);
  const vals: Array<[number, number]> = [];
  for (const s of samples) {
    const v = value(s, series);
    if (v != null) vals.push([s[0], v]);
  }
  if (!vals.length) {
    return { period: period(from, to), series, live: false, note: 'No viewer data in this range (not live, or the app was not running).' };
  }
  let peak = vals[0];
  let low = vals[0];
  let sum = 0;
  for (const v of vals) {
    sum += v[1];
    if (v[1] > peak[1]) peak = v;
    if (v[1] < low[1]) low = v;
  }
  const groups = new Map<number, number[]>();
  for (const [t, v] of vals) {
    const k = bucketStart(t, bucket);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(v);
  }
  const breakdown = [...groups.entries()].slice(-72).map(([t, g]) => ({
    start: fmt(t),
    avg: round(g.reduce((a, b) => a + b, 0) / g.length),
    peak: Math.max(...g),
  }));
  return {
    period: period(from, to),
    series,
    live: true,
    average: round(sum / vals.length),
    peak: { viewers: peak[1], at: fmt(peak[0]) },
    lowestWhileLive: { viewers: low[1], at: fmt(low[0]) },
    timeLive: fmtDuration(vals.length * SAMPLE_MS),
    bucket,
    breakdown,
    breakdownNote: groups.size > 72 ? `Showing the last 72 of ${groups.size} ${bucket} buckets.` : undefined,
  };
}

// ---------- streams ----------

export interface Session {
  start: number;
  end: number;
  samples: Sample[];
}

/** Splits saved viewer samples into streams (a gap over 10 minutes starts a new one). */
export function sessions(samples: Sample[]): Session[] {
  const out: Session[] = [];
  for (const s of samples) {
    const cur = out.at(-1);
    if (cur && s[0] - cur.end <= STREAM_GAP_MS) {
      cur.samples.push(s);
      cur.end = s[0];
    } else {
      out.push({ start: s[0], end: s[0], samples: [s] });
    }
  }
  for (const s of out) s.end += SAMPLE_MS;
  return out;
}

function seriesSummary(samples: Sample[], series: SeriesName) {
  const vals = samples.map((s) => value(s, series)).filter((v): v is number => v != null);
  if (!vals.length) return null;
  return { average: round(vals.reduce((a, b) => a + b, 0) / vals.length), peak: Math.max(...vals) };
}

function chatSummary(chat: LoggedMessage[]) {
  const chatters = new Set(chat.map((m) => `${m.p}:${m.u.toLowerCase()}`));
  return { messages: chat.length, uniqueChatters: chatters.size };
}

function inWindow(chat: LoggedMessage[], from: number, to: number) {
  return chat.filter((m) => m.t >= from && m.t <= to);
}

/** Your streams (found from the saved viewer counts), newest first. */
export async function listStreams(opts: { from?: unknown; to?: unknown; limit?: unknown }) {
  const { from, to } = range(opts.from, opts.to, 30 * DAY);
  const limit = Math.min(Math.max(Number(opts.limit) || 10, 1), 50);
  const found = sessions(await loadSamples(from, to)).reverse().slice(0, limit);
  const chat = found.length ? await loadChat(found.at(-1)!.start, found[0].end) : [];
  return {
    period: period(from, to),
    count: found.length,
    streams: found.map((s) => {
      const peakSample = s.samples.reduce((a, b) => ((value(b, 'total') ?? 0) > (value(a, 'total') ?? 0) ? b : a));
      return {
        started: fmt(s.start),
        ended: fmt(s.end),
        length: fmtDuration(s.end - s.start),
        total: { ...seriesSummary(s.samples, 'total'), peakAt: fmt(peakSample[0]) },
        twitch: seriesSummary(s.samples, 'twitch'),
        youtube: seriesSummary(s.samples, 'youtube'),
        chat: chatSummary(inWindow(chat, s.start, s.end)),
      };
    }),
    note: found.length ? undefined : 'No streams found in this range.',
  };
}

// ---------- chat ----------

/** Message counts, top chatters, Super Chats / bits / subs for a time range. */
export async function chatStats(opts: { from?: unknown; to?: unknown; platform?: unknown; top?: unknown }) {
  const { from, to } = range(opts.from, opts.to, DAY);
  const top = Math.min(Math.max(Number(opts.top) || 10, 1), 50);
  let chat = await loadChat(from, to);
  if (['twitch','youtube','kick','tiktok'].includes(String(opts.platform))) chat = chat.filter((m) => m.p === opts.platform);
  const byUser = new Map<string, { user: string; platform: Platform; messages: number }>();
  for (const m of chat) {
    const k = `${m.p}:${m.u.toLowerCase()}`;
    const e = byUser.get(k) ?? { user: m.u, platform: m.p, messages: 0 };
    e.messages++;
    byUser.set(k, e);
  }
  // Busiest 5 minutes.
  let best = { t: 0, n: 0 };
  let lo = 0;
  for (let hi = 0; hi < chat.length; hi++) {
    while (chat[hi].t - chat[lo].t > 5 * MINUTE) lo++;
    if (hi - lo + 1 > best.n) best = { t: chat[lo].t, n: hi - lo + 1 };
  }
  const highlights = chat.filter((m) => m.h);
  return {
    period: period(from, to),
    messages: chat.length,
    byPlatform: {
      twitch: chat.filter((m) => m.p === 'twitch').length,
      youtube: chat.filter((m) => m.p === 'youtube').length,
      kick: chat.filter((m) => m.p === 'kick').length,
      tiktok: chat.filter((m) => m.p === 'tiktok').length,
    },
    uniqueChatters: byUser.size,
    topChatters: [...byUser.values()].sort((a, b) => b.messages - a.messages).slice(0, top),
    busiest5Minutes: best.n ? { from: fmt(best.t), messages: best.n } : null,
    highlights: {
      count: highlights.length,
      latest: highlights.slice(-20).map((m) => ({ time: fmt(m.t), platform: m.p, user: m.u, amount: m.a, text: m.m })),
    },
  };
}

const cleanUser = (u: unknown) => String(u ?? '').trim().replace(/^@/, '').toLowerCase();

/** Finds chat messages by words and/or by who sent them, newest first. */
export async function searchChat(opts: { query?: unknown; user?: unknown; from?: unknown; to?: unknown; limit?: unknown }) {
  const { from, to } = range(opts.from, opts.to, 7 * DAY);
  const limit = Math.min(Math.max(Number(opts.limit) || 25, 1), 200);
  const q = String(opts.query ?? '').trim().toLowerCase();
  const user = cleanUser(opts.user);
  if (!q && !user) throw new StatsError('Give words to search for, a user, or both.');
  const hits = (await loadChat(from, to)).filter(
    (m) => (!q || m.m.toLowerCase().includes(q)) && (!user || m.u.toLowerCase() === user),
  );
  return {
    period: period(from, to),
    matches: hits.length,
    shown: Math.min(hits.length, limit),
    messages: hits
      .slice(-limit)
      .reverse()
      .map((m) => ({ time: fmt(m.t), platform: m.p, user: m.u, text: m.m, ...(m.a ? { amount: m.a } : {}) })),
  };
}

/** One viewer's history in chat: first and last seen, message count, streams they chatted in. */
export async function viewerActivity(opts: { user?: unknown; from?: unknown; to?: unknown }) {
  const user = cleanUser(opts.user);
  if (!user) throw new StatsError('Say which viewer.');
  const { from, to } = range(opts.from, opts.to, 365 * DAY);
  const mine = (await loadChat(from, to)).filter((m) => m.u.toLowerCase() === user);
  if (!mine.length) return { period: period(from, to), user, messages: 0, note: 'No messages from this viewer in this range.' };
  const streams = sessions(await loadSamples(from, to));
  const attended = streams.filter((s) => mine.some((m) => m.t >= s.start && m.t <= s.end)).length;
  return {
    period: period(from, to),
    user: mine[0].u,
    platforms: [...new Set(mine.map((m) => m.p))],
    messages: mine.length,
    firstSeen: fmt(mine[0].t),
    lastSeen: fmt(mine.at(-1)!.t),
    streamsChattedIn: attended,
    streamsInRange: streams.length,
    supportMessages: mine.filter((m) => m.h).map((m) => ({ time: fmt(m.t), amount: m.a, text: m.m })).slice(-10),
    recentMessages: mine.slice(-5).map((m) => ({ time: fmt(m.t), text: m.m })),
  };
}
