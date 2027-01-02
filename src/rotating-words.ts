// Only editable settings survive a restart. Speech counts stay in this profile's current window.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ForbiddenEvent } from './forbidden.ts';
import type { VoiceLine } from './voice.ts';
import { words as tokens } from './voice-core.ts';

const defaults = {
  words: 'roll heal boss dodge flask run hit jump sword death'.split(' '),
  title: 'SAY ANY OF THESE = DEATH', minutes: 5, color: '#ff8273',
};

function validate(input: any): typeof defaults {
  if (!Array.isArray(input?.words) || !input.words.length || input.words.length > 10)
    throw new Error('Choose 1 to 10 words.');
  const words = input.words.map((value: unknown) => {
    const parts = typeof value === 'string' ? tokens(value) : [];
    if (parts.length !== 1 || parts[0].length > 16) throw new Error('Use single words up to 16 characters long.');
    return parts[0];
  });
  if (new Set(words).size !== words.length) throw new Error('Remove any repeated words.');
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 64 || /[\p{Cc}\p{Cf}]/u.test(input.title))
    throw new Error('Enter a title with 1 to 64 characters.');
  if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 60)
    throw new Error('Choose a whole number of minutes from 1 to 60.');
  if (typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) throw new Error('Choose an accent color.');
  return { words, title: input.title.trim(), minutes: input.minutes, color: input.color };
}

export function rotatingWords(dir: string, canListen: () => boolean, publish: (event: ForbiddenEvent) => void,
    commands: () => readonly string[] = () => []) {
  const reserved = new Set<string>();
  try {
    const phrases = JSON.parse(readFileSync(join(dir, 'protected-commands.json'), 'utf8'));
    if (Array.isArray(phrases)) for (const phrase of phrases) {
      if (typeof phrase === 'string') for (const word of tokens(phrase)) reserved.add(word);
    }
  } catch { /* Optional profile-specific phrases. */ }
  const replacements = ['shield', 'blade', 'rune', 'armor', 'magic', 'dragon', 'knight', 'castle', 'fire', 'grace', ...defaults.words];
  let protectedWords = new Set(reserved);
  const file = join(dir, 'rotating-words.json');
  let config = defaults;
  try { config = validate(JSON.parse(readFileSync(file, 'utf8'))); } catch { /* Use defaults. */ }
  let words = config.words.slice();
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  let revision = randomUUID(), hit = '';
  let started = 0, next = 0, last = 0, until = 0;
  let timer: NodeJS.Timeout | undefined;

  const state = () => ({ type: 'forbidden-state' as const, running: !!next });
  function stop() {
    if (!next) return;
    clearInterval(timer);
    next = last = until = 0;
    seen.clear();
    counts.clear();
    publish(state());
  }
  function beginWindow(now: number) {
    started = now;
    next = now + config.minutes * 60_000;
    counts.clear();
  }
  function protectCommands() {
    protectedWords = new Set(reserved);
    for (const phrase of commands()) for (const word of tokens(phrase)) protectedWords.add(word);
    for (const word of protectedWords) counts.delete(word);
    if (protectedWords.has(hit)) hit = '';
    if (!words.some(word => protectedWords.has(word)) && words.length === config.words.length) return;
    const available = replacements.filter(word => !protectedWords.has(word) && !words.includes(word));
    words = words.map(word => protectedWords.has(word) ? available.shift() || '' : word).filter(Boolean);
    while (words.length < config.words.length && available.length) words.push(available.shift()!);
    revision = randomUUID();
  }
  function check() {
    protectCommands();
    const now = Date.now();
    if (!canListen() || (next && now < started)) stop();
    else if (!next) {
      beginWindow(now);
      timer = setInterval(check, 1000);
      timer.unref?.();
      publish(state());
    } else if (now >= next) {
      // Map order breaks ties in favour of the first word heard.
      let best = '', high = 0;
      for (const [word, n] of counts) {
        if (n > high) { high = n; best = word; }
      }
      if (best) {
        words = [...words.slice(1), best];
        revision = randomUUID();
      }
      beginWindow(now);
    }
    return now;
  }
  function snapshot() {
    const now = check();
    return { ...config, words: words.slice(), running: !!next, next, hit: now < until ? hit : '', revision };
  }
  function control(body: any) {
    const now = check();
    if (body?.op !== 'save') throw new Error('Choose Save.');
    if (body.revision !== revision) throw new Error('The words changed. Reload before saving.');
    const updated = validate({ ...config, ...body });
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file + '.tmp', JSON.stringify(updated), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch { throw new Error('Could not save the words. Check the profile folder.'); }
    const changed = updated.words.join(' ') !== config.words.join(' ');
    const reset = changed || updated.minutes !== config.minutes;
    config = updated;
    if (changed) words = config.words.slice();
    if (next && reset) beginWindow(now);
    revision = randomUUID();
    return snapshot();
  }
  function hear(line: VoiceLine) {
    if (line.stage !== 'final') return;
    const now = check();
    const { sentence, t } = line;
    if (!next || !Number.isSafeInteger(t) || t <= started || t <= last || t > now || now - t > 15_000 ||
        !/^[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{1,40}$/.test(sentence) || seen.has(sentence)) return;
    last = t;
    seen.add(sentence);
    if (seen.size > 512) seen.delete(seen.values().next().value!);
    if (line.tts !== false) return;
    let match = '';
    for (const word of tokens(line.text)) {
      if (protectedWords.has(word)) continue;
      if (words.includes(word)) match ||= word;
      else if (word.length <= 16 && (counts.size < 10_000 || counts.has(word)))
        counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    if (!match || t < until) return;
    hit = match;
    until = now + 5000;
    publish({ type: 'forbidden-hit', sentence, t, trigger: 'death' });
  }
  return { snapshot, state, hear, check, stop, control };
}
