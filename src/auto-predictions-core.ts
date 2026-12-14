// AI auto-Predictions: the rules, kept apart from Twitch and the AI so they can be tested.
//   - parseDecision: checks what the AI sent back against Twitch's limits
//   - openProblem:   the cooldown, the hourly cap, and "never two at once"
//   - settleGate:    settle by itself only when sure, with proof from after voting opened
//   - SuggestionQueue: viewers' !predict ideas, with a wait per viewer
import { checkNewPrediction, LIMITS, type Prediction } from './predictions.ts';

// ---------- the AI's answer ----------

export type Decision =
  | { action: 'none'; reason: string }
  | { action: 'open'; reason: string; title: string; outcomes: string[]; windowSeconds: number; suggestionId: string | null }
  | { action: 'lock'; reason: string }
  | { action: 'settle'; reason: string; winner: string; confidence: number; evidence: string[] };

export const DEFAULT_WINDOW = 120;

/**
 * What the AI must send back. Every field is always there (structured output wants that);
 * fields that don't apply to the action are "", [] or 0.
 */
export const DECISION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'reason', 'title', 'outcomes', 'window_seconds', 'suggestion_id', 'winner', 'confidence', 'evidence'],
  properties: {
    action: { type: 'string', enum: ['none', 'open', 'lock', 'settle'] },
    reason: { type: 'string', description: 'One short sentence for the streamer: why this action.' },
    title: { type: 'string', description: `open: the question, at most ${LIMITS.titleMax} characters.` },
    outcomes: { type: 'array', items: { type: 'string' }, description: `open: 2 to ${LIMITS.maxOutcomes} answers, each at most ${LIMITS.outcomeMax} characters.` },
    window_seconds: { type: 'integer', description: `open: voting time in seconds, ${LIMITS.minWindow} to ${LIMITS.maxWindow}.` },
    suggestion_id: { type: 'string', description: 'open: id of the viewer suggestion it came from, or "".' },
    winner: { type: 'string', description: 'settle: the winning answer, exactly as written in the prediction.' },
    confidence: { type: 'number', description: 'settle: 0 to 1, how sure you are that this answer won.' },
    evidence: { type: 'array', items: { type: 'string' }, description: 'settle: whole transcript lines, copied exactly (without the time), where the streamer says the result.' },
  },
} as const;

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Checks the AI's answer. Never throws; a bad answer becomes an error message. */
/** `defaultWindow`: voting time when the AI sends none. */
export function parseDecision(raw: unknown, defaultWindow = DEFAULT_WINDOW): { ok: true; decision: Decision } | { ok: false; error: string } {
  let r: any = raw;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return { ok: false, error: 'The AI did not send back valid JSON.' };
    }
  }
  if (!r || typeof r !== 'object') return { ok: false, error: 'The AI sent back an empty answer.' };
  const action = str(r.action).toLowerCase();
  const reason = str(r.reason, 300) || 'No reason given.';

  if (action === 'none' || action === '') return { ok: true, decision: { action: 'none', reason } };
  if (action === 'lock') return { ok: true, decision: { action: 'lock', reason } };

  if (action === 'open') {
    const title = str(r.title, 200);
    const outcomes = (Array.isArray(r.outcomes) ? r.outcomes : []).map((o: unknown) => str(o, 200)).filter(Boolean);
    let windowSeconds = Math.round(Number(r.window_seconds ?? r.windowSeconds));
    if (!Number.isFinite(windowSeconds) || windowSeconds <= 0) windowSeconds = defaultWindow;
    windowSeconds = Math.min(Math.max(windowSeconds, LIMITS.minWindow), LIMITS.maxWindow);
    const problem = checkNewPrediction({ title, outcomes, windowSeconds });
    if (problem) return { ok: false, error: `The AI's prediction didn't fit Twitch's rules: ${problem}` };
    const suggestionId = str(r.suggestion_id ?? r.suggestionId, 40) || null;
    return { ok: true, decision: { action: 'open', reason, title, outcomes, windowSeconds, suggestionId } };
  }

  if (action === 'settle') {
    const winner = str(r.winner, 100);
    if (!winner) return { ok: false, error: 'The AI wanted to settle but did not say which answer won.' };
    let confidence = Number(r.confidence);
    if (!Number.isFinite(confidence)) confidence = 0;
    if (confidence > 1 && confidence <= 100) confidence /= 100; // "95" means 95%
    confidence = Math.min(Math.max(confidence, 0), 1);
    const evidence = (Array.isArray(r.evidence) ? r.evidence : []).map((e: unknown) => str(e, 300)).filter(Boolean).slice(0, 5);
    return { ok: true, decision: { action: 'settle', reason, winner, confidence, evidence } };
  }

  return { ok: false, error: `The AI asked for something unknown ("${action.slice(0, 20)}").` };
}

// ---------- when a new prediction may open ----------

export interface OpenRules {
  /** Minutes between predictions the AI opens. */
  cooldownMin: number;
  /** Most predictions the AI opens per hour. */
  maxPerHour: number;
}

export const isRunning = (p: Prediction | null | undefined) => p?.status === 'ACTIVE' || p?.status === 'LOCKED';

/** Why the AI may not open a prediction now, or null when it may. `openedAt` are the times it opened earlier ones. */
export function openProblem(now: number, openedAt: number[], current: Prediction | null, rules: OpenRules): string | null {
  if (isRunning(current)) return 'a prediction is already running';
  const wait = openedAt.length ? Math.max(...openedAt) + rules.cooldownMin * 60_000 - now : 0;
  if (wait > 0) return `cooling down, next one allowed in ${Math.ceil(wait / 60_000)} min`;
  const lastHour = openedAt.filter((t) => now - t < 3_600_000).length;
  if (lastHour >= rules.maxPerHour) return `already opened ${lastHour} this hour (the most is ${rules.maxPerHour})`;
  return null;
}

// ---------- settling only when sure ----------

export interface Line {
  /** When it was said or typed (ms). */
  t: number;
  text: string;
  /** Chat was being read out at the time, so these may be a viewer's words. */
  readOut?: boolean;
}

/** Lowercase words only, so "OK, I WON!" matches "ok i won". */
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export interface SettleResult {
  /** Settle by itself now. */
  auto: boolean;
  /** The matching answer's id, when the winner is one of the answers. */
  outcomeId: string | null;
  /** Proof lines that really are in the transcript or chat since voting opened. */
  proof: string[];
  /** Why it will or won't settle by itself, in plain words. */
  why: string;
}

/** Shortest proof line that counts, in words. "yes" or "i won" alone proves nothing. */
export const PROOF_MIN_WORDS = 3;

// Languages written without spaces between words.
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function countWords(text: string): number {
  if (!NO_SPACES.test(text)) return normalize(text).split(' ').length;
  return [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter((s) => s.isWordLike).length;
}

/** The answer the AI named: exact text first, then ignoring case and symbols, but only when that is unambiguous. */
export function findOutcome(prediction: Prediction, winner: string) {
  const exact = prediction.outcomes.filter((o) => o.title.trim().toLowerCase() === winner.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  const loose = prediction.outcomes.filter((o) => normalize(o.title) === normalize(winner));
  return loose.length === 1 ? loose[0] : null; // "<5 deaths" and ">5 deaths" look the same without symbols
}

/**
 * Decides whether a "settle" may run by itself. All of these must hold:
 *   - the winner is one of the prediction's answers, unambiguously
 *   - confidence is at or above the threshold
 *   - at least one proof line is a whole line of the streamer's transcript (not chat: viewers who bet
 *     could type anything), at least 3 words long, said after the prediction opened and not while
 *     chat was being read out
 * Anything less goes to the streamer as one-tap buttons.
 */
export function settleGate(d: Extract<Decision, { action: 'settle' }>, prediction: Prediction, transcript: Line[], threshold: number): SettleResult {
  const outcome = findOutcome(prediction, d.winner);
  if (!outcome) return { auto: false, outcomeId: null, proof: [], why: `"${d.winner}" is not exactly one of the answers` };
  const since = Date.parse(prediction.createdAt) || 0;
  const heard = new Set(transcript.filter((l) => l.t >= since && !l.readOut).map((l) => normalize(l.text)));
  const proof = d.evidence.filter((e) => countWords(e) >= PROOF_MIN_WORDS && heard.has(normalize(e)));
  const pct = Math.round(d.confidence * 100);
  if (!proof.length) return { auto: false, outcomeId: outcome.id, proof, why: `${pct}% sure, but it quoted nothing you said after voting opened` };
  if (d.confidence < threshold) return { auto: false, outcomeId: outcome.id, proof, why: `only ${pct}% sure (settles by itself at ${Math.round(threshold * 100)}%)` };
  return { auto: true, outcomeId: outcome.id, proof, why: `${pct}% sure` };
}

// ---------- !predict suggestions ----------

export interface Suggestion {
  id: string;
  platform: 'twitch' | 'youtube';
  user: string;
  text: string;
  time: number;
}

export type AddResult = 'added' | 'cooldown' | 'duplicate' | 'empty' | 'full';

export const SUGGESTION_MAX = 120;

/** The text after the command, or null when the message isn't the command. */
export function parseSuggestCommand(message: string, command: string): string | null {
  const text = message.trim();
  const cmd = command.toLowerCase();
  const lower = text.toLowerCase();
  if (lower !== cmd && !lower.startsWith(cmd + ' ')) return null;
  return text.slice(cmd.length).replace(/\s+/g, ' ').trim().slice(0, SUGGESTION_MAX);
}

export class SuggestionQueue {
  private items: Suggestion[] = [];
  private lastBy = new Map<string, number>();
  private n = 0;
  readonly max: number;
  /** Suggestions older than this drop off (ms). */
  readonly maxAgeMs: number;

  constructor(max = 20, maxAgeMs = 30 * 60_000) {
    this.max = max;
    this.maxAgeMs = maxAgeMs;
  }

  /** Adds a viewer's idea. `cooldownSec` is the wait per viewer; `bypassCooldown` for the streamer and mods. */
  add(s: Omit<Suggestion, 'id'>, cooldownSec: number, bypassCooldown = false): AddResult {
    this.prune(s.time);
    const text = s.text.replace(/\s+/g, ' ').trim().slice(0, SUGGESTION_MAX);
    if (!text) return 'empty';
    const who = `${s.platform}:${s.user.toLowerCase()}`;
    if (!bypassCooldown && s.time - (this.lastBy.get(who) ?? -Infinity) < cooldownSec * 1000) return 'cooldown';
    if (this.items.some((i) => normalize(i.text) === normalize(text))) return 'duplicate';
    if (this.items.length >= this.max) return 'full';
    this.lastBy.set(who, s.time);
    this.items.push({ ...s, text, id: `s${++this.n}` });
    return 'added';
  }

  list(now = Date.now()): Suggestion[] {
    this.prune(now);
    return this.items.map((i) => ({ ...i }));
  }

  get(id: string): Suggestion | undefined {
    return this.items.find((i) => i.id === id);
  }

  /** Takes one off the list (it was used or removed). */
  remove(id: string): Suggestion | undefined {
    const i = this.items.findIndex((x) => x.id === id);
    return i < 0 ? undefined : this.items.splice(i, 1)[0];
  }

  clear() {
    this.items = [];
    this.lastBy.clear();
  }

  private prune(now: number) {
    this.items = this.items.filter((i) => now - i.time < this.maxAgeMs);
    for (const [k, t] of this.lastBy) if (now - t > 3_600_000) this.lastBy.delete(k);
  }
}
