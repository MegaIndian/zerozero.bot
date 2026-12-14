// The auto-Predictions loop end to end, with a fake AI and a fake Twitch.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  addTranscript,
  autoState,
  featureSwitchedOff,
  featureSwitchedOn,
  onChatForAuto,
  reloadAutoPredictions,
  saveAutoSettings,
  setTestDeps,
  settleByHand,
  tick,
} from '../src/auto-predictions.ts';
import type { Prediction } from '../src/predictions.ts';
import type { ChatMessage } from '../src/types.ts';

// ---------- fakes ----------
let current: Prediction | null;
let calls: string[];
let chatPosts: string[];
let activity: string[];
let answers: unknown[];
let prompts: string[];

function fakePrediction(title: string, outcomes: string[], status: Prediction['status'] = 'ACTIVE'): Prediction {
  return {
    id: `p${Math.random().toString(36).slice(2, 8)}`,
    title,
    status,
    outcomes: outcomes.map((o, i) => ({ id: `o${i + 1}`, title: o, color: i ? 'PINK' : 'BLUE', users: 0, points: 0 })),
    windowSeconds: 120,
    createdAt: new Date(Date.now() - 1000).toISOString(),
    lockedAt: null,
    endedAt: null,
    winningOutcomeId: null,
  };
}

const answer = (a: object) => answers.push({ action: 'none', reason: 'r', title: '', outcomes: [], window_seconds: 0, suggestion_id: '', winner: '', confidence: 0, evidence: [], ...a });

function chat(user: string, text: string, badges: string[] = []): ChatMessage {
  return { type: 'chat', platform: 'twitch', id: Math.random().toString(36), user, badges, parts: [{ type: 'text', text }], time: Date.now(), kind: 'message' };
}

beforeEach(async () => {
  current = null;
  calls = [];
  chatPosts = [];
  activity = [];
  answers = [];
  prompts = [];
  setTestDeps({
    decide: async (prompt) => {
      prompts.push(prompt);
      return answers.shift() ?? { action: 'none', reason: 'nothing' };
    },
    signedIn: () => true,
    aiProblem: () => null,
    currentPrediction: () => current,
    startPrediction: async (p) => {
      calls.push(`start:${p.title}:${p.outcomes.join('/')}:${p.windowSeconds}`);
      current = fakePrediction(p.title, p.outcomes);
      return current;
    },
    endPrediction: async (action, winner) => {
      calls.push(`${action}${winner ? `:${winner}` : ''}`);
      if (!current) throw new Error('none');
      current = { ...current, status: ({ lock: 'LOCKED', resolve: 'RESOLVED', cancel: 'CANCELED' } as const)[action], winningOutcomeId: winner ?? null };
      return current;
    },
    canPost: () => true,
    sendChat: async (m) => { chatPosts.push(m); },
    addActivity: ((a: { message?: string }) => { activity.push(a.message ?? ''); }) as any,
    save: async () => {},
  });
  await reloadAutoPredictions(); // fresh state, defaults (off)
});

// ---------- tests ----------

test('off by default: nothing is sent to the AI, chat and transcript are ignored', async () => {
  onChatForAuto(chat('ann', 'hello'));
  assert.deepEqual(addTranscript('c1', 'hello'), { accepted: false });
  answer({ action: 'open', title: 'Q?', outcomes: ['A', 'B'], window_seconds: 60 });
  await tick(true);
  assert.equal(prompts.length, 0);
  assert.equal(calls.length, 0);
});

test('opens a prediction from the transcript, posts in chat, logs it with the reason', async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', "Alright chat, I'm going into the dragon boss now.");
  onChatForAuto(chat('ann', 'you got this'));
  answer({ action: 'open', reason: 'Boss fight is starting.', title: 'Will he beat the dragon?', outcomes: ['Yes', 'No'], window_seconds: 90 });
  await tick(true);
  assert.match(prompts[0], /dragon boss/);
  assert.match(prompts[0], /ann: you got this/);
  assert.deepEqual(calls, ['start:Will he beat the dragon?:Yes/No:90']);
  assert.equal(chatPosts.length, 1);
  assert.match(chatPosts[0], /New prediction: Will he beat the dragon\?/);
  assert.equal(autoState().log[0].kind, 'opened');
  assert.match(autoState().log[0].text, /Boss fight is starting/);
  assert.equal(activity.length, 1);
});

test('no chat line when announcing is off', async () => {
  await saveAutoSettings({ enabled: true, announce: false });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Win?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 1);
  assert.equal(chatPosts.length, 0);
});

test('a title longer than Twitch allows is refused and logged, nothing opens', async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'x'.repeat(46), outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 0);
  assert.equal(autoState().log[0].kind, 'error');
});

test('never opens while another prediction runs, and waits out the cooldown', async () => {
  await saveAutoSettings({ enabled: true, cooldownMin: 5 });
  current = fakePrediction('Streamer made this', ['A', 'B']);
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Win?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 0);
  assert.match(autoState().log[0].text, /already running/);

  current = null;
  answer({ action: 'open', title: 'Win?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 1);
  current = { ...current!, status: 'RESOLVED' };
  answer({ action: 'open', title: 'Again?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 1);
  assert.match(autoState().log[0].text, /cooling down/);
});

test("leaves the streamer's own prediction alone", async () => {
  await saveAutoSettings({ enabled: true });
  current = fakePrediction('Mine', ['A', 'B']);
  addTranscript('c1', 'A won for sure');
  answer({ action: 'settle', winner: 'A', confidence: 1, evidence: ['A won for sure'] });
  await tick(true);
  assert.deepEqual(calls, []);
  assert.match(autoState().status, /leaving your own prediction alone/);
});

test('settles by itself when sure and the proof was really said, after locking', async () => {
  await saveAutoSettings({ enabled: true, thresholdPct: 90 });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Beat the boss?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  addTranscript('c1', 'LETS GO I beat the boss!');
  answer({ action: 'settle', reason: 'He said he won.', winner: 'yes', confidence: 0.96, evidence: ['LETS GO I beat the boss!'] });
  await tick(true);
  assert.deepEqual(calls.slice(1), ['lock', 'resolve:o1']);
  const log = autoState().log[0];
  assert.equal(log.kind, 'settled');
  assert.match(log.text, /Paid out "Yes".*96% sure.*He said he won/);
  assert.equal(activity.length, 2);
});

test('below the threshold it pays out nothing and offers one-tap buttons', async () => {
  await saveAutoSettings({ enabled: true, thresholdPct: 90 });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Beat the boss?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  addTranscript('c1', 'I think I beat the boss maybe');
  answer({ action: 'settle', winner: 'Yes', confidence: 0.7, evidence: ['I beat the boss'] });
  await tick(true);
  assert.deepEqual(calls.slice(1), []);
  const p = autoState().pending!;
  assert.equal(p.winner, 'Yes');
  assert.deepEqual(p.outcomes.map((o) => o.title), ['Yes', 'No']);
  assert.equal(autoState().log[0].kind, 'needs-you');

  await settleByHand('o2');
  assert.deepEqual(calls.slice(1), ['resolve:o2']);
  assert.equal(autoState().pending, null);
});

test('Cancel & refund from the panel', async () => {
  await saveAutoSettings({ enabled: true });
  current = fakePrediction('Any', ['A', 'B']);
  await settleByHand(null);
  assert.deepEqual(calls, ['cancel']);
});

test('made-up proof is not enough even at 100%', async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Beat the boss?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  addTranscript('c1', 'ugh this is hard');
  answer({ action: 'settle', winner: 'Yes', confidence: 1, evidence: ['I beat the boss easily'] });
  await tick(true);
  assert.deepEqual(calls.slice(1), []);
  assert.ok(autoState().pending);
});

test('!predict ideas: queued with a per-viewer wait, used and credited in chat', async () => {
  await saveAutoSettings({ enabled: true, suggestCooldownSec: 120 });
  onChatForAuto(chat('viewer_01', '!predict will he die to the first boss?'));
  onChatForAuto(chat('viewer_01', '!predict second idea too soon'));
  onChatForAuto(chat('a_mod', '!predict mods skip the wait', ['Mod']));
  onChatForAuto(chat('a_mod', '!predict and again', ['Mod']));
  const q = autoState().queue;
  assert.deepEqual(q.map((s) => s.text), ['will he die to the first boss?', 'mods skip the wait', 'and again']);
  // Ideas are not counted as ordinary chat.
  addTranscript('c1', 'first boss now');
  answer({ action: 'open', title: 'Die to the first boss?', outcomes: ['Yes', 'No'], window_seconds: 60, suggestion_id: q[0].id });
  await tick(true);
  assert.match(prompts[0], /<suggestions>[\s\S]*viewer_01: will he die/);
  assert.doesNotMatch(prompts[0], /<chat>[\s\S]*!predict/);
  assert.equal(chatPosts[0], 'Prediction from @viewer_01: Die to the first boss? (Yes / No) Vote now!');
  assert.equal(autoState().queue.length, 2);
  assert.match(autoState().log[0].text, /viewer_01's idea/);
});

test('!predict can be renamed or turned off', async () => {
  await saveAutoSettings({ enabled: true, suggestCommand: '!guess' });
  onChatForAuto(chat('ann', '!predict old name'));
  onChatForAuto(chat('bob', '!guess new name'));
  assert.deepEqual(autoState().queue.map((s) => s.text), ['new name']);
  await saveAutoSettings({ suggestOn: false });
  onChatForAuto(chat('cy', '!guess ignored'));
  assert.equal(autoState().queue.length, 1);
});

test('the off switch stops everything at once, even an answer on its way', async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', 'boss time');
  let release!: () => void;
  setTestDeps({
    decide: () => new Promise((r) => { release = () => r({ action: 'open', reason: '', title: 'Late?', outcomes: ['Yes', 'No'], window_seconds: 60 }); }),
    signedIn: () => true,
    aiProblem: () => null,
    currentPrediction: () => current,
    startPrediction: async (p) => { calls.push(`start:${p.title}`); return fakePrediction(p.title, p.outcomes); },
    save: async () => {},
    addActivity: (() => {}) as any,
  });
  const running = tick(true);
  await new Promise((r) => setImmediate(r));
  await saveAutoSettings({ enabled: false });
  release();
  await running;
  assert.deepEqual(calls, []);
  assert.equal(autoState().transcript.length, 0);
  assert.equal(autoState().log[0].text.startsWith('Switched off'), true);
});

test('only one window can send the transcript at a time', async () => {
  await saveAutoSettings({ enabled: true });
  assert.deepEqual(addTranscript('window-a', 'one'), { accepted: true });
  assert.deepEqual(addTranscript('window-b', 'two'), { accepted: false });
  assert.deepEqual(autoState().transcript.map((l) => l.text), ['one']);
});

test("viewers' chat is never proof for paying out by itself", async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Beat the boss?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  onChatForAuto(chat('bettor', 'he beat the boss gg easy'));
  answer({ action: 'settle', winner: 'Yes', confidence: 0.99, evidence: ['he beat the boss gg easy'] });
  await tick(true);
  assert.deepEqual(calls.slice(1), []);
  assert.ok(autoState().pending);
});

test('locks voting on its own prediction, never on yours', async () => {
  await saveAutoSettings({ enabled: true });
  current = fakePrediction('Mine', ['A', 'B']);
  addTranscript('c1', 'fight starts');
  answer({ action: 'lock' });
  await tick(true);
  assert.deepEqual(calls, []);

  current = null;
  answer({ action: 'open', title: 'Win?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  addTranscript('c1', 'here we go');
  answer({ action: 'lock', reason: 'Fight started.' });
  await tick(true);
  assert.deepEqual(calls.slice(1), ['lock']);
  assert.equal(autoState().log[0].kind, 'locked');
});

test('a failed AI call is tried again next round even when nothing new was said', async () => {
  await saveAutoSettings({ enabled: true });
  addTranscript('c1', 'boss time');
  let n = 0;
  setTestDeps({
    decide: async () => { n++; if (n === 1) throw new Error('rate limited'); return { action: 'none', reason: 'ok' }; },
    signedIn: () => true, aiProblem: () => null, currentPrediction: () => null, save: async () => {}, addActivity: (() => {}) as any,
  });
  await tick();
  assert.equal(autoState().log[0].kind, 'error');
  await tick(); // nothing new, but the last round failed
  assert.equal(n, 2);
  await tick(); // nothing new and the last round worked: skipped
  assert.equal(n, 2);
});

test('switching the feature off and back on in the profile picks up where it was', async () => {
  await saveAutoSettings({ enabled: true });
  featureSwitchedOff();
  assert.equal(autoState().status, 'Off.');
  featureSwitchedOn();
  assert.match(autoState().status, /^On\./);
  addTranscript('c1', 'boss time');
  answer({ action: 'open', title: 'Win?', outcomes: ['Yes', 'No'], window_seconds: 60 });
  await tick(true);
  assert.equal(calls.length, 1);
});

test('transcript lines keep when they were said, at most 30 s back', async () => {
  await saveAutoSettings({ enabled: true });
  const t = Date.now();
  addTranscript('c1', 'said a moment ago', t - 5000);
  addTranscript('c1', 'claims to be old', t - 600_000);
  const lines = autoState().transcript;
  assert.ok(Math.abs(lines.find((l) => l.text === 'said a moment ago')!.t - (t - 5000)) < 50);
  assert.ok(lines.find((l) => l.text === 'claims to be old')!.t >= t - 30_000 - 50);
});
