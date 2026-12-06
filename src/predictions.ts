// Twitch Predictions: start, lock, pick the winner or cancel (refund) from the app.
// Needs an Affiliate or Partner channel and the channel:manage:predictions scope.
// While a prediction is running, it refreshes every 3 seconds to show the points.
import { helix, onAuthChange, signedInUser, TwitchApiError } from './twitch-auth.ts';
import type { Emit } from './types.ts';

export interface Outcome {
  id: string;
  title: string;
  color: string;
  users: number;
  points: number;
}

export interface Prediction {
  id: string;
  title: string;
  status: 'ACTIVE' | 'LOCKED' | 'RESOLVED' | 'CANCELED';
  outcomes: Outcome[];
  windowSeconds: number;
  createdAt: string;
  lockedAt: string | null;
  endedAt: string | null;
  winningOutcomeId: string | null;
}

export interface PredictionEvent {
  type: 'prediction';
  prediction: Prediction | null;
  error?: string;
}

const LIVE_POLL_MS = 3000;
const IDLE_POLL_MS = 60_000; // picks up predictions started from Twitch itself

export const LIMITS = { titleMax: 45, outcomeMax: 25, minOutcomes: 2, maxOutcomes: 10, minWindow: 30, maxWindow: 1800 };

let emit: Emit = () => {};
let current: Prediction | null = null;
let timer: NodeJS.Timeout | undefined;

function convert(p: any): Prediction {
  return {
    id: p.id,
    title: p.title,
    status: p.status,
    outcomes: (p.outcomes ?? []).map((o: any) => ({
      id: o.id,
      title: o.title,
      color: o.color,
      users: o.users ?? 0,
      points: o.channel_points ?? 0,
    })),
    windowSeconds: p.prediction_window,
    createdAt: p.created_at,
    lockedAt: p.locked_at ?? null,
    endedAt: p.ended_at ?? null,
    winningOutcomeId: p.winning_outcome_id ?? null,
  };
}

const isOpen = (p: Prediction | null) => p?.status === 'ACTIVE' || p?.status === 'LOCKED';

function publish(error?: string) {
  emit({ type: 'prediction', prediction: current, error } as PredictionEvent);
}

function schedule() {
  clearTimeout(timer);
  if (!signedInUser()) return;
  timer = setTimeout(refreshNow, isOpen(current) ? LIVE_POLL_MS : IDLE_POLL_MS);
}

export async function refreshNow(): Promise<void> {
  const user = signedInUser();
  if (!user) {
    current = null;
    publish();
    return;
  }
  try {
    const data = await helix('GET', `/predictions?broadcaster_id=${user.userId}&first=1`);
    const latest = data.data?.[0] ? convert(data.data[0]) : null;
    // Keep showing a finished prediction until a new one starts.
    current = latest;
    publish();
  } catch (err) {
    publish(friendly(err));
  }
  schedule();
}

export const currentPrediction = () => current;

function friendly(err: unknown): string {
  const e = err as TwitchApiError;
  if (e.status === 403) return 'Twitch said no: predictions need an Affiliate or Partner channel.';
  if (e.status === 401) return 'Twitch sign-in is missing the predictions permission. Disconnect and connect again.';
  return e.message || 'Twitch request failed.';
}

export interface NewPrediction {
  title: string;
  outcomes: string[];
  windowSeconds: number;
}

/** Checks the form; returns an error message or null. */
export function checkNewPrediction(p: NewPrediction): string | null {
  const title = p.title?.trim() ?? '';
  const outcomes = (p.outcomes ?? []).map((o) => String(o).trim()).filter(Boolean);
  if (!title) return 'Give the prediction a question.';
  if (title.length > LIMITS.titleMax) return `The question can be at most ${LIMITS.titleMax} characters.`;
  if (outcomes.length < LIMITS.minOutcomes) return 'Add at least two answers.';
  if (outcomes.length > LIMITS.maxOutcomes) return `At most ${LIMITS.maxOutcomes} answers.`;
  if (outcomes.some((o) => o.length > LIMITS.outcomeMax)) return `Each answer can be at most ${LIMITS.outcomeMax} characters.`;
  if (new Set(outcomes.map((o) => o.toLowerCase())).size !== outcomes.length) return 'Two answers are the same.';
  const w = Number(p.windowSeconds);
  if (!Number.isInteger(w) || w < LIMITS.minWindow || w > LIMITS.maxWindow) return 'Voting time must be 30 seconds to 30 minutes.';
  return null;
}

export async function startPrediction(p: NewPrediction): Promise<Prediction> {
  const user = signedInUser();
  if (!user) throw new Error('Connect your Twitch account first.');
  const problem = checkNewPrediction(p);
  if (problem) throw new Error(problem);
  try {
    const data = await helix('POST', '/predictions', {
      broadcaster_id: user.userId,
      title: p.title.trim(),
      outcomes: p.outcomes.map((o) => o.trim()).filter(Boolean).map((title) => ({ title })),
      prediction_window: Number(p.windowSeconds),
    });
    current = convert(data.data[0]);
    publish();
    schedule();
    return current;
  } catch (err) {
    throw new Error(friendly(err));
  }
}

export async function endPrediction(action: 'lock' | 'resolve' | 'cancel', winningOutcomeId?: string): Promise<Prediction> {
  const user = signedInUser();
  if (!user) throw new Error('Connect your Twitch account first.');
  if (!current || !isOpen(current)) throw new Error('There is no running prediction.');
  const status = { lock: 'LOCKED', resolve: 'RESOLVED', cancel: 'CANCELED' }[action];
  if (action === 'resolve' && !current.outcomes.some((o) => o.id === winningOutcomeId)) {
    throw new Error('Pick which answer won.');
  }
  try {
    const data = await helix('PATCH', '/predictions', {
      broadcaster_id: user.userId,
      id: current.id,
      status,
      ...(action === 'resolve' ? { winning_outcome_id: winningOutcomeId } : {}),
    });
    current = convert(data.data[0]);
    publish();
    schedule();
    return current;
  } catch (err) {
    throw new Error(friendly(err));
  }
}

export function initPredictions(emitter: Emit) {
  emit = emitter;
  onAuthChange(() => {
    clearTimeout(timer);
    refreshNow();
  });
}
