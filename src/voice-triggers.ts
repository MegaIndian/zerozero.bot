// Only finalized microphone sentences enter this matcher. Nothing here reads chat.
import { isNoise, words } from './voice-core.ts';
import type { VoiceLine } from './voice.ts';

export interface WordList { id: string; name: string; entries: string[] }
export interface Trigger {
  id: string; name: string; enabled: boolean; once: boolean; group: string;
  kind: 'phrase' | 'list' | 'frequency' | 'challenge';
  phrase: string; list: string; count: number; seconds: number; cooldown: number;
}
export interface Challenge {
  pool: string; start: number; max: number; minutes: number;
  mode: 'frequent' | 'random' | 'manual';
}
export interface ListeningPlan {
  lists: WordList[]; exclude: string[]; triggers: Trigger[]; challenge: Challenge;
}

export const normalize = (s: string) => words(s).join(' ');
export function numberIn(n: unknown, min: number, max: number) {
  if (!Number.isInteger(n) || Number(n) < min || Number(n) > max) throw new Error(`Enter a whole number from ${min} to ${max}.`);
  return Number(n);
}
export function entries(raw: unknown, single = false): string[] {
  if (!Array.isArray(raw) || raw.length > 500) throw new Error('Use up to 500 entries.');
  return [...new Set(raw.map(s => {
    if (typeof s !== 'string' || !normalize(s) || s.length > 100 || (single && words(s).length !== 1))
      throw new Error(single ? 'Exclude individual words.' : 'Use words or phrases up to 100 characters.');
    return normalize(s);
  }))];
}

export class Listener {
  plan: ListeningPlan;
  private excluded: Set<string>;
  private seen = new Set<string>();
  private counts = new Map<string, number>();
  private windows = new Map<string, number[]>();
  private last = new Map<string, number>();
  private pool: string[];
  active: string[] = [];
  next = 0;
  violation = '';
  until = 0;
  constructor(plan: ListeningPlan) {
    this.plan = plan;
    this.excluded = new Set(plan.exclude);
    this.pool = this.list(plan.challenge.pool).filter(w => !isNoise(w) && !w.includes(' ') && !this.excluded.has(w));
  }
  private list(id: string) { return this.plan.lists.find(l => l.id === id)?.entries ?? []; }
  get blind() { return this.active.length > 0; }
  get spent() { return this.plan.triggers.filter(t => t.once && this.last.has(t.id)).length; }
  rearm() {
    this.last.clear();
    this.windows.clear();
    this.violation = '';
    this.until = 0;
  }
  start(now: number) {
    const c = this.plan.challenge;
    if (this.pool.length < c.start) throw new Error('Add enough different, eligible single words to the starting list.');
    this.active = [];
    this.counts.clear();
    this.rearm();
    for (let i = 0; i < c.start; i++) this.add('random');
    this.schedule(now);
  }
  private schedule(now: number) {
    const c = this.plan.challenge;
    this.next = c.mode === 'manual' ? 0 : now + c.minutes * 60000;
  }
  add(mode: 'random' | 'frequent' | 'word', word = '') {
    if (mode === 'word' && word.length > 100) return false;
    const options = mode === 'random' ? this.pool.filter(w => !this.active.includes(w)) :
      [...this.counts.keys()].filter(w => !this.active.includes(w));
    const candidate = mode === 'word' ? normalize(word) : mode === 'random' ?
      options[Math.floor(Math.random() * options.length)] :
      options.sort((a, b) => this.counts.get(b)! - this.counts.get(a)!)[0];
    if (!candidate || isNoise(candidate) || candidate.includes(' ') || this.excluded.has(candidate) || this.active.includes(candidate)) return false;
    if (this.active.length >= this.plan.challenge.max) this.active.shift();
    this.active.push(candidate);
    this.counts.delete(candidate);
    return true;
  }
  tick(now: number) {
    const { mode } = this.plan.challenge;
    if (!this.next || now < this.next || mode === 'manual') return;
    const added = this.add(mode);
    this.counts.clear();
    this.schedule(now);
    return added;
  }
  hear(line: VoiceLine, now: number, accept: (t: Trigger) => boolean = () => true): Trigger[] {
    if (this.seen.has(line.sentence)) return [];
    // A partial overlapping TTS taints its final revision too.
    if (line.tts || line.stage === 'final') {
      this.seen.add(line.sentence);
      if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value!);
    }
    if (line.tts || line.stage !== 'final') return [];
    const tokens = words(line.text);
    const said = ' ' + tokens.join(' ') + ' ';
    const exact = (s: string) => said.includes(' ' + s + ' ') && !s.split(' ').some(w => this.excluded.has(w));
    const hit = tokens.find(w => this.active.includes(w));
    if (hit) {
      this.violation = hit;
      this.until = now + 5000;
    }
    if (this.blind) for (const w of tokens) {
      if (!isNoise(w) && !this.excluded.has(w) && !this.active.includes(w) && w.length <= 100 && (this.counts.size < 10000 || this.counts.has(w)))
        this.counts.set(w, (this.counts.get(w) ?? 0) + 1);
    }
    return this.plan.triggers.filter(t => {
      if (!t.enabled || (t.once && this.last.has(t.id)) || now - (this.last.get(t.id) ?? -Infinity) < t.cooldown * 1000) return false;
      if (t.kind === 'challenge' && !hit) return false;
      if (t.kind === 'phrase' && !exact(t.phrase)) return false;
      if (t.kind === 'list' && !this.list(t.list).some(exact)) return false;
      if (t.kind === 'frequency') {
        if (!exact(t.phrase)) return false;
        const times = (this.windows.get(t.id) ?? []).filter(at => at > now - t.seconds * 1000);
        for (let i = 0; i < tokens.length; i++) {
          if (tokens[i] === t.phrase) times.push(now);
        }
        this.windows.set(t.id, times);
        if (times.length < t.count) return false;
        this.windows.delete(t.id);
      }
      if (!accept(t)) return false;
      this.last.set(t.id, now);
      return true;
    });
  }
}
