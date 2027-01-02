// A small declarative language. Viewer data is substituted once as text and
// cannot choose operations, variable names, destinations or code to run.
import { randomUUID } from 'node:crypto';
import { checkRecovery, readSaved } from './migration-store.ts';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const events = ['manual', 'chat', 'mention', 'command', 'follow', 'sub', 'resub', 'gift', 'raid', 'bits', 'superchat', 'member', 'reward', 'obs', 'external', 'timer'];
const queues = ['main', 'alerts', 'music', 'background'];
const sounds = ['bell', 'chime', 'pop', 'success'];
const platforms = ['twitch', 'youtube', 'kick', 'tiktok'];
const builtins = ['user', 'platform', 'message', 'amount', 'kind', 'channel', 'command'];
const operators = ['eq', 'contains', 'gte', 'lte', 'ne'];
export const automationSchema = {
  version: 1, events, platforms, builtins, operators, queues, sounds, scopes: ['profile', 'viewer'],
  steps: ['notify', 'draft', 'moderators', 'alert', 'sound', 'wait', 'if', 'branch', 'repeat', 'set', 'append', 'add', 'multiply', 'push', 'put'],
  limits: { actions: 50, steps: 20, variables: 100, waitMs: 10000, totalWaitMs: 30000, queue: 50, history: 40,
    nesting: 3, repeats: 10, expandedSteps: 100, timerSeconds: [10, 86400], cooldownSeconds: 86400, viewers: 1000, viewerKeys: 12,
    streamCuesPerFiveSeconds: 8 },
  example: {
    name: 'Count greetings', trigger: { type: 'command', value: '!hello' },
    steps: [{ type: 'add', key: 'greetings', value: 1 }, { type: 'notify', text: 'Hello {user}! Greeting number {greetings}.' }],
  },
  context: { user: 'viewer_01', platform: 'twitch', message: '!hello', amount: 25, channel: 'example' },
};
export type AutomationCue =
  | { type: 'alert'; text: string }
  | { type: 'draft'; text: string }
  | { type: 'moderators'; text: string }
  | { type: 'sound'; sound: string };
type Step =
  | AutomationCue
  | { type: 'notify'; text: string }
  | { type: 'repeat'; count: number; steps: Step[] }
  | { type: 'branch'; key: string; op: string; value: string; then: Step[]; else: Step[] }
  | { type: 'wait'; ms: number }
  | { type: 'if'; key: string; op: string; value: string }
  | { type: 'set' | 'append'; key: string; value: string }
  | { type: 'push'; key: string; value: string }
  | { type: 'put'; key: string; field: string; value: string }
  | { type: 'add' | 'multiply'; key: string; value: number | string };
type Draft = {
  name: string; queue?: string; scope?: 'profile' | 'viewer'; cooldownSeconds?: number;
  trigger: { type: string; platform?: string; value?: string }; steps: Step[];
};
type Action = Draft & { id: string; enabled: boolean };
type Values = Record<string, string | number>;
// Internal routing only. IDs must never become {template} fields.
const account = Symbol('account');
type Context = Values & { [account]?: string };
type Lane = {
  name: string; pending: number; dropped: number; tail: Promise<void>; controller: AbortController;
  pause?: { promise: Promise<void>; resolve: () => void };
};
type Run = {
  id: string; name: string; time: number; test: boolean; status: string;
  notices: string[]; changes: Values; detail: string;
  cues: AutomationCue[]; trace: string[]; queue: string;
};

function fields(obj: any, allowed: string[]) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected an object.');
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) throw new Error('Unsupported field: ' + key);
}
function text(s: unknown, max = 300, empty = false): string {
  if (typeof s !== 'string' || (!empty && !s.trim()) || s.length > max || /[\u0000-\u001f]/.test(s))
    throw new Error('Use a single line of text up to ' + max + ' characters.');
  return s;
}
function keyName(key: unknown, writable = true): string {
  if (typeof key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(key) || Object.hasOwn(Object.prototype, key))
    throw new Error('Start variable names with a letter and use up to 32 letters, numbers or underscores.');
  if (writable && builtins.includes(key)) throw new Error('Choose a different variable name. ' + key + ' is read-only.');
  return key;
}
function number(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER)
    throw new Error('Use a finite number within the safe range.');
  return n;
}

export function validateAutomation(raw: any): Draft {
  fields(raw, ['name', 'queue', 'scope', 'cooldownSeconds', 'trigger', 'steps']);
  if (raw.cooldownSeconds !== undefined && (!Number.isInteger(raw.cooldownSeconds) || raw.cooldownSeconds < 0 || raw.cooldownSeconds > 86400))
    throw new Error('Choose a cooldown between 0 and 86400 seconds.');
  if (raw.queue !== undefined && !queues.includes(raw.queue)) throw new Error('Choose a supported queue.');
  const name = text(raw.name, 60).trim();
  const trigger = raw.trigger;
  fields(trigger, ['type', 'platform', 'value']);
  if (!events.includes(trigger.type)) throw new Error('Choose a supported event.');
  if (raw.scope !== undefined && !automationSchema.scopes.includes(raw.scope)) throw new Error('Choose a supported variable scope.');
  if (raw.scope === 'viewer' && !['chat','command','mention'].includes(trigger.type))
    throw new Error('Per-viewer variables require a chat, command or mention trigger.');
  if (trigger.platform !== undefined && !platforms.includes(trigger.platform)) throw new Error('Choose a supported platform.');
  if (trigger.value !== undefined) text(trigger.value, 100, true);
  if (trigger.type === 'command' && !/^![\p{L}\p{N}_-]{1,30}$/u.test(trigger.value || '')) throw new Error('Choose a command like !hello.');
  if (['timer', 'obs'].includes(trigger.type) && trigger.platform) throw new Error('This event does not have a platform.');
  if (trigger.type === 'timer' && (!/^\d+$/.test(trigger.value ?? '') || +trigger.value < 10 || +trigger.value > 86400))
    throw new Error('Set the timer interval to 10–86400 seconds.');
  let count = 0;
  function validateSteps(list: any, depth = 0, optional = false): Step[] {
    if (!Array.isArray(list) || (!optional && !list.length) || (count += list.length) > 20) throw new Error('Use 1 to 20 steps, including nested steps.');
    if (list.length && depth > 3) throw new Error('Nest at most three levels.');
    return list.map((step: any): Step => {
      switch (step?.type) {
        case 'branch':
          fields(step, ['type', 'key', 'op', 'value', 'then', 'else']);
          if (!operators.includes(step.op)) throw new Error('Choose a comparison.');
          return { type: step.type, key: keyName(step.key, false), op: step.op, value: text(step.value, 300, true),
            then: validateSteps(step.then, depth + 1), else: validateSteps(step.else ?? [], depth + 1, true) };
        case 'repeat':
          fields(step, ['type', 'count', 'steps']);
          if (!Number.isInteger(step.count) || step.count < 1 || step.count > 10) throw new Error('Repeat 1–10 times.');
          return { type: step.type, count: step.count, steps: validateSteps(step.steps, depth + 1) };
        case 'sound':
          fields(step, ['type', 'sound']);
          if (!sounds.includes(step.sound) && !(typeof step.sound === 'string' && /^clip-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(step.sound)))
            throw new Error('Choose a preset or a saved soundboard clip.');
          return { type: step.type, sound: step.sound };
        case 'draft':
        case 'moderators':
        case 'alert':
        case 'notify':
          fields(step, ['type', 'text']);
          return { type: step.type, text: text(step.text) };
        case 'wait':
          fields(step, ['type', 'ms']);
          if (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 10000)
            throw new Error('Use 0–10000 ms per delay and at most 30000 ms in total.');
          return { type: step.type, ms: step.ms };
        case 'if':
          fields(step, ['type', 'key', 'op', 'value']);
          if (!operators.includes(step.op)) throw new Error('Choose a comparison.');
          return { type: step.type, key: keyName(step.key, false), op: step.op, value: text(step.value, 300, true) };
        case 'set':
        case 'append':
        case 'push':
          fields(step, ['type', 'key', 'value']);
          return { type: step.type, key: keyName(step.key), value: text(step.value, 300, true) };
        case 'put':
          fields(step, ['type', 'key', 'field', 'value']);
          return { type: step.type, key: keyName(step.key), field: keyName(step.field, false), value: text(step.value, 300, true) };
        case 'add':
        case 'multiply':
          fields(step, ['type', 'key', 'value']);
          return { type: step.type, key: keyName(step.key), value: typeof step.value === 'string'
            ? text(step.value, 60) : number(step.value) };
        default: throw new Error('Choose a supported step.');
      }
    });
  }
  const steps = validateSteps(raw.steps);
  function cost(list: Step[], wait: boolean): number {
    let sum = 0;
    for (const step of list) {
      sum += wait ? step.type === 'wait' ? step.ms : 0 : 1;
      if (step.type === 'repeat') sum += step.count * cost(step.steps, wait);
      if (step.type === 'branch') sum += Math.max(cost(step.then, wait), cost(step.else, wait));
    }
    return sum;
  }
  if (cost(steps, true) > 30000) throw new Error('Use at most 30000 ms of delays including repeats.');
  if (cost(steps, false) > 100) throw new Error('Use at most 100 steps including repeats.');
  return { name, ...(raw.queue ? { queue: raw.queue } : {}), ...(raw.scope ? { scope: raw.scope } : {}),
    ...(raw.cooldownSeconds !== undefined ? { cooldownSeconds: raw.cooldownSeconds } : {}), trigger: { ...trigger }, steps };
}

function contextOf(event: any, channel = ''): Context {
  const message = Array.isArray(event.parts)
    ? event.parts.map((p: any) => p.text ?? p.alt ?? '').join('') : event.message;
  const kind = event.type === 'activity'
    ? event.kind === 'cheer' ? 'bits' : event.kind === 'gift-bomb' ? 'gift'
    : event.platform === 'youtube' && ['sub', 'resub'].includes(event.kind) ? 'member' : event.kind
    : event.kind || event.type;
  const source: Record<string, unknown> = {
    message, kind, channel: channel || event.channel, amount: event.count ?? event.amount ?? event.months,
    command: String(message ?? '').trim().split(/\s+/, 1)[0],
  };
  const values: Context = {};
  if (platforms.includes(event.platform) && typeof event.userId === 'string' && /^[\w-]{1,100}$/.test(event.userId))
    values[account] = event.platform + ':' + event.userId;
  for (const key of builtins) {
    const value = source[key] ?? event[key];
    values[key] = String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 500);
  }
  if (kind === 'bits' || kind === 'superchat') {
    const amount = String(values.amount).replace(/,/g, '').match(/[\d.]+/)?.[0];
    if (amount && Number.isFinite(Number(amount))) values.amount = amount;
  }
  return values;
}

function chatRules(actions: Action[]) {
  return actions.filter(a => a.enabled && ['chat', 'command', 'mention'].includes(a.trigger.type)).map(action => {
    const value = action.trigger.value?.trim().toLowerCase() || '';
    return { action, value, alias: value.replace(/^@/, '') };
  });
}

function passes(left: string, op: string, right: string) {
  if (op === 'eq') return left === right;
  if (op === 'ne') return left !== right;
  if (op === 'contains') return left.toLowerCase().includes(right.toLowerCase());
  if (!left.trim() || !right.trim()) return false;
  return op === 'gte' ? Number(left) >= Number(right) : Number(left) <= Number(right);
}

export function createAutomations(dir: string, profile: string, notify?: (text: string) => void, onCue?: (cue: AutomationCue) => void) {
  const path = join(dir, 'automations.json');
  let revision = randomUUID();
  let actions: Action[] = [];
  let variables: Values = {};
  const byViewer = new Map<string, Values>();
  const empty: Values = {};
  const history: Run[] = [];
  let damaged = false;
  let pending = 0;
  let dropped = 0;
  let dirty = false;
  let saveTimer: NodeJS.Timeout | undefined;
  let saveError = '';
  const lanes = new Map<string, Lane>(queues.map(name => [name, { name, tail: Promise.resolve(), pending: 0, dropped: 0, controller: new AbortController() }]));
  const timers = new Map<Action, number>();
  const cooldowns = new WeakMap<Action, number>();
  const cueTimes: number[] = [];
  const controller = new AbortController();
  const { signal } = controller;

  let stored: string | null = null;
  try {
    stored = readSaved(path);
    if (stored !== null) {
      const saved = JSON.parse(stored);
      if (saved.version !== 1 || !Array.isArray(saved.actions) || saved.actions.length > 50) throw new Error();
      const restored = saved.actions.map(({ id, enabled, ...draft }: Action) => {
        if (typeof id !== 'string' || typeof enabled !== 'boolean') throw new Error();
        return { id, enabled, ...validateAutomation(draft) };
      });
      function restore(raw: Values, max: number): Values {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > max) throw new Error();
        return Object.fromEntries(Object.entries(raw).map(([k, v]) => [keyName(k), typeof v === 'number' ? number(v) : text(v, 500, true)]));
      }
      variables = restore(saved.variables, 100);
      const people = Object.entries<Values>(saved.viewers ?? {});
      if (people.length > automationSchema.limits.viewers) throw new Error();
      for (const [id, values] of people) {
        if (!/^(twitch|youtube|kick|tiktok):[\w-]{1,100}$/.test(id)) throw new Error();
        byViewer.set(id, restore(values, automationSchema.limits.viewerKeys));
      }
      actions = restored;
    }
  } catch {
    damaged = true;
    console.warn('Invalid automations.json. Automations are paused and the file was left untouched.');
  }

  let rules = chatRules(actions);
  function serialize(next: Action[], values: Values) {
    return JSON.stringify({ version: 1, actions: next, variables: values, viewers: Object.fromEntries(byViewer) });
  }
  function save(next: Action[], values: Values) {
    checkRecovery(dir);
    if (signal.aborted || damaged) throw new Error('Automations are paused.');
    mkdirSync(dir, { recursive: true });
    const json = serialize(next, values);
    writeFileSync(path + '.tmp', json);
    renameSync(path + '.tmp', path);
    publish(next, values, json);
  }
  function prepareImport(drafts: Draft[]) {
    state();
    const next = [...actions, ...drafts.map(draft => ({ ...validateAutomation(draft), id: randomUUID(), enabled: false }))];
    if (signal.aborted || next.length > 50) throw new Error('Reopen Automations and check the available space.');
    const after = serialize(next, variables);
    const nextRevision = randomUUID();
    return { name: 'automations.json' as const, before: stored, after, apply() {
      publish(next, variables, after);
      revision = nextRevision;
    } };
  }
  function publish(next: Action[], values: Values, json: string) {
    stored = json;
    if (next !== actions) {
      rules = chatRules(next);
      for (const action of timers.keys()) if (!next.includes(action)) timers.delete(action);
    }
    actions = next;
    variables = values;
    dirty = false;
    saveError = '';
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  // Bursts of messages update memory in queue order. Batch disk writes so
  // a busy channel cannot force a synchronous file write on every message.
  function flush() {
    saveTimer = undefined;
    if (!dirty) return;
    try { save(actions, variables); }
    catch {
      saveError = 'Variable changes could not be saved. Check the profile folder.';
      console.warn(saveError);
    }
  }
  function stop() {
    clearTimeout(saveTimer);
    flush();
    controller.abort();
    for (const lane of lanes.values()) lane.pause?.resolve();
  }
  function state() {
    if (damaged) throw new Error('Check automations.json. The saved file could not be loaded.');
    return { profile, revision, actions, variables, history, pending, dropped, saveError, viewerCount: byViewer.size,
      queues: Array.from(lanes.values(), ({ name, pending, dropped, pause }) => ({ name, pending, dropped, paused: !!pause })) };
  }

  async function execute(action: Draft, context: Context, test: boolean, valid: () => boolean, sandbox?: Values, cancel = signal): Promise<Run> {
    const record: Run = { id: randomUUID(), name: action.name, time: Date.now(), test, status: 'completed', notices: [], changes: {}, detail: '',
      trace: [], cues: [], queue: action.queue ?? 'main' };
    const personal = action.scope === 'viewer';
    const id = context[account];
    const current = () => personal ? (!test && id && byViewer.get(id)) || empty : variables;
    const maxKeys = personal ? automationSchema.limits.viewerKeys : automationSchema.limits.variables;
    let base = sandbox ?? current();
    const vars = { ...base };
    const read = (key: string) => String(Object.hasOwn(context, key) ? context[key] : Object.hasOwn(vars, key) ? vars[key] : '');
    const fill = (s: string) => s.replace(/\{(\w+)(?:\.(\w+))?\}/g, (_, key, field) => {
      if (!field) return read(key);
      try {
        const obj = JSON.parse(read(key));
        return obj && typeof obj === 'object' && Object.hasOwn(obj, field) ? String(obj[field]) : '';
      } catch { return ''; }
    }).slice(0, 500);
    try {
      if (personal && !test && !id) throw new Error('This viewer has no stable account ID.');
      const remaining = action.steps.slice().reverse();
      while (remaining.length) {
        const step = remaining.pop()!;
        if (!valid() || signal.aborted) { record.status = 'cancelled'; break; }
        record.trace.push(step.type);
        if (step.type === 'repeat') {
          record.trace[record.trace.length - 1] += ' × ' + step.count;
          for (let i = 0; i < step.count; i++) remaining.push(...step.steps.slice().reverse());
        } else if (step.type === 'wait') {
          record.trace[record.trace.length - 1] += ' ' + step.ms + ' ms';
          if (!test) await delay(step.ms, undefined, { signal: cancel });
          // Other queues may have committed while this one slept. Never
          // overwrite a concurrent change with an older copy of the profile.
          const latest = current();
          if (!test && base !== latest) {
            for (const key of Object.keys(record.changes)) {
              if (latest[key] !== base[key]) throw new Error('Another queue changed ' + key + ' during a delay. Use the same queue for shared counters.');
            }
            Object.assign(vars, latest, record.changes);
            base = latest;
          }
        } else if (step.type === 'alert' || step.type === 'sound' || step.type === 'draft' || step.type === 'moderators') {
          // A draft is only a suggestion for manual review in the composer.
          // The engine never selects an account, a destination or a send operation.
          const cue: AutomationCue = step.type === 'sound' ? step : { type: step.type, text: fill(step.text) };
          if (cue.type !== 'sound' && !cue.text.trim()) throw new Error('The cue produced empty text.');
          record.cues.push(cue);
          if (!test) {
            if (!onCue) throw new Error('Stream cues are unavailable.');
            const now = Date.now();
            while (cueTimes.length && cueTimes[0] <= now - 5000) cueTimes.shift();
            if (cueTimes.length >= automationSchema.limits.streamCuesPerFiveSeconds)
              throw new Error('Cue limit reached. Add a cooldown or delay. Up to 8 cues can run in 5 seconds.');
            cueTimes.push(now);
            onCue(cue);
          }
        } else if (step.type === 'notify') {
          const line = fill(step.text);
          record.notices.push(line);
          if (!test) notify?.(line);
        } else if (step.type === 'if' || step.type === 'branch') {
          const pass = passes(read(step.key), step.op, fill(step.value));
          record.trace[record.trace.length - 1] += ' ' + step.key + ' ' + step.op + ' → ' + (pass ? 'yes' : 'no');
          if (step.type === 'branch') remaining.push(...(pass ? step.then : step.else).slice().reverse());
          else if (!pass) {
            record.status = 'stopped';
            record.detail = 'Condition not met for ' + step.key;
            break;
          }
        } else {
          const before = read(step.key);
          if (step.type === 'set') vars[step.key] = fill(step.value);
          else if (step.type === 'append') vars[step.key] = (before + fill(step.value)).slice(0, 500);
          else if (step.type === 'push' || step.type === 'put') {
            const list = step.type === 'push';
            const data = JSON.parse(before || (list ? '[]' : '{}'));
            if (!data || typeof data !== 'object' || Array.isArray(data) !== list) throw new Error('Choose a compatible list or object variable.');
            if (step.type === 'push') data.push(fill(step.value));
            else data[step.field] = fill(step.value);
            vars[step.key] = text(JSON.stringify(data), 500);
          } else {
            const amount = typeof step.value === 'string' ? fill(step.value).trim() : step.value;
            if (amount === '') throw new Error('Provide a number for ' + step.key + '.');
            vars[step.key] = number(step.type === 'multiply' ? Number(before) * Number(amount) : Number(before) + Number(amount));
          }
          if (Object.keys(vars).length > maxKeys) throw new Error('Use up to ' + maxKeys + ' variables in this scope.');
          record.changes[step.key] = vars[step.key];
          record.trace[record.trace.length - 1] += ' ' + step.key + ' → ' + String(vars[step.key]).slice(0, 80);
        }
      }
      if (!valid() || signal.aborted) record.status = 'cancelled';
      if (record.status !== 'cancelled' && Object.keys(record.changes).length) {
        if (Object.keys(vars).length > maxKeys) throw new Error('Use up to ' + maxKeys + ' variables in this scope.');
        if (sandbox) Object.assign(sandbox, record.changes);
        if (!test && action.trigger.type === 'manual') save(actions, vars);
        else if (!test) {
          if (personal && id) {
            if (!byViewer.has(id) && byViewer.size >= automationSchema.limits.viewers) throw new Error('Per-viewer storage is full.');
            byViewer.set(id, vars);
          } else variables = vars;
          dirty = true;
          saveTimer ??= setTimeout(flush, 500);
        }
      }
    } catch (err) {
      record.status = cancel.aborted ? 'cancelled' : 'failed';
      if (!cancel.aborted) record.detail = (err as Error).message;
    }
    if (!sandbox) {
      history.unshift(record);
      if (history.length > 40) history.pop();
    }
    return record;
  }

  function enqueue(action: Action, context: Context): Promise<Run> {
    const lane = lanes.get(action.queue ?? 'main')!;
    const cooling = (cooldowns.get(action) ?? 0) > Date.now();
    if (pending >= 50 || lane.pause || cooling) {
      dropped++;
      lane.dropped++;
      return Promise.reject(new Error(lane.pause ? 'This queue is paused.' : cooling ? 'Action cooldown active.' : 'The action queue is full.'));
    }
    if (action.cooldownSeconds) cooldowns.set(action, Date.now() + action.cooldownSeconds * 1000);
    pending++;
    lane.pending++;
    const cancel = AbortSignal.any([signal, lane.controller.signal]);
    const valid = () => !cancel.aborted && actions.includes(action) && action.enabled;
    const result = lane.tail.then(async () => {
      while (valid() && lane.pause) await lane.pause.promise;
      return execute(action, context, false, valid, undefined, cancel);
    });
    const done = () => { pending--; lane.pending--; };
    lane.tail = result.then(done, done);
    return result;
  }
  async function run(id: string, context: Values = {}, simulate = false) {
    const action = actions.find(a => a.id === id);
    if (!action || signal.aborted) throw new Error('Action unavailable.');
    const values = contextOf({ ...context, kind: action.trigger.type });
    if (simulate) return execute(action, values, true, () => true);
    if (!action.enabled || action.trigger.type !== 'manual') throw new Error('Choose an enabled manual action.');
    return enqueue(action, values);
  }
  type Dispatch = (action: Action, context: Context) => void;
  function dispatch(action: Action, values: Context) {
    void enqueue(action, values).catch(() => {});
  }
  function trigger(event: any, channel = '', send: Dispatch = dispatch) {
    if (!actions.length || signal.aborted || !event || event.hidden || event.banned || event.offStream || event.otherChannel || event.fromBomb) return;
    if (event.type === 'activity' || ['reward','obs','external'].includes(event.type)) {
      const values = contextOf(event, channel);
      const activity = event.type === 'activity';
      if (activity && !['follow','sub','resub','gift','raid','bits','superchat','member'].includes(String(values.kind))) return;
      for (const action of actions) {
        const { type, platform, value } = action.trigger;
        if (!action.enabled || type !== (activity ? values.kind : event.type) || (platform && platform !== values.platform)) continue;
        if (!activity && value?.trim() && ![event.value, event.rewardId].some(v => typeof v === 'string' && v.trim().toLowerCase() === value.trim().toLowerCase())) continue;
        send(action, values);
      }
      return;
    }
    if (event.type !== 'chat' || !rules.length) return;
    const values = contextOf(event, channel);
    // Share text normalization and Unicode tokenization across all matching rules.
    let message: string | undefined, command: string | undefined, channelName: string | undefined, words: string[] | undefined;
    for (const { action, value, alias } of rules) {
      const { type, platform } = action.trigger;
      if (platform && platform !== values.platform) continue;
      if (type === 'command') {
        command ??= String(values.command).toLowerCase();
        if (command !== value) continue;
      } else if (type === 'chat') {
        message ??= String(values.message).toLowerCase();
        if (!message.includes(value)) continue;
      } else if (value || !event.mention) {
        const name = value ? alias : (channelName ??= String(values.channel).toLowerCase().replace(/^@/, ''));
        message ??= String(values.message).toLowerCase();
        if (!name || !message.includes(name)) continue;
        words ??= message.split(/[^\p{L}\p{N}_-]+/u);
        if (!words.includes(name)) continue;
      }
      send(action, values);
    }
  }
  function tick(now = Date.now()) {
    if (signal.aborted) return;
    for (const action of actions) {
      if (!action.enabled || action.trigger.type !== 'timer') continue;
      const due = timers.get(action);
      if (due && now < due) continue;
      timers.set(action, now + Number(action.trigger.value) * 1000);
      if (due) dispatch(action, contextOf({ type: 'timer' }));
    }
  }
  async function rehearse(event: any, channel = '') {
    const matched: [Action, Context][] = [];
    trigger(event, channel, (action, values) => matched.push([action, values]));
    const sandbox = { ...variables };
    const viewer = {};
    const results: Run[] = [];
    for (const [action, values] of matched)
      results.push(await execute(action, values, true, () => true, action.scope === 'viewer' ? viewer : sandbox));
    return results;
  }
  async function update(body: any) {
    state();
    if (signal.aborted || body?.profile !== profile || body?.revision !== revision) throw new Error('Automations changed. Reopen Automations and try again.');
    const old = actions.find(a => a.id === body.id);
    if (body.action === 'validate') {
      validateAutomation(body.draft);
      return { valid: true };
    }
    if (body.action === 'queue') {
      const lane = lanes.get(body.queue);
      if (!lane || !['pause','resume','clear'].includes(body.operation)) throw new Error('Choose a queue and operation.');
      if (body.operation === 'clear') {
        lane.controller.abort();
        lane.controller = new AbortController();
        lane.pause?.resolve();
        if (lane.pause) lane.pause = Promise.withResolvers<void>();
      } else if (body.operation === 'resume') {
        lane.pause?.resolve();
        lane.pause = undefined;
      } else {
        lane.pause ??= Promise.withResolvers<void>();
      }
      return state();
    }
    if (body.action === 'clearViewers') {
      if (pending) throw new Error('Wait for running actions to finish first.');
      const backup = new Map(byViewer);
      byViewer.clear();
      try { save(actions, variables); }
      catch (error) {
        for (const [id, values] of backup) byViewer.set(id, values);
        throw error;
      }
      revision = randomUUID();
      return state();
    }
    if (body.action === 'test') {
      const draft = validateAutomation(body.draft);
      const values = contextOf({ ...body.context, kind: draft.trigger.type });
      const preview = await execute(draft, values, true, () => true);
      return { ...state(), preview };
    }
    if (body.action === 'run') {
      await run(body.id, body.context);
      return state();
    }
    if (body.action === 'forget') {
      if (pending) throw new Error('Wait for the queue to finish before clearing a variable.');
      const key = keyName(body.key);
      if (!Object.hasOwn(variables, key)) throw new Error('Variable not found.');
      const next = { ...variables };
      delete next[key];
      save(actions, next);
      revision = randomUUID();
      return state();
    }
    let next = [...actions];
    if (body.action === 'save') {
      if (body.id !== undefined && !old) throw new Error('Action not found.');
      const draft = validateAutomation(body.draft);
      const action = { ...draft, id: old?.id ?? randomUUID(), enabled: false };
      if (old) next[next.indexOf(old)] = action;
      else next.push(action);
      if (next.length > 50) throw new Error('Use up to 50 actions per profile.');
    } else if (old && body.action === 'toggle' && typeof body.enabled === 'boolean') {
      next[next.indexOf(old)] = { ...old, enabled: body.enabled };
    } else if (old && body.action === 'remove') next = next.filter(a => a !== old);
    else throw new Error('Choose an action to edit.');
    save(next, variables);
    revision = randomUUID();
    return state();
  }
  return { state, prepareImport, update, run, trigger, stop, tick, rehearse, availableActions: () => damaged ? [] : actions };
}
