// History: look back at any past stream or day, months or years later. Everything
// here is read from the files the app already keeps on this computer (viewer counts,
// chat, activity, titles); nothing is uploaded. Read-only: deleting is in retention.ts.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { loadSamples, SAMPLE_MS, type Sample } from './viewer-history.ts';
import { loadChat, type LoggedMessage } from './chat-log.ts';
import { loadActivity, summarize, type Activity } from './activity.ts';
import { loadTitles, type TitleEntry } from './stream-info-log.ts';
import { sessions } from './stats.ts';
import { currentRetention, cutoffFor } from './retention.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Most chat lines sent to the window for one range. */
export const CHAT_LIMIT = 50_000;
const MAX_POINTS = 400;

const total = (s: Sample) => (s[1] == null && s[2] == null ? null : (s[1] ?? 0) + (s[2] ?? 0));
const localDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function viewerSummary(samples: Sample[]) {
  const out: Record<'total' | 'twitch' | 'youtube', { average: number; peak: number; peakAt: number } | null> = {
    total: null,
    twitch: null,
    youtube: null,
  };
  for (const key of ['total', 'twitch', 'youtube'] as const) {
    let sum = 0;
    let n = 0;
    let peak = -1;
    let peakAt = 0;
    for (const s of samples) {
      const v = key === 'total' ? total(s) : key === 'twitch' ? s[1] : s[2];
      if (v == null) continue;
      sum += v;
      n++;
      if (v > peak) { peak = v; peakAt = s[0]; }
    }
    if (n) out[key] = { average: Math.round((sum / n) * 10) / 10, peak, peakAt };
  }
  return out;
}

/** The whole streams that were on between from and to, also the part before or after (one that ran past midnight). */
async function streamsDuring(from: number, to: number) {
  return sessions(await loadSamples(from - 2 * DAY, to + 2 * DAY)).filter((s) => s.end > from && s.start <= to);
}

/** Title / category showing at each stream, from the saved title lines. */
function titlesFor(titles: TitleEntry[], start: number, end: number) {
  const seen = new Map<string, TitleEntry>();
  const before = titles.filter((e) => e.t <= start).at(-1);
  // The line just before the start counts only if it is from the same stream (within 6 h).
  if (before && start - before.t < 6 * 3_600_000) seen.set(`${before.title}|${before.category ?? ''}`, before);
  for (const e of titles) if (e.t > start && e.t <= end) seen.set(`${e.title}|${e.category ?? ''}`, e);
  return [...seen.values()].map((e) => ({ title: e.title, category: e.category, since: e.t }));
}

// ---------- chat counts without parsing every message ----------

/** Message counts per local day between from and to (reads only each line's time). */
async function chatCountsByDay(from: number, to: number): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const dir = join(dataDir(), 'chat-history');
  for (let d = Math.floor(from / DAY) * DAY; d <= to; d += DAY) {
    let text: string;
    try {
      text = await readFile(join(dir, `${new Date(d).toISOString().slice(0, 10)}.jsonl`), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      // Lines start with {"t":1733...,
      const t = line.startsWith('{"t":') ? parseInt(line.slice(5), 10) : NaN;
      if (!Number.isFinite(t) || t < from || t > to) continue;
      const k = localDay(t);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  return counts;
}

// ---------- month view ----------

/** One month (local time): which days had a stream, chat or activity, and every stream in it. */
export async function historyMonth(year: number, month: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 3000) {
    throw new Error('Pick a month.');
  }
  const from = new Date(year, month - 1, 1).getTime();
  const to = new Date(year, month, 1).getTime() - 1;
  const whole = await streamsDuring(from, to);
  const first = Math.min(from, whole[0]?.start ?? from);
  const last = Math.max(to, whole.at(-1)?.end ?? to);
  const [samples, chatByDay, activity, titles] = await Promise.all([
    loadSamples(from, to),
    chatCountsByDay(from, to),
    loadActivity(first, last),
    loadTitles(first, last),
  ]);

  const days = new Map<string, { date: string; liveMs: number; peak: number; messages: number; activity: number; subs: number }>();
  const day = (k: string) => {
    let d = days.get(k);
    if (!d) days.set(k, (d = { date: k, liveMs: 0, peak: 0, messages: 0, activity: 0, subs: 0 }));
    return d;
  };
  for (const s of samples) {
    const d = day(localDay(s[0]));
    d.liveMs += SAMPLE_MS;
    d.peak = Math.max(d.peak, total(s) ?? 0);
  }
  for (const [k, n] of chatByDay) day(k).messages = n;
  for (const a of activity) {
    if (a.time < from || a.time > to) continue; // the rest of a stream that ran past the month
    const d = day(localDay(a.time));
    d.activity++;
    if (['sub', 'resub', 'gift-bomb'].includes(a.kind) || (a.kind === 'gift' && !a.fromBomb)) d.subs += a.kind === 'gift-bomb' ? a.count ?? 1 : 1;
  }

  const streams = whole.map((s) => {
    const acts = activity.filter((a) => a.time >= s.start && a.time <= s.end);
    return {
      start: s.start,
      end: s.end,
      viewers: viewerSummary(s.samples),
      titles: titlesFor(titles, s.start, s.end),
      activity: summarize(acts),
      messages: 0,
    };
  });
  // Message counts per stream need the real times; only load chat for stream windows.
  if (streams.length) {
    const chat = await loadChat(streams[0].start, streams.at(-1)!.end);
    let i = 0;
    for (const s of streams) {
      while (i < chat.length && chat[i].t < s.start) i++;
      let n = 0;
      let j = i;
      while (j < chat.length && chat[j].t <= s.end) { n++; j++; }
      s.messages = n;
    }
  }

  return {
    year,
    month,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    streams: streams.reverse(),
  };
}

// ---------- one stream or day ----------

/** Everything saved between from and to: viewer graph, chat, activity, titles. */
export async function historyRange(from: number, to: number) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new Error('Pick a start and end.');
  if (to - from > 400 * DAY) throw new Error('Pick a range of a year or less.');
  const [samples, chat, activity, titles, whole] = await Promise.all([
    loadSamples(from, to),
    loadChat(from, to),
    loadActivity(from, to),
    loadTitles(from, to),
    streamsDuring(from, to),
  ]);

  // Graph points: average per bucket, small enough to draw.
  const span = to - from;
  const bucket = Math.max(SAMPLE_MS, Math.ceil(span / MAX_POINTS / MINUTE) * MINUTE);
  const groups = new Map<number, Sample[]>();
  for (const s of samples) {
    const k = from + Math.floor((s[0] - from) / bucket) * bucket;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(s);
  }
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };
  const points = [...groups.entries()].map(([t, g]) => ({
    t,
    total: avg(g.map(total)),
    twitch: avg(g.map((s) => s[1])),
    youtube: avg(g.map((s) => s[2])),
  }));

  // Chat summary.
  const byUser = new Map<string, { user: string; platform: string; messages: number }>();
  for (const m of chat) {
    const k = `${m.p}:${m.u.toLowerCase()}`;
    const e = byUser.get(k) ?? { user: m.u, platform: m.p, messages: 0 };
    e.messages++;
    byUser.set(k, e);
  }

  const streams = whole.map((s) => ({ start: s.start, end: s.end }));
  return {
    from,
    to,
    bucketMs: bucket,
    liveMs: samples.length * SAMPLE_MS,
    viewers: viewerSummary(samples),
    points,
    streams,
    titles: titlesFor(titles, from, to),
    chat: {
      messages: chat.length,
      uniqueChatters: byUser.size,
      topChatters: [...byUser.values()].sort((a, b) => b.messages - a.messages).slice(0, 15),
      list: chat.slice(-CHAT_LIMIT),
      cut: Math.max(0, chat.length - CHAT_LIMIT),
    },
    activity: { summary: summarize(activity), items: activity },
  };
}

// ---------- spreadsheet export ----------

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // A cell starting with = + - @ would run as a formula in Excel / Sheets. Excel set to some
  // languages also starts a new cell at each ";", so the start of every part counts.
  const safe = typeof v === 'number' ? s : s.replace(/^(?=\s*[=+\-@＝＋－＠])|(?<=[;\t\r\n])(?=[\s"]*([=＝]|[+\-@＋－＠][\p{L}\p{N}(]))/gu, "'");
  return /[",;\t\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const iso = (t: number) => new Date(t).toLocaleString('sv-SE').replace(' ', 'T'); // local "2026-12-05T21:30:00"

export type ExportKind = 'chat' | 'activity' | 'viewers';

export async function historyCsv(kind: ExportKind, from: number, to: number): Promise<string> {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new Error('Pick a start and end.');
  if (to - from > 400 * DAY) throw new Error('Pick a range of a year or less.');
  if (kind === 'chat') {
    const chat: LoggedMessage[] = await loadChat(from, to);
    return csv([
      ['time', 'platform', 'user', 'message', 'badges', 'amount', 'event'],
      ...chat.map((m) => [iso(m.t), m.p, m.u, m.m, (m.b ?? []).join(' '), m.a ?? '', m.e ?? '']),
    ]);
  }
  if (kind === 'activity') {
    const items: Activity[] = (await loadActivity(from, to)).reverse();
    return csv([
      ['time', 'platform', 'what', 'user', 'recipient', 'tier', 'months', 'count', 'amount', 'moderator', 'reason', 'duration_seconds', 'message', 'anonymous'],
      ...items.map((a) => [
        iso(a.time), a.platform, a.kind, a.user, a.recipient, a.tier, a.months, a.count, a.amount,
        a.moderator, a.reason, a.duration, a.message, a.anonymous ? 'yes' : '',
      ]),
    ]);
  }
  const samples = await loadSamples(from, to);
  return csv([['time', 'twitch', 'youtube', 'total'], ...samples.map((s) => [iso(s[0]), s[1], s[2], total(s)])]);
}

// ---------- what is saved ----------

const FOLDERS = [
  ['viewer-history', 'Viewer counts'],
  ['chat-history', 'Chat'],
  ['activity', 'Subs, gifts, follows, bans'],
  ['stream-info', 'Titles and categories'],
] as const;

/** Where the history lives, how big it is, and how far back it goes. */
export async function historyInfo() {
  const folders = [];
  let oldest: string | null = null;
  for (const [name, label] of FOLDERS) {
    let files: string[] = [];
    try {
      files = (await readdir(join(dataDir(), name))).filter((f) => f.endsWith('.jsonl')).sort();
    } catch {
      /* nothing saved yet */
    }
    let bytes = 0;
    for (const f of files) bytes += (await stat(join(dataDir(), name, f)).catch(() => ({ size: 0 }))).size;
    const first = files[0]?.replace('.jsonl', '') ?? null;
    if (first && (!oldest || first < oldest)) oldest = first;
    folders.push({ name, label, files: files.length, bytes, since: first });
  }
  return { folder: dataDir(), folders, oldest, keep: currentRetention(), cutoff: cutoffFor(currentRetention()) };
}
