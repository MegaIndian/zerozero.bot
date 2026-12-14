// Hearing a phrase: what speech to text really writes, and firing once per time it is said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanKeep, findPhrase, isNoise, PhraseSpotter, streamDay, words, unloop } from '../src/voice-core.ts';

const n = (text: string, phrase: string) => findPhrase(text, phrase).length;

test('TNT is heard however speech to text writes it', () => {
  // All of these came out of the real models for a spoken "TNT".
  for (const said of ['TNT', 'TNT.', 'T.N.T.', 'T and T', 'T & T', 'Tntt.', 'Open minecraft and then satnt', 'Open minecraft and then say t and t']) assert.equal(n(said, 'TNT'), 1, said);
  assert.equal(n('TNT TNT', 'tnt'), 2);
  assert.equal(n('Tnttnt.', 'tnt'), 2);
  assert.equal(n('I want a tent and a plant', 'TNT'), 0);
});

test('whole words only, with a little give on long ones', () => {
  assert.equal(n('Minecraft.', 'minecraft'), 1);
  assert.equal(n('spawn two creepers', 'creeper'), 1);
  assert.equal(n('that house is big', 'mouse'), 0);
  assert.equal(n('boxes everywhere', 'box'), 0);
  assert.equal(n('Press "x".', 'press x'), 1);
  assert.equal(n('press x and y', 'press x'), 1);
  assert.equal(n('press 1', 'press one'), 1);
  assert.equal(n('Pokémon time', 'pokemon'), 1);
  assert.deepEqual(words("Let's go!"), ['lets', 'go']);
  assert.equal(n('anything', '...'), 0);
});

const rules = [
  { id: 'tnt', phrases: ['TNT'] },
  { id: 'mine', phrases: ['mine'] },
  { id: 'mc', phrases: ['minecraft'] },
  { id: 'boss', phrases: ['boss'] },
  { id: 'fight', phrases: ['boss fight'] },
];

test('fires once while a sentence grows, and again for a second time it is said', () => {
  const s = new PhraseSpotter();
  assert.deepEqual(s.hear('a', 'TNT', 'talking', rules), []); // may be half a word
  assert.deepEqual(s.hear('a', 'TNT right', 'talking', rules), ['tnt']);
  assert.deepEqual(s.hear('a', 'T and T right here', 'talking', rules), []);
  assert.deepEqual(s.hear('a', 'TNT right here TNT', 'pause', rules), ['tnt']);
  assert.deepEqual(s.hear('a', 'TNT right here TNT', 'final', rules), []);
  assert.deepEqual(s.hear('b', 'TNT', 'pause', rules), ['tnt']);
});

test('a word the model takes back does not fire a second time', () => {
  const s = new PhraseSpotter();
  assert.deepEqual(s.hear('a', 'TNT', 'pause', rules), ['tnt']);
  assert.deepEqual(s.hear('a', 'tiny', 'talking', rules), []);
  assert.deepEqual(s.hear('a', 'TNT', 'final', rules), []);
});

test('the start of a longer word or phrase waits for the rest', () => {
  const s = new PhraseSpotter();
  assert.deepEqual(s.hear('a', 'mine', 'talking', rules), []);
  assert.deepEqual(s.hear('a', 'mine', 'talking', rules), []);
  assert.deepEqual(s.hear('a', 'minecraft', 'pause', rules), ['mc']);
  assert.deepEqual(s.hear('b', 'the boss', 'talking', rules), []);
  assert.deepEqual(s.hear('b', 'the boss fight', 'pause', rules), ['fight']);
  assert.deepEqual(s.hear('c', 'the boss', 'pause', rules), ['boss']);
});

test('one sentence can only fire a rule five times', () => {
  assert.equal(new PhraseSpotter().hear('a', 'TNT '.repeat(30), 'final', rules).length, 5);
});

test('keep times, stream days and noise', () => {
  assert.equal(cleanKeep(1), 1);
  assert.equal(cleanKeep(0), 0);
  assert.equal(cleanKeep('forever'), 0);
  assert.equal(cleanKeep(1e12), 52_560_000);
  assert.equal(streamDay(new Date(2026, 11, 13, 23, 0).getTime()), '2026-12-13');
  assert.equal(streamDay(new Date(2026, 11, 14, 2, 0).getTime()), '2026-12-13');
  assert.equal(streamDay(new Date(2026, 11, 14, 9, 0).getTime()), '2026-12-14');
  for (const s of ['[BLANK_AUDIO]', '(music)', 'you', 'Thank you.', '...', '']) assert.ok(isNoise(s), s);
  assert.ok(!isNoise('thank you for the raid'));
});

test('speech to text repeating itself mid-sentence is written once', () => {
  assert.equal(unloop('Open open open open'), 'Open');
  assert.equal(unloop('Open mine crew. Open mine crew. Open mine crew.'), 'Open mine crew.');
  assert.equal(unloop("Alright I'm going into the dragon boss now. Alright I'm going into the"), "Alright I'm going into the dragon boss now.");
  assert.equal(unloop('press X and then press Y'), 'press X and then press Y');
  assert.equal(unloop(''), '');
});
