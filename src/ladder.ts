// Challenge Ladder: an on-stream counter for "every time X happens, I go one rung up" challenges
// (the default is a hot-pepper ladder). Caught = one rung up, clean escape = one rung down.
// State and rungs are saved in the app-data folder so they survive a restart.
// Overlays and the app follow changes live through /api/ladder/events.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dataDir } from './settings.ts';

export interface Rung {
  name: string;
  /** Small text next to the name, e.g. "2.5k–8k SHU". */
  detail: string;
  color: string;
}

export interface LadderState {
  title: string;
  rungs: Rung[];
  /** Rungs climbed so far; the next rung is rungs[pos]. */
  pos: number;
  /** Total number of catches. */
  caught: number;
  /** What just happened, so overlays can animate it. */
  last: 'caught' | 'escape' | 'undo' | 'reset' | 'edit' | null;
  /** Changes on every update. */
  version: number;
}

export const DEFAULT_RUNGS: Rung[] = [
  { name: 'Banana', detail: '<500 SHU', color: '#f4d33a' },
  { name: 'Jalapeño', detail: '2.5k–8k SHU', color: '#3f9a3a' },
  { name: 'Serrano', detail: '10k–23k SHU', color: '#2a7a2c' },
  { name: 'Habanero', detail: '100k–350k SHU', color: '#ff8a1a' },
  { name: 'Ghost', detail: '~1M SHU', color: '#c4121c' },
];

const MAX_RUNGS = 10;
const MAX_UNDO = 50;
const file = () => join(dataDir(), 'ladder.json');

let state: LadderState = {
  title: 'Pepper Ladder',
  rungs: DEFAULT_RUNGS,
  pos: 0,
  caught: 0,
  last: null,
  version: 0,
};
const undo: Array<Pick<LadderState, 'pos' | 'caught'>> = [];
const listeners = new Set<ServerResponse>();

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

function cleanRungs(input: unknown): Rung[] {
  if (!Array.isArray(input)) return state.rungs;
  const rungs = input
    .slice(0, MAX_RUNGS)
    .map((r) => ({
      name: clean(r?.name, 24),
      detail: clean(r?.detail, 24),
      color: isColor(r?.color) ? r.color : '#888888',
    }))
    .filter((r) => r.name);
  return rungs.length ? rungs : state.rungs;
}

export async function loadLadder(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    state.title = clean(raw.title, 40) || state.title;
    state.rungs = cleanRungs(raw.rungs);
    state.pos = clampPos(Number(raw.pos) || 0);
    state.caught = Math.max(0, Number(raw.caught) || 0);
  } catch {
    /* first run: defaults */
  }
}

function clampPos(n: number) {
  return Math.max(0, Math.min(state.rungs.length, Math.trunc(n)));
}

function save() {
  const { title, rungs, pos, caught } = state;
  mkdir(dataDir(), { recursive: true })
    .then(() => writeFile(file(), JSON.stringify({ title, rungs, pos, caught }, null, 2), 'utf8'))
    .catch((err) => console.error('Could not save the ladder:', (err as Error).message));
}

function publish(last: LadderState['last']) {
  state.last = last;
  state.version++;
  save();
  const data = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of listeners) res.write(data);
}

function step(next: Pick<LadderState, 'pos' | 'caught'>, last: LadderState['last']) {
  undo.push({ pos: state.pos, caught: state.caught });
  if (undo.length > MAX_UNDO) undo.shift();
  state.pos = clampPos(next.pos);
  state.caught = Math.max(0, next.caught);
  publish(last);
}

const actions: Record<string, (body: Record<string, unknown>) => void> = {
  caught: () => {
    if (state.pos < state.rungs.length) step({ pos: state.pos + 1, caught: state.caught + 1 }, 'caught');
  },
  escape: () => {
    if (state.pos > 0) step({ pos: state.pos - 1, caught: state.caught }, 'escape');
  },
  undo: () => {
    const prev = undo.pop();
    if (!prev) return;
    state.pos = clampPos(prev.pos);
    state.caught = prev.caught;
    publish('undo');
  },
  reset: () => step({ pos: 0, caught: 0 }, 'reset'),
  set: (body) => {
    if (body.title !== undefined) state.title = clean(body.title, 40);
    if (body.rungs !== undefined) state.rungs = cleanRungs(body.rungs);
    if (body.pos !== undefined || body.caught !== undefined) {
      undo.push({ pos: state.pos, caught: state.caught });
      if (body.pos !== undefined) state.pos = Number(body.pos) || 0;
      if (body.caught !== undefined) state.caught = Math.max(0, Number(body.caught) || 0);
    }
    state.pos = clampPos(state.pos);
    publish('edit');
  },
};

/** Handles everything under /api/ladder. `canChange` is the server's same-origin check. */
export async function handleLadder(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  canChange: boolean,
  readBody: () => Promise<string>,
): Promise<void> {
  if (path === '/api/ladder/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ ...state, last: null })}\n\n`);
    listeners.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.delete(res);
    });
    return;
  }
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && path === '/api/ladder') return json(200, state);
  const action = actions[path.replace('/api/ladder/', '')];
  if (!action) return json(404, { error: 'Unknown request.' });
  if (!canChange) return json(403, { error: 'Not allowed.' });
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse((await readBody()) || '{}');
  } catch {
    return json(400, { error: 'Bad request.' });
  }
  action(body);
  json(200, state);
}
