// One local microphone challenge per profile. Only the list and interval survive a restart.
import { randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VoiceLine } from './voice.ts';

type Choice = { word: string; match: string; trigger: string; entry: string };
type Settings = { choices: Choice[]; intervalSeconds: number };
export type ForbiddenEvent =
  | { type: 'forbidden-state'; running: boolean }
  | { type: 'forbidden-hit'; sentence: string; t: number; trigger: string };

const MAX_AGE = 15_000; // The microphone splits a continuous sentence at 10 s.
const COOLDOWN = 2_000;
const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
  .replace(/['’]/gu, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

function parse(raw: any): Settings {
  const seconds = raw?.intervalSeconds;
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600)
    throw new Error('Use a whole number of seconds from 5 to 3600.');
  if (!Array.isArray(raw.list)) throw new Error('Enter one phrase per line.');
  const choices: Choice[] = [];
  const seen = new Set<string>();
  for (const [index, line] of raw.list.entries()) {
    if (typeof line !== 'string' || /[\r\n\u2028\u2029]/u.test(line)) throw new Error('Enter one phrase per line.');
    if (!line.trim()) continue;
    if (choices.length >= 5000) throw new Error('Use at most 5000 phrases.');
    const [phrase, route, extra] = line.split('|', 3);
    const word = phrase.trim().replace(/\s+/gu, ' ');
    const match = normalize(word);
    if (word.length > 120 || /[\p{Cc}\p{Cf}]/u.test(word) || !/[\p{L}\p{N}]/u.test(match))
      throw new Error(`Use a phrase with letters or digits and up to 120 characters on line ${index + 1}.`);
    if (seen.has(match)) throw new Error(`Remove the repeated phrase on line ${index + 1}.`);
    const id = route === undefined ? 'forbidden' : route.trim();
    if (extra !== undefined || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(id))
      throw new Error(`Check the trigger on line ${index + 1}. Start with a letter or digit and use up to 32 letters, digits, underscores or hyphens.`);
    const trigger = id.toLowerCase();
    choices.push({ word, match, trigger, entry: route === undefined ? word : `${word} | ${trigger}` });
    seen.add(match);
  }
  return { choices, intervalSeconds: seconds };
}

const editable = (s: Settings) => ({ list: s.choices.map(c => c.entry), intervalSeconds: s.intervalSeconds });

export function forbiddenChallenge(dir: string, enabled: () => boolean, publish: (event: ForbiddenEvent) => void) {
  const file = join(dir, 'forbidden.json');
  let settings: Settings = { choices: [], intervalSeconds: 60 };
  try { settings = parse(JSON.parse(readFileSync(file, 'utf8'))); } catch { /* Empty until saved. */ }
  let current: Choice | undefined;
  let deck: Choice[] = [];
  let previous = '';
  let startedAt = 0, endsAt = 0, revision = 0, hits = 0, quietUntil = 0, lastFinal = 0;
  let timer: NodeJS.Timeout | undefined;
  const sentences = new Set<string>();

  function save(next: Settings) {
    const tmp = file + '.tmp';
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(tmp, JSON.stringify(editable(next)), { mode: 0o600 });
      renameSync(tmp, file);
    } catch {
      try { rmSync(tmp, { force: true }); } catch { /* Keep the previous settings. */ }
      throw new Error('Could not save this list. Check the profile folder and try again.');
    }
    settings = next;
    deck = [];
    revision++;
  }

  // Recheck the microphone lease even without an open editor or overlay.
  // An early timer must schedule the remaining time instead of losing a turn.
  function schedule() {
    timer = setTimeout(() => {
      timer = undefined;
      check();
      if (current && !timer) schedule();
    }, Math.max(1, Math.min(1000, endsAt - Date.now())));
    timer.unref?.();
  }

  function next(now: number) {
    if (!deck.length) {
      deck = settings.choices.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      const last = deck.length - 1;
      if (deck[last].match === previous) {
        const j = randomInt(last);
        [deck[last], deck[j]] = [deck[j], deck[last]];
      }
    }
    current = deck.pop()!;
    previous = current.match;
    startedAt = now;
    endsAt = now + settings.intervalSeconds * 1000;
    revision++;
    clearTimeout(timer);
    schedule();
  }

  function stop() {
    if (!current) return;
    clearTimeout(timer);
    current = undefined;
    endsAt = 0;
    revision++;
    publish({ type: 'forbidden-state', running: false });
  }

  // Check wall time on every read and final too. A delayed timer cannot extend an old word.
  function check() {
    const now = Date.now();
    if (!enabled()) {
      stop();
      // Restarting the microphone reuses its window id and resets the sentence counter.
      // The next start still rejects any onset from the preceding listener.
      sentences.clear();
      lastFinal = 0;
    } else if (current && now < startedAt) stop();
    else if (current && now >= endsAt) next(now);
    return now;
  }

  function status() {
    const serverTime = check();
    return {
      running: !!current, intervalSeconds: settings.intervalSeconds, count: settings.choices.length,
      hits, endsAt, serverTime, revision, ...(!current && { list: settings.choices.map(c => c.entry) }),
    };
  }

  function overlay() {
    const serverTime = check();
    return { running: !!current, word: current?.word ?? '', trigger: current?.trigger ?? '',
      endsAt, serverTime, intervalSeconds: settings.intervalSeconds, hits };
  }

  function change(body: any) {
    const now = check();
    switch (body?.action) {
      case 'save':
        if (current) throw new Error('Stop the challenge before editing the list.');
        save(parse(body));
        break;
      case 'start':
        if (current) throw new Error('The challenge is already running.');
        if (settings.choices.length < 2) throw new Error('Save at least two different phrases.');
        if (!enabled()) throw new Error('Turn on Voice and choose Start listening first.');
        hits = 0;
        next(now);
        publish({ type: 'forbidden-state', running: true });
        break;
      case 'stop': stop(); break;
      case 'skip':
        if (!current) throw new Error('Start the challenge before skipping.');
        next(now);
        break;
      default: throw new Error('Choose Save, Start, Stop or Skip.');
    }
    return status();
  }

  function hear(line: VoiceLine) {
    if (!current || line.stage !== 'final') return;
    const now = check();
    const { sentence, t } = line;
    if (!current || !Number.isSafeInteger(t) || t <= startedAt || t <= lastFinal || t > now ||
        now - t > MAX_AGE || !/^[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{1,40}$/.test(sentence) ||
        sentences.has(sentence)) return;
    lastFinal = t;
    sentences.add(sentence);
    if (sentences.size > 512) sentences.delete(sentences.values().next().value!);
    if (line.tts !== false || t < quietUntil || !(' ' + normalize(line.text) + ' ').includes(' ' + current.match + ' ')) return;
    const { trigger } = current;
    hits++;
    quietUntil = now + COOLDOWN;
    next(now);
    publish({ type: 'forbidden-hit', sentence, t, trigger });
  }

  function state(): ForbiddenEvent {
    check();
    return { type: 'forbidden-state', running: !!current };
  }
  return { status, overlay, change, hear, state, stop, check };
}
