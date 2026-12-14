// Stream titles and categories over time, so History can show what each past stream
// was ("Elden Ring · boss rush night"). Checked every 5 minutes while Twitch is live and
// you are signed in to Twitch; a line is saved only when something changed. Saved in
// the app-data folder (one small file per month), never uploaded anywhere.
// YouTube titles are not polled: each check would spend the shared YouTube quota.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { locked } from './retention.ts';
import { helix, signedInUser } from './twitch-auth.ts';
import type { Platform } from './types.ts';

export interface TitleEntry {
  /** time (ms) */
  t: number;
  p: Platform;
  title: string;
  category?: string;
}

const CHECK_MS = 5 * 60_000;
const infoDir = () => join(dataDir(), 'stream-info');
const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);
const fileFor = (key: string) => join(infoDir(), `${key}.jsonl`);

export async function saveTitle(e: TitleEntry): Promise<void> {
  await mkdir(infoDir(), { recursive: true });
  await locked(() => appendFile(fileFor(monthKey(e.t)), JSON.stringify(e) + '\n', 'utf8'));
}

/** Title lines with from <= time <= to, oldest first, plus the last one before `from` (what was showing then). */
export async function loadTitles(from: number, to: number): Promise<TitleEntry[]> {
  const out: TitleEntry[] = [];
  const d = new Date(from);
  // One month back too, so a stream that started before `from` keeps its title.
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth() - 1;
  if (m < 0) { m = 11; y--; }
  const end = monthKey(to);
  for (;;) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    try {
      for (const line of (await readFile(fileFor(key), 'utf8')).split('\n')) {
        if (!line) continue;
        try {
          const e = JSON.parse(line) as TitleEntry;
          if (typeof e.t === 'number' && e.t <= to) out.push(e);
        } catch {
          /* half-written line after a crash */
        }
      }
    } catch {
      /* no file that month */
    }
    if (key >= end) break;
    if (++m === 12) { m = 0; y++; }
  }
  out.sort((a, b) => a.t - b.t);
  const before = out.filter((e) => e.t < from).at(-1);
  return [...(before ? [before] : []), ...out.filter((e) => e.t >= from)];
}

/** Starts the 5-minute check. `isLive` says whether Twitch currently has a viewer count. */
export function startTitleRecorder(isLive: () => boolean): () => void {
  let last = '';
  let wasLive = false;
  const check = async () => {
    const live = isLive();
    if (!live) {
      wasLive = false;
      return;
    }
    const user = signedInUser();
    if (!user) return;
    try {
      const d = await helix('GET', `/channels?broadcaster_id=${user.userId}`);
      const c = d.data?.[0];
      if (!c) return;
      const entry: TitleEntry = { t: Date.now(), p: 'twitch', title: String(c.title ?? '') };
      if (c.game_name) entry.category = String(c.game_name);
      const key = `${entry.title}|${entry.category ?? ''}`;
      // Save on any change, and once at the start of every stream.
      if (key !== last || !wasLive) await saveTitle(entry);
      last = key;
      wasLive = true;
    } catch (err) {
      console.error('Could not save the stream title:', (err as Error).message);
    }
  };
  const first = setTimeout(check, 60_000);
  const timer = setInterval(check, CHECK_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
