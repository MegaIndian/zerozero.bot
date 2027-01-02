// How long saved history is kept: 1 day, 1 week, 1 month, 1 year or forever (the
// default). Applies to viewer counts, chat, activity and stream titles in the
// app-data folder. Older lines are deleted for good on start, every hour, and right
// after the setting changes. Recent chat indexes follow the same deletion rules.
import { readdir, readFile, rename, unlink, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { whenFree } from './counters.ts';
import { dataDir } from './settings.ts';

export type Keep = '1d' | '1w' | '1m' | '1y' | 'forever';
export const KEEP_OPTIONS: Keep[] = ['1d', '1w', '1m', '1y', 'forever'];

// ---------- one lock for every history write ----------
// Appends and prune rewrites go through this so a rewrite never drops a line that
// was being added at the same moment.
let transcriptChanges = 0;
export const transcriptRevision = () => transcriptChanges;
export function invalidateTranscript() { transcriptChanges++; }

let lock: Promise<unknown> = Promise.resolve();
export function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
}

// Open indexes can outlive a profile switch while their last write finishes.
// Weak references let a closed profile release its chat metadata.
type RecentIndex = { forget: (matches: (time: number) => boolean) => void };
const indexes = new Set<WeakRef<RecentIndex>>();
export function registerRecent(index: RecentIndex) {
  for (const ref of indexes) if (!ref.deref()) indexes.delete(ref);
  indexes.add(new WeakRef(index));
}

// Derived references are not additional chat messages in previews or totals.
async function pruneRecent(matches: (time: number) => boolean) {
  return locked(async () => {
    for (const ref of indexes) ref.deref()?.forget(matches);
    const root = dataDir();
    const profiles = join(root, 'profiles');
    let stuck = 0;
    const dirs = [root];
    try {
      for (const entry of await readdir(profiles, { withFileTypes: true })) {
        if (entry.isDirectory()) dirs.push(join(profiles, entry.name));
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') stuck++;
    }
    for (const dir of dirs) {
      const file = join(dir, 'recent-chat.json');
      const tmp = file + '.tmp';
      try {
        await unlink(tmp).catch(err => { if (err.code !== 'ENOENT') throw err; });
        const rows = JSON.parse(await whenFree(() => readFile(file, 'utf8')));
        if (!Array.isArray(rows)) throw new Error('Invalid recent chat index');
        const kept = rows.filter(row => !Number.isFinite(row?.t) || !matches(row.t));
        if (kept.length === rows.length) continue;
        await writeFile(tmp, JSON.stringify(kept), { mode: 0o600, flag: 'wx' });
        await whenFree(() => rename(tmp, file));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') stuck++;
        await unlink(tmp).catch(() => {});
      }
    }
    return stuck;
  });
}

// ---------- setting ----------
const settingsFile = () => join(dataDir(), 'history-settings.json');
let keep: Keep = 'forever';

export async function loadRetention(): Promise<Keep> {
  try {
    const raw = JSON.parse(await readFile(settingsFile(), 'utf8'));
    if (KEEP_OPTIONS.includes(raw.keep)) keep = raw.keep;
  } catch {
    /* not set: keep forever */
  }
  return keep;
}

export const currentRetention = () => keep;

/** The same day and time some months earlier; the last day of that month when it is shorter (Mar 31 -> Feb 28, not Mar 3). */
function monthsBack(d: Date, months: number): number {
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}

/** Oldest time still kept, or null for forever. */
export function cutoffFor(k: Keep, now = Date.now()): number | null {
  const d = new Date(now);
  switch (k) {
    case '1d': return now - 86_400_000;
    case '1w': return now - 7 * 86_400_000;
    case '1m': return monthsBack(d, 1);
    case '1y': return monthsBack(d, 12);
    default: return null;
  }
}

// ---------- the four folders ----------
const FOLDERS: { name: string; time: (row: any) => unknown }[] = [
  { name: 'viewer-history', time: (r) => (Array.isArray(r) ? r[0] : undefined) }, // [t, twitch, youtube]
  { name: 'chat-history', time: (r) => r?.t },
  { name: 'chat-presence', time: (r) => r?.t },
  { name: 'activity', time: (r) => r?.time },
  { name: 'stream-info', time: (r) => r?.t },
];

// What the streamer said (voice.ts) has its own "keep" time, but clearing a stream or day clears it too.
const ALL_FOLDERS = [...FOLDERS, { name: 'transcript', time: (r: any) => r?.t }];

/** UTC start and end of a file from its name: "2026-12-05.jsonl" (a day) or "2026-12.jsonl" (a month). */
function fileSpan(file: string): [number, number] | null {
  const m = file.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?\.jsonl$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (m[3]) {
    const start = Date.UTC(y, mo, Number(m[3]));
    return [start, start + 86_400_000];
  }
  return [Date.UTC(y, mo, 1), Date.UTC(y, mo + 1, 1)];
}

interface Plan {
  folder: (typeof FOLDERS)[number];
  file: string;
  /** 'all' deletes the file; 'some' rewrites it without the old lines. */
  action: 'all' | 'some';
}

function plan(files: string[], folder: (typeof FOLDERS)[number], cutoff: number): Plan[] {
  const out: Plan[] = [];
  for (const file of files) {
    const span = fileSpan(file);
    if (!span) continue;
    if (span[1] <= cutoff) out.push({ folder, file, action: 'all' });
    else if (span[0] < cutoff) out.push({ folder, file, action: 'some' });
  }
  return out;
}

const keepLine = (line: string, folder: (typeof FOLDERS)[number], cutoff: number) => {
  try {
    const t = folder.time(JSON.parse(line));
    return typeof t === 'number' && t >= cutoff;
  } catch {
    return false; // a half-written line from a crash
  }
};

async function listFiles(name: string): Promise<string[]> {
  try {
    return (await readdir(join(dataDir(), name))).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return [];
  }
}

/** Replaces a file with fewer lines, or deletes it when none are left. Throws when it is still there. */
export async function replaceLines(path: string, kept: string[]): Promise<void> {
  if (!kept.length) {
    await whenFree(() => unlink(path)).catch((err) => {
      if (err.code !== 'ENOENT') throw err;
    });
    return;
  }
  const tmp = `${path}.tmp`;
  try {
    await writeFile(tmp, kept.join('\n') + '\n', 'utf8');
    await whenFree(() => rename(tmp, path));
  } catch (err) {
    await unlink(tmp).catch(() => {}); // a half-done copy would keep the lines you deleted
    throw err;
  }
}

/** Copies a crash left behind: they hold lines that may have been deleted since. */
async function removeLeftovers(): Promise<void> {
  for (const { name } of ALL_FOLDERS) {
    const files = await readdir(join(dataDir(), name)).catch(() => [] as string[]);
    for (const f of files) if (f.endsWith('.jsonl.tmp')) await unlink(join(dataDir(), name, f)).catch(() => {});
  }
}

/** What a setting would delete right now: messages, samples, events and bytes. */
export async function previewPrune(k: Keep) {
  const cutoff = cutoffFor(k);
  const out = { cutoff, bytes: 0, lines: 0, byFolder: {} as Record<string, number> };
  if (cutoff == null) return out;
  for (const folder of FOLDERS) {
    let n = 0;
    for (const p of plan(await listFiles(folder.name), folder, cutoff)) {
      const path = join(dataDir(), folder.name, p.file);
      let text = '';
      try {
        text = await readFile(path, 'utf8');
      } catch {
        continue;
      }
      for (const line of text.split('\n')) {
        if (!line || keepLine(line, folder, cutoff)) continue;
        n++;
        out.bytes += Buffer.byteLength(line) + 1;
      }
    }
    out.byFolder[folder.name] = n;
    out.lines += n;
  }
  return out;
}

/** Deletes everything older than the current setting. Returns lines removed. */
export async function prune(now = Date.now()): Promise<number> {
  const cutoff = cutoffFor(keep, now);
  if (cutoff == null) return 0;
  let removed = 0;
  let stuck = 0;
  for (const folder of FOLDERS) {
    for (const p of plan(await listFiles(folder.name), folder, cutoff)) {
      const path = join(dataDir(), folder.name, p.file);
      removed += await locked(async () => {
        let text: string;
        try {
          text = await whenFree(() => readFile(path, 'utf8'));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
          throw err;
        }
        const lines = text.split('\n').filter(Boolean);
        const kept = p.action === 'all' ? [] : lines.filter((l) => keepLine(l, folder, cutoff));
        if (kept.length !== lines.length || !lines.length) await replaceLines(path, kept);
        return lines.length - kept.length;
      }).catch(() => {
        stuck++; // in use by another program: carry on with the other files
        return 0;
      });
    }
  }
  stuck += await pruneRecent(t => t < cutoff);
  if (removed) console.log(`History: deleted ${removed.toLocaleString()} saved lines older than the "keep" setting.`);
  if (stuck) throw new Error(`The setting is saved, but ${stuck} old history file${stuck === 1 ? ' is' : 's are'} in use by another program. The app tries again every hour.`);
  return removed;
}

export async function setRetention(k: Keep): Promise<{ keep: Keep; removed: number }> {
  if (!KEEP_OPTIONS.includes(k)) throw new Error('Pick 1 day, 1 week, 1 month, 1 year or forever.');
  await mkdir(dataDir(), { recursive: true });
  await writeFile(settingsFile(), JSON.stringify({ keep: k }, null, 2), 'utf8');
  keep = k;
  return { keep, removed: await prune() };
}

// ---------- clear one stream or day ----------

/**
 * Deletes (or, with dryRun, counts) every saved line from `from` to `to`
 * (both included): viewer counts, chat, activity and title changes.
 */
export async function removeRange(from: number, to: number, dryRun = false) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new Error('Pick a start and end.');
  if (to - from > 2 * 86_400_000) throw new Error('Clear one stream or one day at a time.');
  const out = { from, to, bytes: 0, lines: 0, byFolder: {} as Record<string, number> };
  let stuck = 0;
  const inRange = (line: string, folder: (typeof FOLDERS)[number]) => {
    try {
      const t = folder.time(JSON.parse(line));
      return typeof t === 'number' && t >= from && t <= to;
    } catch {
      return false; // leave lines it cannot read alone
    }
  };
  for (const folder of ALL_FOLDERS) {
    let n = 0;
    for (const file of await listFiles(folder.name)) {
      const span = fileSpan(file);
      if (!span || span[1] <= from || span[0] > to) continue;
      const path = join(dataDir(), folder.name, file);
      n += await locked(async () => {
        let text: string;
        try {
          text = await whenFree(() => readFile(path, 'utf8'));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
          throw err;
        }
        const lines = text.split('\n').filter(Boolean);
        const gone = lines.filter((l) => inRange(l, folder));
        if (!gone.length) return 0;
        if (!dryRun && folder.name === 'transcript') invalidateTranscript();
        if (!dryRun) await replaceLines(path, lines.filter((l) => !inRange(l, folder)));
        for (const l of gone) out.bytes += Buffer.byteLength(l) + 1;
        return gone.length;
      }).catch(() => {
        stuck++;
        return 0;
      });
    }
    out.byFolder[folder.name] = n;
    out.lines += n;
  }
  if (!dryRun) stuck += await pruneRecent(t => t >= from && t <= to);
  if (!dryRun && out.lines) console.log(`History: cleared ${out.lines.toLocaleString()} saved lines (one stream or day).`);
  if (stuck) throw new Error(`Not everything was deleted: ${stuck} file${stuck === 1 ? ' is' : 's are'} in use by another program. Try again in a moment.`);
  return out;
}

/** Loads the setting, prunes once, then every hour. */
export async function startRetention(): Promise<() => void> {
  await loadRetention();
  await locked(removeLeftovers);
  prune().catch((err) => console.error('Could not tidy old history:', (err as Error).message));
  const timer = setInterval(
    () => prune().catch((err) => console.error('Could not tidy old history:', (err as Error).message)),
    3_600_000,
  );
  return () => clearInterval(timer);
}

