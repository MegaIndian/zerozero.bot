// Viewer history: saves a viewer-count sample every 30 seconds while you are live,
// and answers "what was my average / rolling average over the last N minutes, hours,
// days, weeks or months". Samples live in the app-data folder (one small file per
// month), never in the project folder.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { locked } from './retention.ts';
import { VIEWER_POLL_MS, type Platform } from './types.ts';

/** One saved sample: [time in ms, Twitch viewers or null, YouTube viewers or null]. */
export type Sample = [number, number | null, number | null];
export type Series = 'total' | 'twitch' | 'youtube';

export const SAMPLE_MS = VIEWER_POLL_MS;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Bucket sizes the graph can use; the smallest that keeps the graph under MAX_POINTS wins. */
const BUCKETS = [SAMPLE_MS, MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 7 * DAY, 30 * DAY];
const MAX_POINTS = 300;
/** Longest span or rolling window accepted: 5 years. */
export const MAX_RANGE_MS = 5 * 365 * DAY;

const historyDir = () => join(dataDir(), 'viewer-history');
const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7); // UTC "YYYY-MM"
const fileFor = (key: string) => join(historyDir(), `${key}.jsonl`);

/** Saves one sample. Does nothing when neither platform is live. */
export async function recordSample(t: number, twitch: number | null, youtube: number | null): Promise<void> {
  if (twitch == null && youtube == null) return;
  await mkdir(historyDir(), { recursive: true });
  const line: Sample = [t, twitch, youtube];
  await locked(() => appendFile(fileFor(monthKey(t)), JSON.stringify(line) + '\n', 'utf8'));
}

function monthsBetween(from: number, to: number): string[] {
  const keys: string[] = [];
  const d = new Date(from);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  const end = monthKey(to);
  for (;;) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    keys.push(key);
    if (key >= end) break;
    if (++m === 12) { m = 0; y++; }
  }
  return keys;
}

/** Samples with from <= time <= to, oldest first. */
export async function loadSamples(from: number, to: number): Promise<Sample[]> {
  const out: Sample[] = [];
  for (const key of monthsBetween(from, to)) {
    let text: string;
    try {
      text = await readFile(fileFor(key), 'utf8');
    } catch {
      continue; // no stream that month
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const s = JSON.parse(line) as Sample;
        if (Array.isArray(s) && typeof s[0] === 'number' && s[0] >= from && s[0] <= to) out.push(s);
      } catch {
        /* a half-written line after a crash; skip it */
      }
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

function valueOf(s: Sample, series: Series): number | null {
  if (series === 'twitch') return s[1];
  if (series === 'youtube') return s[2];
  if (s[1] == null && s[2] == null) return null;
  return (s[1] ?? 0) + (s[2] ?? 0);
}

export function pickBucket(spanMs: number): number {
  return BUCKETS.find((b) => spanMs / b <= MAX_POINTS) ?? BUCKETS[BUCKETS.length - 1];
}

export interface Point {
  /** Start of the bucket (ms). */
  t: number;
  /** Average viewers in this bucket, null when you weren't live. */
  avg: number | null;
  /** Highest count in this bucket. */
  peak: number | null;
  /** Average of every live sample in the rolling window ending at the end of this bucket. */
  rolling: number | null;
}

export interface HistoryResult {
  from: number;
  to: number;
  spanMs: number;
  windowMs: number;
  bucketMs: number;
  sampleMs: number;
  series: Series;
  points: Point[];
  stats: {
    /** Average viewers over every live sample in the span. */
    avg: number | null;
    peak: number | null;
    /** Rolling average at the end of the span (i.e. right now for "last N"). */
    rollingNow: number | null;
    /** Time live in the span, from the sample count. */
    liveMs: number;
  };
}

/**
 * Pure maths, kept separate so it can be tested without files.
 * `samples` must be sorted and cover [from - windowMs, to].
 */
export function summarize(
  samples: Sample[],
  opts: { from: number; to: number; windowMs: number; bucketMs: number; series: Series },
): HistoryResult {
  const { from, to, windowMs, bucketMs, series } = opts;
  const vals: Array<[number, number]> = [];
  for (const s of samples) {
    const v = valueOf(s, series);
    if (v != null) vals.push([s[0], v]);
  }

  // Prefix sums make each rolling average O(1) after two moving pointers.
  const prefix = [0];
  for (const [, v] of vals) prefix.push(prefix[prefix.length - 1] + v);
  let lo = 0;
  let hi = 0;
  const rollingAt = (end: number): number | null => {
    while (hi < vals.length && vals[hi][0] <= end) hi++;
    while (lo < hi && vals[lo][0] <= end - windowMs) lo++;
    return hi > lo ? (prefix[hi] - prefix[lo]) / (hi - lo) : null;
  };

  const points: Point[] = [];
  const start = Math.floor(from / bucketMs) * bucketMs;
  let i = vals.findIndex(([t]) => t >= start);
  if (i < 0) i = vals.length;
  for (let b = start; b <= to; b += bucketMs) {
    const end = Math.min(b + bucketMs, to + 1);
    let sum = 0;
    let n = 0;
    let peak: number | null = null;
    while (i < vals.length && vals[i][0] < end) {
      const v = vals[i][1];
      if (vals[i][0] >= from) {
        sum += v;
        n++;
        peak = peak == null ? v : Math.max(peak, v);
      }
      i++;
    }
    points.push({ t: b, avg: n ? sum / n : null, peak, rolling: rollingAt(end - 1) });
  }

  const inSpan = vals.filter(([t]) => t >= from && t <= to);
  const total = inSpan.reduce((a, [, v]) => a + v, 0);
  lo = 0;
  hi = 0;
  return {
    from,
    to,
    spanMs: to - from,
    windowMs,
    bucketMs,
    sampleMs: SAMPLE_MS,
    series,
    points,
    stats: {
      avg: inSpan.length ? total / inSpan.length : null,
      peak: inSpan.length ? Math.max(...inSpan.map(([, v]) => v)) : null,
      rollingNow: rollingAt(to),
      liveMs: inSpan.length * SAMPLE_MS,
    },
  };
}

export async function viewerHistory(opts: {
  spanMs: number;
  windowMs: number;
  series: Series;
  to?: number;
}): Promise<HistoryResult> {
  const to = opts.to ?? Date.now();
  const from = to - opts.spanMs;
  const samples = await loadSamples(from - opts.windowMs, to);
  return summarize(samples, { from, to, windowMs: opts.windowMs, bucketMs: pickBucket(opts.spanMs), series: opts.series });
}

/** Saves the latest counts every SAMPLE_MS. Returns a stop function. */
export function startRecorder(latest: () => Partial<Record<Platform, number | null>> | null): () => void {
  const timer = setInterval(() => {
    const v = latest();
    if (!v) return; // switched off in this profile
    recordSample(Date.now(), v.twitch ?? null, v.youtube ?? null).catch((err) =>
      console.error('Could not save viewer history:', (err as Error).message),
    );
  }, SAMPLE_MS);
  return () => clearInterval(timer);
}
