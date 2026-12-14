// Voice: the rules for hearing a phrase, kept apart from the microphone and the actions
// so they can be tested.
//   - words / compact:  what was said, as plain words ("T.N.T." and "t and t" are both "tnt")
//   - findPhrase:       where and how often a phrase was said, forgiving small mishearings
//   - PhraseSpotter:    follows a sentence while it is still being said and fires each
//                       rule once per time the phrase is said, as early as it safely can

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** Lowercase words only; "&" is "and", "1" is "one". */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => (/^\d+$/.test(w) && Number(w) <= 10 ? DIGITS[Number(w)] : w));
}

/** Joins spelled-out letters: "t and t" and "t n t" become "tnt". */
export function compact(list: string[]): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => { if (run) out.push(run); run = ''; };
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if ([...w].length === 1) run += w;
    else if (run && (w === 'and' || w === 'an' || w === 'en') && list[i + 1]?.length === 1) run += 'n';
    else { flush(); out.push(w); }
  }
  flush();
  return out;
}

/** Letters you'd spell out, like TNT or GG: no vowels, so it can be looked for inside a word. */
const isSpelled = (w: string) => w.length >= 3 && /^[bcdfghjklmnpqrstvwxz]+$/.test(w);

/** At most one letter different, added or missing. */
export function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.length === l.length ? s.slice(i + 1) === l.slice(i + 1) : s.slice(i) === l.slice(i + 1);
}

/** Long words may be one letter off ("creepers", "minecrafts"); short ones must be right. */
const sameWord = (said: string, want: string) => said === want || (want.length >= 7 && said.length >= 6 && near(said, want)) || (want.length >= 4 && said === `${want}s`);

export interface Found {
  /** First word and the word after the last one. */
  from: number;
  to: number;
}

function scan(said: string[], want: string[]): Found[] {
  const out: Found[] = [];
  if (!want.length) return out;
  for (let i = 0; i + want.length <= said.length; ) {
    if (want.every((w, k) => sameWord(said[i + k], w))) {
      out.push({ from: i, to: i + want.length });
      i += want.length;
    } else i++;
  }
  return out;
}

/** Every time the phrase was said. The places are -1 when only the spelled-out form matched. */
export function findPhrase(text: string, phrase: string): Found[] {
  const said = words(text);
  const want = words(phrase);
  const plain = scan(said, want);
  const cSaid = compact(said);
  const cWant = compact(want);
  let best = plain;
  const spelled = scan(cSaid, cWant);
  if (spelled.length > best.length) best = spelled.map(() => ({ from: -1, to: -1 }));
  if (cWant.length === 1 && isSpelled(cWant[0])) {
    // "tntt", "tnttnt" and "satnt" are all speech to text trying to write TNT.
    const n = cSaid.reduce((a, w) => a + w.split(cWant[0]).length - 1, 0);
    if (n > best.length) best = Array.from({ length: n }, () => ({ from: -1, to: -1 }));
  }
  return best;
}

export interface PhraseRule {
  id: string;
  phrases: string[];
}

/** still talking / a short pause / the sentence is over */
export type Stage = 'talking' | 'pause' | 'final';

/** Most times one rule fires from one sentence ("TNT TNT TNT"). */
const MAX_PER_SENTENCE = 5;

export class PhraseSpotter {
  private sentence = '';
  private fired = new Map<string, number>();
  private waiting = new Map<string, number>();

  /**
   * Called with the whole sentence so far, again and again as it grows. Returns the ids of
   * the rules to run now (an id twice when the phrase was said twice).
   */
  hear(sentence: string, text: string, stage: Stage, rules: PhraseRule[]): string[] {
    if (sentence !== this.sentence) {
      this.sentence = sentence;
      this.fired.clear();
      this.waiting.clear();
    }
    const said = words(text);
    const hits = rules.map((r) => {
      let best: { phrase: string; found: Found[] } = { phrase: '', found: [] };
      for (const phrase of r.phrases) {
        const found = findPhrase(text, phrase);
        if (found.length > best.found.length || (found.length === best.found.length && found.length && phrase.length > best.phrase.length)) best = { phrase, found };
      }
      return { id: r.id, ...best };
    });
    const out: string[] = [];
    for (const h of hits) {
      // "boss" inside "boss fight": only the longer phrase counts.
      const mine = h.found.filter((f) => f.from < 0 || !hits.some((o) => o.id !== h.id && o.found.some((g) => g.from >= 0 && g.from <= f.from && g.to >= f.to && g.to - g.from > f.to - f.from)));
      let n = Math.min(mine.length, MAX_PER_SENTENCE);
      const before = this.fired.get(h.id) ?? 0;
      // Half a sentence often comes out twice; only a pause shows it was really said again.
      if (stage === 'talking') n = Math.min(n, Math.max(before, 1));
      if (stage === 'talking' && n > before) {
        // The last word may be half said ("mine" of "minecraft"), or the start of a longer
        // phrase: wait until it shows up twice, has more words after it, or you pause.
        const last = mine[mine.length - 1];
        const atEnd = last.from < 0 || last.to >= said.length;
        const key = words(h.phrase).join(' ');
        const longer = rules.some((r) => r.id !== h.id && r.phrases.some((p) => { const w = words(p).join(' '); return w !== key && w.startsWith(key); }));
        const seen = this.waiting.get(h.id) ?? 0;
        this.waiting.set(h.id, n);
        if (atEnd && (longer || seen < n)) n--;
      }
      for (let i = before; i < n; i++) out.push(h.id);
      if (n > before) this.fired.set(h.id, n);
    }
    return out;
  }
}

/**
 * Half a sentence makes speech to text repeat itself: "open open open", or the whole line again.
 * Leaves each repeated part once. Only for text that is still being said; the finished sentence
 * is written again from scratch.
 */
export function unloop(text: string): string {
  const raw = text.split(/\s+/).filter(Boolean);
  const w = raw.map((x) => words(x).join(' '));
  for (let i = 0; i < w.length; i++) {
    for (let len = 1; i + len < w.length; len++) {
      let same = 0;
      while (i + len + same < w.length && w[i + same] === w[i + len + same]) same++;
      const toEnd = i + len + same === w.length;
      if (same < len && !(toEnd && same >= 3)) continue;
      const drop = toEnd ? same : same - (same % len);
      raw.splice(i + len, drop);
      w.splice(i + len, drop);
    }
  }
  return raw.join(' ');
}

// ---------- how long saved speech is kept ----------

/** Minutes to keep; 0 is forever. The longest is 100 years, so the maths never overflows. */
export const cleanKeep = (v: unknown): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 52_560_000) : 0;
};

/** The day a line belongs to, as "YYYY-MM-DD" on this computer's clock. A day starts at 5 AM, so a late stream stays together. */
export function streamDay(t: number): string {
  const d = new Date(t - 5 * 3_600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Speech models write these for silence, music and noise. */
export const isNoise = (s: string) => !/[\p{L}\p{N}]/u.test(s) || /^[\[(].*[\])]\.?$/.test(s) || /^(you|thank you|thanks for watching)\W*$/i.test(s);
