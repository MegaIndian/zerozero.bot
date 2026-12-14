import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalize,
  openProblem,
  parseDecision,
  parseSuggestCommand,
  settleGate,
  SuggestionQueue,
  type Decision,
} from '../src/auto-predictions-core.ts';
import { LIMITS, type Prediction } from '../src/predictions.ts';

const MIN = 60_000;

function prediction(over: Partial<Prediction> = {}): Prediction {
  return {
    id: 'p1',
    title: 'Will I beat the boss?',
    status: 'ACTIVE',
    outcomes: [
      { id: 'o1', title: 'Yes', color: 'BLUE', users: 0, points: 0 },
      { id: 'o2', title: 'No', color: 'PINK', users: 0, points: 0 },
    ],
    windowSeconds: 120,
    createdAt: new Date(1_000_000).toISOString(),
    lockedAt: null,
    endedAt: null,
    winningOutcomeId: null,
    ...over,
  };
}

// ---------- parseDecision ----------

test('parseDecision: a good open decision passes', () => {
  const r = parseDecision({ action: 'open', reason: 'Boss fight next', title: 'Will I beat the boss?', outcomes: ['Yes', 'No'], window_seconds: 90, suggestion_id: '' });
  assert.ok(r.ok);
  assert.deepEqual(r.decision, { action: 'open', reason: 'Boss fight next', title: 'Will I beat the boss?', outcomes: ['Yes', 'No'], windowSeconds: 90, suggestionId: null });
});

test('parseDecision: accepts a JSON string and extra unused fields', () => {
  const r = parseDecision(JSON.stringify({ action: 'none', reason: 'quiet', title: '', outcomes: [], window_seconds: 0, winner: '', confidence: 0, evidence: [] }));
  assert.ok(r.ok);
  assert.equal(r.decision.action, 'none');
});

test('parseDecision: rejects a title over the Twitch limit', () => {
  const r = parseDecision({ action: 'open', title: 'x'.repeat(LIMITS.titleMax + 1), outcomes: ['Yes', 'No'], window_seconds: 60 });
  assert.equal(r.ok, false);
});

test('parseDecision: title exactly at the limit is fine', () => {
  const r = parseDecision({ action: 'open', title: 'x'.repeat(LIMITS.titleMax), outcomes: ['Yes', 'No'], window_seconds: 60 });
  assert.ok(r.ok);
});

test('parseDecision: rejects an answer over the limit, too few, too many and duplicate answers', () => {
  const base = { action: 'open', title: 'Q?', window_seconds: 60 };
  assert.equal(parseDecision({ ...base, outcomes: ['Yes', 'y'.repeat(LIMITS.outcomeMax + 1)] }).ok, false);
  assert.equal(parseDecision({ ...base, outcomes: ['Yes'] }).ok, false);
  assert.equal(parseDecision({ ...base, outcomes: Array.from({ length: LIMITS.maxOutcomes + 1 }, (_, i) => `A${i}`) }).ok, false);
  assert.equal(parseDecision({ ...base, outcomes: ['Yes', 'yes'] }).ok, false);
});

test('parseDecision: voting time is clamped to 30-1800 s, missing becomes 120', () => {
  const w = (v: unknown) => {
    const r = parseDecision({ action: 'open', title: 'Q?', outcomes: ['A', 'B'], window_seconds: v });
    assert.ok(r.ok && r.decision.action === 'open');
    return r.decision.windowSeconds;
  };
  assert.equal(w(5), LIMITS.minWindow);
  assert.equal(w(99999), LIMITS.maxWindow);
  assert.equal(w(undefined), 120);
  assert.equal(w(0), 120);
  const r = parseDecision({ action: 'open', title: 'Q?', outcomes: ['A', 'B'], window_seconds: 0 }, 300);
  assert.ok(r.ok && r.decision.action === 'open' && r.decision.windowSeconds === 300);
});

test('parseDecision: settle needs a winner; confidence 0-100 becomes 0-1 and is clamped', () => {
  assert.equal(parseDecision({ action: 'settle', winner: '', confidence: 1 }).ok, false);
  const r = parseDecision({ action: 'settle', winner: 'Yes', confidence: 95, evidence: ['I won'] });
  assert.ok(r.ok && r.decision.action === 'settle');
  assert.equal(r.decision.confidence, 0.95);
  const big = parseDecision({ action: 'settle', winner: 'Yes', confidence: 500, evidence: [] });
  assert.ok(big.ok && big.decision.action === 'settle' && big.decision.confidence === 1);
  const bad = parseDecision({ action: 'settle', winner: 'Yes', confidence: 'very' });
  assert.ok(bad.ok && bad.decision.action === 'settle' && bad.decision.confidence === 0);
});

test('parseDecision: unknown actions, broken JSON and empty answers are errors', () => {
  assert.equal(parseDecision({ action: 'delete_channel' }).ok, false);
  assert.equal(parseDecision('{not json').ok, false);
  assert.equal(parseDecision(null).ok, false);
});

// ---------- cooldown ----------

const rules = { cooldownMin: 5, maxPerHour: 3 };

test('openProblem: never while a prediction is running or locked', () => {
  assert.match(openProblem(0, [], prediction({ status: 'ACTIVE' }), rules)!, /already running/);
  assert.match(openProblem(0, [], prediction({ status: 'LOCKED' }), rules)!, /already running/);
  assert.equal(openProblem(0, [], prediction({ status: 'RESOLVED' }), rules), null);
  assert.equal(openProblem(0, [], null, rules), null);
});

test('openProblem: waits the cooldown after the last one', () => {
  const t = 100 * MIN;
  assert.match(openProblem(t, [t - 2 * MIN], null, rules)!, /cooling down, next one allowed in 3 min/);
  assert.equal(openProblem(t, [t - 5 * MIN], null, rules), null);
});

test('openProblem: caps how many per hour', () => {
  const t = 1000 * MIN;
  const three = [t - 50 * MIN, t - 30 * MIN, t - 10 * MIN];
  assert.match(openProblem(t, three, null, rules)!, /already opened 3 this hour/);
  // The oldest is more than an hour ago: allowed again.
  assert.equal(openProblem(t, [t - 70 * MIN, t - 30 * MIN, t - 10 * MIN], null, rules), null);
});

// ---------- confidence gate ----------

const settle = (over: Partial<Extract<Decision, { action: 'settle' }>> = {}): Extract<Decision, { action: 'settle' }> => ({
  action: 'settle', reason: 'They said so', winner: 'Yes', confidence: 0.95, evidence: ['Okay, I beat the boss on the first try'], ...over,
});
const after = 1_000_000 + 30_000;
const lines = [{ t: after, text: 'Okay, I BEAT the boss on the first try!!' }];

test('settleGate: sure, with proof said after voting opened -> settles by itself', () => {
  const r = settleGate(settle(), prediction(), lines, 0.9);
  assert.deepEqual([r.auto, r.outcomeId], [true, 'o1']);
  assert.equal(r.proof.length, 1);
});

test('settleGate: below the threshold -> asks the streamer', () => {
  const r = settleGate(settle({ confidence: 0.8 }), prediction(), lines, 0.9);
  assert.equal(r.auto, false);
  assert.equal(r.outcomeId, 'o1');
  assert.match(r.why, /only 80% sure/);
});

test('settleGate: exactly at the threshold settles', () => {
  assert.equal(settleGate(settle({ confidence: 0.9 }), prediction(), lines, 0.9).auto, true);
});

test('settleGate: proof the AI made up, or said before voting opened, does not count', () => {
  const madeUp = settleGate(settle({ evidence: ['chat says yes'] }), prediction(), lines, 0.9);
  assert.equal(madeUp.auto, false);
  assert.match(madeUp.why, /quoted nothing you said/);
  const early = settleGate(settle(), prediction(), [{ t: 1_000_000 - 5000, text: 'Okay, I beat the boss on the first try' }], 0.9);
  assert.equal(early.auto, false);
});

test('settleGate: a piece of a line is not proof ("I didn’t beat the boss" does not prove "beat the boss")', () => {
  const said = [{ t: after, text: "No, I didn't beat the boss" }];
  assert.equal(settleGate(settle({ evidence: ['beat the boss'] }), prediction(), said, 0.9).auto, false);
  assert.equal(settleGate(settle({ evidence: ["No, I didn't beat the boss"], winner: 'No' }), prediction(), said, 0.9).auto, true);
});

test('settleGate: proof shorter than 3 words never counts', () => {
  const said = [{ t: after, text: 'I won' }];
  assert.equal(settleGate(settle({ evidence: ['I won'] }), prediction(), said, 0.5).auto, false);
});

test('settleGate: answers that differ only by symbols are matched exactly or not at all', () => {
  const p = prediction({ outcomes: [
    { id: 'lt', title: '<5 deaths', color: 'BLUE', users: 0, points: 0 },
    { id: 'gt', title: '>5 deaths', color: 'PINK', users: 0, points: 0 },
  ] });
  const said = [{ t: after, text: 'I died seven times in total' }];
  const ev = { evidence: ['I died seven times in total'] };
  assert.equal(settleGate(settle({ winner: '>5 deaths', ...ev }), p, said, 0.9).outcomeId, 'gt');
  const loose = settleGate(settle({ winner: '5 deaths', ...ev }), p, said, 0.9);
  assert.deepEqual([loose.auto, loose.outcomeId], [false, null]);
});

test('settleGate: a winner that is not one of the answers never settles', () => {
  const r = settleGate(settle({ winner: 'Maybe' }), prediction(), lines, 0.5);
  assert.deepEqual([r.auto, r.outcomeId], [false, null]);
});

test('normalize ignores case, accents and punctuation', () => {
  assert.equal(normalize('  Okay, I WON! Café '), 'okay i won cafe');
});

// ---------- !predict ----------

test('parseSuggestCommand reads the text after the command only', () => {
  assert.equal(parseSuggestCommand('!predict will he die first?', '!predict'), 'will he die first?');
  assert.equal(parseSuggestCommand('!PREDICT   lots   of   space', '!predict'), 'lots of space');
  assert.equal(parseSuggestCommand('!predict', '!predict'), '');
  assert.equal(parseSuggestCommand('!predictions are fun', '!predict'), null);
  assert.equal(parseSuggestCommand('hello !predict x', '!predict'), null);
  assert.equal(parseSuggestCommand('!guess x', '!guess'), 'x');
});

test('SuggestionQueue: per-viewer wait, mods skip it, duplicates and empty ideas refused', () => {
  const q = new SuggestionQueue(3);
  const s = (user: string, text: string, time: number) => ({ platform: 'twitch' as const, user, text, time });
  assert.equal(q.add(s('ann', 'Will he win?', 0), 60), 'added');
  assert.equal(q.add(s('ANN', 'Another one', 30_000), 60), 'cooldown'); // same viewer, any case
  assert.equal(q.add(s('ann', 'Another one', 61_000), 60), 'added');
  assert.equal(q.add(s('bob', 'will he WIN', 62_000), 60), 'duplicate');
  assert.equal(q.add(s('bob', '   ', 62_000), 60), 'empty');
  assert.equal(q.add(s('mod', 'Mod idea', 62_000), 60, true), 'added');
  assert.equal(q.add(s('mod', 'Mod idea two', 62_001), 60, true), 'full');
  assert.equal(q.list(62_000).length, 3);
});

test('SuggestionQueue: remove, clear and old ideas drop off', () => {
  const q = new SuggestionQueue(10, 10 * MIN);
  q.add({ platform: 'youtube', user: 'cy', text: 'Idea one', time: 0 }, 0);
  q.add({ platform: 'twitch', user: 'di', text: 'Idea two', time: 5 * MIN }, 0);
  const [first] = q.list(5 * MIN);
  assert.equal(q.remove(first.id)?.text, 'Idea one');
  assert.equal(q.list(5 * MIN).length, 1);
  assert.equal(q.list(16 * MIN).length, 0); // older than 10 minutes
  q.add({ platform: 'twitch', user: 'di', text: 'Idea three', time: 20 * MIN }, 0);
  q.clear();
  assert.equal(q.list(20 * MIN).length, 0);
});

test('proof counts words in languages without spaces', () => {
  const p = { id: 'p', title: 'q', status: 'ACTIVE', outcomes: [{ id: 'o1', title: 'はい', color: 'BLUE', users: 0, points: 0 }, { id: 'o2', title: 'いいえ', color: 'PINK', users: 0, points: 0 }], windowSeconds: 60, createdAt: new Date(1000).toISOString(), lockedAt: null, endedAt: null, winningOutcomeId: null } as any;
  const gate = (line: string) => settleGate({ action: 'settle', reason: '', winner: 'はい', confidence: 1, evidence: [line] }, p, [{ t: 2000, text: line }], 0.9).auto;
  assert.equal(gate('やっとボスを倒しました'), true);
  assert.equal(gate('はい'), false);
  assert.equal(gate('i won'), false);
});
