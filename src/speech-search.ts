import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';
import { locked } from './retention.ts';
import { transcriptCutoff, type SavedLine } from './voice.ts';
import { speechSource } from './speech-source.ts';

type Platform = 'twitch' | 'youtube';
type Range = { platform: Platform; channel: string; start: number; end: number };
const DAY = 86_400_000;
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function instant(s: string) {
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === s ? ms : NaN;
}

// Only completed, explicitly reviewed intervals. Viewer counts, OBS and a running
// microphone cannot establish that the public heard a particular sentence.
export function approvedRanges(text: string): Range[] {
  if (typeof text !== 'string' || text.length > 8192) throw new Error('Use up to 64 public time ranges.');
  const rows = text.trim() ? text.trim().split(/\r?\n/) : [];
  if (rows.length > 64) throw new Error('Use up to 64 public time ranges.');
  return rows.map((row, i) => {
    const [platform, channel, a, b, extra] = row.trim().split(/\s+/);
    const start = instant(a);
    const end = instant(b);
    if ((platform !== 'twitch' && platform !== 'youtube') || !/^@?[\w.-]{1,80}$/.test(channel ?? '') ||
        extra || !(start > 0 && start < end && end <= Date.now() && end - start <= DAY)) {
      throw new Error('Check public range ' + (i + 1) + '. Use the example format in UTC, up to 24 hours ending in the past.');
    }
    return { platform, channel, start, end };
  });
}

const ignored = new Set('a an and are about at be did do does earlier ever for from have has he how i in is it last me mention mentioned my of on or our previously said say says she stream streamer streams talk talked talking tell that the their they this to was we were what when where which who why with you your speech transcript discuss discussed'.split(' '));
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export function speechQuestion(q: string) {
  if (/^(?:speech|transcript)\s*:/i.test(q)) return true;
  // Keep questions about chatters and requests to build commands on the usual path.
  return /\b(?:you|i|we|he|she|they|streamer)\s+(?:ever\s+|previously\s+)?(?:say|said|mention(?:ed)?|talk(?:ed|ing)? about|discuss(?:ed)?)\b/i.test(q)
    || /\b(?:was|were)\s+(?:mentioned|discussed|talked about)\b/i.test(q);
}
type Hit = { t: number; text: string; score: number };

function approved(line: SavedLine, ranges: Range[], profile: string) {
  if (!line || !Number.isSafeInteger(line.t) || typeof line.m !== 'string' || line.m.length > 1000 || 'r' in line) return false;
  // Legacy rows only had t and m. Leave room at the end for finalization.
  const legacy = Object.keys(line).every(k => k === 't' || k === 'm');
  const end = legacy ? line.t + 30_000 : line.end;
  if (typeof end !== 'number' || !Number.isSafeInteger(end) || end < line.t) return false;
  return ranges.some(r => line.t >= r.start && end < r.end &&
    (legacy || (line.source?.profile === profile && line.source[r.platform] === r.channel)));
}

export async function searchSpeech(q: string, text: string, platform?: Platform): Promise<Hit[]> {
  const terms = new Set(words(q).filter(w => !ignored.has(w)).slice(0, 16));
  if (!terms.size) return [];
  const source = speechSource();
  const ranges = approvedRanges(text).filter(r => (!platform || platform === r.platform) && source[r.platform] === r.channel);
  const days = new Set(ranges.flatMap(r => [date(r.start), date(r.end)]));
  const hits: Hit[] = [];
  let budget = 8 * 1024 * 1024;
  let rows = 40_000;
  for (const day of [...days].sort().reverse().slice(0, 64)) {
    if (!rows || !budget) break;
    const data = await locked(async () => {
      const file = await open(join(dataDir(), 'transcript', day + '.jsonl'), 'r').catch(() => null);
      if (!file) return '';
      try {
        const size = (await file.stat()).size;
        if (!size || size > budget) return '';
        budget -= size;
        const buf = Buffer.alloc(size);
        const { bytesRead } = await file.read(buf);
        return buf.toString('utf8', 0, bytesRead);
      } finally {
        await file.close();
      }
    });
    for (const row of data.split('\n', rows)) {
      rows--;
      if (!row || row.length > 8192) continue;
      let line: SavedLine;
      try { line = JSON.parse(row); } catch { continue; }
      if (!approved(line, ranges, source.profile) || date(line.t) !== day || line.t < transcriptCutoff()) continue;
      const tokens = new Set(words(line.m));
      let score = 0;
      for (const term of terms) if (tokens.has(term)) score++;
      if (!score) continue;
      hits.push({ t: line.t, text: line.m.replace(/\s+/g, ' ').trim(), score });
      hits.sort((a, b) => b.score - a.score || b.t - a.t);
      if (hits.length > 8) hits.pop();
    }
  }
  return hits.filter(hit => hit.t >= transcriptCutoff());
}
