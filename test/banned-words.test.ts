// Banned words: what is caught, what is left alone, and what the rest of the app gets to see.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createProfile, setActive } from '../src/profiles.ts';
import { activityBanned, bannedSettings, cleanTerms, findBanned, handleListCommand, initBanned, maskText, reloadBanned, saveBanned, screen, screenName, tryText } from '../src/banned-words.ts';

let on = true;
let events: any[] = [];
await initBanned((e: any) => void events.push(e), () => on);

const msg = (text: string, more: any = {}): any => ({
  type: 'chat', platform: 'twitch', kind: 'message', id: '1', userId: '9', user: 'NightOwl', badges: [],
  parts: [{ type: 'text', text }], time: 1, ...more,
});
const textOf = (m: any) => m.parts.map((p: any) => p.text ?? p.alt).join('');
const save = (terms: string[], more = {}) => saveBanned({ terms, ...more });

beforeEach(async () => {
  on = true;
  setActive('stream');
  await reloadBanned();
  await save([]);
  events = [];
});

test('catches capitals, accents, stretched letters and look-alikes, as whole words', async () => {
  await save(['bad', 'ass', 'two words']);
  for (const t of ['BAD', 'so bád!', 'baaaad', 'b4d', 'a$$', 'TWO  words', 'two_words']) assert.ok(findBanned(t), t);
  for (const t of ['badge', 'class', 'as is', 'two', '']) assert.equal(findBanned(t), null, t);
});

test('a star catches longer words', async () => {
  await save(['dumb*', '*zzz']);
  assert.ok(findBanned('the dumbest'));
  assert.ok(findBanned('pizzzza') === null);
  assert.ok(findBanned('buzzz'));
});

test('a long run of one letter is checked quickly', async () => {
  await save(['a'.repeat(50) + 'b', 'l'.repeat(30) + 'x']);
  const t = Date.now();
  assert.equal(findBanned('a'.repeat(500)), null);
  assert.equal(findBanned('1'.repeat(500)), null);
  assert.ok(Date.now() - t < 1000);
});

test('hidden messages keep their text for the app and set nothing off', async () => {
  await save(['bad']);
  const r = screen(msg('!ask something bad'));
  assert.equal(r.quiet, true);
  assert.equal(r.message.hidden, 'bad');
  assert.equal(textOf(r.message), '!ask something bad');
  assert.deepEqual(screen(msg('all good')), { message: msg('all good'), quiet: false });
});

test('starred messages and paid messages show with the word starred out', async () => {
  await save(['bad'], { action: 'mask' });
  assert.equal(textOf(screen(msg('a bad day')).message), 'a *** day');
  await save(['bad'], { action: 'hide' });
  const paid = screen(msg('a bad day', { kind: 'highlight', amount: '$5.00' })).message;
  assert.equal(paid.hidden, undefined);
  assert.equal(textOf(paid), 'a *** day');
});

test('a banned word in a name hides it, unless names are not checked', async () => {
  await save(['owl*', '*owl']);
  assert.ok(screen(msg('hi')).message.hidden);
  assert.equal(screen(msg('hi', { kind: 'highlight' })).message.user, 'a viewer');
  await save(['*owl'], { checkNames: false });
  assert.equal(screen(msg('hi')).message.hidden, undefined);
});

test('only mods and the streamer change the list from chat, and the word is never repeated', async () => {
  await handleListCommand(msg('!banword nope'));
  assert.deepEqual(bannedSettings().terms, []);
  await handleListCommand(msg('!banword nope', { badges: ['Mod'] }));
  assert.deepEqual(bannedSettings().terms, ['nope']);
  await save(['nope'], { modsCanEdit: false });
  await handleListCommand(msg('!unbanword nope', { badges: ['Mod'] }));
  assert.deepEqual(bannedSettings().terms, ['nope']);
  await handleListCommand(msg('!unbanword nope', { badges: ['Streamer'] }));
  assert.deepEqual(bannedSettings().terms, []);
  assert.ok(events.length > 0 && !JSON.stringify(events).includes('nope'));
  assert.ok(screen(msg('!banword nope')).message.hidden);
});

test("a friend's chat is screened too, but !banword there is just a message", async () => {
  await save(['bad']);
  assert.ok(screen(msg('bad'), false).message.hidden);
  assert.equal(screen(msg('!banword nope'), false).message.hidden, undefined);
});

test('switched off in the profile, it changes nothing', async () => {
  await save(['bad']);
  on = false;
  assert.equal(findBanned('bad'), null);
  assert.equal(maskText('bad'), 'bad');
  assert.equal(screen(msg('bad')).message.hidden, undefined);
  assert.equal(screen(msg('!banword bad')).quiet, false);
});

test('each profile has its own list', async () => {
  await save(['bad']);
  setActive(createProfile({ label: 'Other words' }).id);
  await reloadBanned();
  assert.deepEqual(bannedSettings().terms, []);
  setActive('stream');
  await reloadBanned();
  assert.deepEqual(bannedSettings().terms, ['bad']);
});

test('cleans a pasted list and answers Try it', async () => {
  assert.deepEqual(cleanTerms('Bad, bad\n\n ** \ntwo   words'), ['Bad', 'two words']);
  await save(['bad'], { action: 'mask' });
  assert.deepEqual(tryText('bad day'), { shown: '*** day', hit: 'bad', action: 'mask' });
});

test('no message can keep the bot busy', async () => {
  await save(['lily', 'lilian', 'illicit', '*lily*', '*ass', ...Array.from({ length: 50 }, (_, i) => `*word${i}x*`)]);
  const t = Date.now();
  for (const line of ['|'.repeat(500), '1'.repeat(500), 'a'.repeat(500), '|1il!'.repeat(100), '\u3300'.repeat(500)]) {
    findBanned(line);
    maskText(line);
  }
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
  for (const hit of ['lily', 'L1LY', '|i|y', 'lllliiilly']) assert.ok(findBanned(hit), hit);
  assert.equal(findBanned('fill fall lil ill'), null);
});

test('invisible and look-alike characters do not hide a word', async () => {
  await save(['badword']);
  for (const t of ['bad\u200bword', 'bad\u2060word', 'bad\u00adword', 'b\u200dadword', 'b\u0430dword', 'b\u03b1dw\u03bfrd']) assert.equal(findBanned(t), 'badword', JSON.stringify(t));
  // Between a banned word and other letters, too, where it isn't part of the word.
  for (const t of ['hey\u200bbadword', 'badword\u200bx', 'x\u3164badword', '\u0392ADWORD']) assert.ok(findBanned(t), JSON.stringify(t));
  assert.equal(maskText('hey\u200bbadword'), 'hey\u200b*******');
  await save(['nazi', '\u03bb\u03bf\u03b3\u03bf\u03c2']);
  assert.ok(findBanned('\u039dAZI')); // Greek capital Nu
  for (const t of ['\u039b\u039f\u0393\u039f\u03a3', '\u03bb\u03bf\u03b3\u03bf\u03c2']) assert.ok(findBanned(t), t); // a Greek word, in capitals or not
  await save(['\u0441\u043b\u043e\u0432\u043e']); // a Russian word still matches itself
  assert.ok(findBanned('\u0421\u041b\u041e\u0412\u041e!'));
});

test('the stars land on the word, whatever is around it', async () => {
  await save(['badword', '*zzz', 'dumb*'], { action: 'mask' });
  assert.equal(maskText('\ufb03\ufb03 badword e\u0301\u0301\u0301\u0301'), '\ufb03\ufb03 ******* e\u0301\u0301\u0301\u0301');
  assert.equal(maskText(`\ufdfa badword${' e\u0301'.repeat(17)}`), `\ufdfa *******${' e\u0301'.repeat(17)}`);
  assert.equal(maskText('so dumbest buzzz ok'), 'so ******* ***** ok');
  assert.equal(maskText('😀 badword 😀 badword'), '😀 ******* 😀 *******');
});

test('names and Activity lines with a banned word stay off the stream', async () => {
  await save(['slur*']);
  assert.equal(screenName('slur_guy'), 'a viewer');
  assert.equal(screenName('NightOwl'), 'NightOwl');
  assert.equal(activityBanned({ user: 'slur_guy' }), true);
  assert.equal(activityBanned({ user: 'NightOwl', reason: 'said slurs' }), true);
  assert.equal(activityBanned({ user: 'NightOwl', reason: 'spam' }), false);
  assert.equal(screen(msg('!banword x', { user: 'slur_guy' })).message.user, 'a viewer');
  await save(['slur*'], { checkNames: false });
  assert.equal(activityBanned({ user: 'slur_guy' }), false);
});

test('a mod cannot hide nearly all of chat with a short starred word', async () => {
  await handleListCommand(msg('!banword a*', { badges: ['Mod'] }));
  assert.deepEqual(bannedSettings().terms, []);
  await handleListCommand(msg('!banword dumb*', { badges: ['Mod'] }));
  await handleListCommand(msg('!banword f**k', { badges: ['Mod'] }));
  assert.deepEqual(bannedSettings().terms, ['dumb*', 'f**k']);
});
