// Notes on people and the streamer's own buttons: what is saved, what is refused, and what a press does.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseDir, createProfile, profileDir, setActive } from '../src/profiles.ts';
import { setFeature } from '../src/settings.ts';
import { initCommands, upsertCommand } from '../src/commands.ts';
import { countersState, initCounters, upsertCounter } from '../src/counters.ts';
import { addNote, cleanButton, deleteButton, initPeople, loadPeople, PEOPLE_LIMITS, peopleState, pressButton, reloadButtons, removeNote, upsertButton } from '../src/people.ts';

let events: any[] = [];
const emit = (e: any) => void events.push(e);
await initCommands(emit, () => 'test_channel');
await initCounters(emit, () => true);
let channel = 'test_channel';
let youtube = 'video';
await initPeople(emit, () => channel, () => youtube);

const OWL = { platform: 'twitch', userId: '123', user: 'NightOwl' } as const;
const notes = (userId = '123') => peopleState().people.find((p) => p.userId === userId)?.notes.map((n) => n.text) ?? [];
const notesFile = () => join(baseDir(), 'people-notes.json');

beforeEach(async () => {
  setActive('stream');
  channel = 'test_channel';
  await setFeature('people', true);
  await reloadButtons();
  for (const b of peopleState().buttons) await deleteButton(b.id);
  for (const p of peopleState().people) for (const n of p.notes) await removeNote({ ...p, id: n.id });
  events = [];
});

test('a note is kept by account, newest first, through a restart and a new name', async () => {
  await addNote({ ...OWL, text: ' likes horror games ' });
  await addNote({ ...OWL, user: 'DayOwl', text: 'warned about spoilers' });
  await loadPeople();
  assert.deepEqual(notes(), ['warned about spoilers', 'likes horror games']);
  assert.equal(peopleState().people.length, 1);
  assert.equal(peopleState().people[0].user, 'DayOwl');
});

test('the same ID on the other platform is someone else', async () => {
  await addNote({ ...OWL, text: 'a' });
  await addNote({ ...OWL, platform: 'youtube', text: 'b' });
  assert.equal(peopleState().people.length, 2);
});

test('removing the last note forgets the person', async () => {
  const n = await addNote({ ...OWL, text: 'a' });
  await removeNote({ ...OWL, id: n.id });
  assert.deepEqual(peopleState().people, []);
  await assert.rejects(removeNote({ ...OWL, id: n.id }), /already removed/);
});

test('the event every page gets, the overlay too, never has the note in it', async () => {
  await addNote({ ...OWL, text: 'private words' });
  assert.deepEqual(events, [{ type: 'people' }]);
});

test('refuses empty or long notes and messages with no account', async () => {
  await assert.rejects(addNote({ ...OWL, text: '  ' }), /Write the note/);
  await assert.rejects(addNote({ ...OWL, text: 'x'.repeat(PEOPLE_LIMITS.noteMax + 1) }), /too long/);
  await assert.rejects(addNote({ ...OWL, userId: '', text: 'a' }), /no account ID/);
  await assert.rejects(addNote({ ...OWL, userId: '../x', text: 'a' }), /no account ID/);
  await assert.rejects(addNote({ ...OWL, platform: 'other', text: 'a' }), /Unknown platform/);
});

test('a damaged notes file is copied before it is written over', async () => {
  writeFileSync(notesFile(), '{"people": [');
  await loadPeople();
  await addNote({ ...OWL, text: 'new' });
  assert.equal(readFileSync(join(baseDir(), 'people-notes-unreadable.json'), 'utf8'), '{"people": [');
  assert.deepEqual(notes(), ['new']);
});

test('checks a button before saving it', () => {
  assert.throws(() => cleanButton({ label: '', action: 'say', text: 'hi' }), /name/);
  assert.throws(() => cleanButton({ label: 'x'.repeat(21), action: 'say', text: 'hi' }), /too long/);
  assert.throws(() => cleanButton({ label: 'a', action: 'obs', text: 'hi' }), /what the button does/);
  assert.throws(() => cleanButton({ label: 'a', action: 'say', text: ' ' }), /what the bot should say/);
  assert.throws(() => cleanButton({ label: 'a', action: 'note' }), /note it should add/);
  assert.throws(() => cleanButton({ label: 'a', action: 'timeout', seconds: 0 }), /14 days/);
  assert.throws(() => cleanButton({ label: 'a', action: 'timeout', seconds: 1_209_601 }), /14 days/);
  assert.throws(() => cleanButton({ label: 'a', action: 'counter' }), /Pick a counter/);
});

test('a note button fills in the name and counts its presses', async () => {
  const b = await upsertButton({ label: 'Warn', action: 'note', text: 'Warned {user}, press {count}' });
  const done = await pressButton({ id: b.id, ...OWL });
  await pressButton({ id: b.id, ...OWL });
  assert.equal(done.undo, false);
  assert.deepEqual(notes(), ['Warned NightOwl, press 2', 'Warned NightOwl, press 1']);
  await reloadButtons();
  assert.equal(peopleState().buttons[0].uses, 2);
});

test('a counter button moves the counter, and says so when it is gone', async () => {
  const c = await upsertCounter({ name: 'saves', total: 5, stream: 1 });
  const b = await upsertButton({ label: 'Save', action: 'counter', counterId: c.id, by: 1 });
  const { result } = await pressButton({ id: b.id, ...OWL });
  assert.equal(result, 'saves: 2 this stream, 6 total');
  assert.equal(countersState().counters.find((x) => x.id === c.id)!.total, 6);
  await upsertButton({ ...b, counterId: 'gone' });
  await assert.rejects(pressButton({ id: b.id, ...OWL }), /counter was deleted/);
});

test('say and timeout buttons explain what is missing, and a failed press is not counted', async () => {
  const say = await upsertButton({ label: 'Hi', action: 'say', text: 'Hi {user}' });
  const out = await upsertButton({ label: 'Spoiler', action: 'timeout', seconds: 300, text: 'Spoilers' });
  await assert.rejects(pressButton({ id: say.id, ...OWL }), /Connect a Twitch account/);
  await assert.rejects(pressButton({ id: say.id, ...OWL, platform: 'youtube' }), /YouTube chat yet/);
  await assert.rejects(pressButton({ id: out.id, ...OWL }), /Connect Twitch first/);
  assert.deepEqual(peopleState().buttons.map((b) => b.uses), [0, 0]);
});

test('buttons belong to a profile and are copied with it; notes are the same in all', async () => {
  await upsertButton({ label: 'Hi', action: 'say', text: 'Hi' });
  await addNote({ ...OWL, text: 'a' });
  const copy = createProfile({ label: 'Copy', copyFrom: 'stream', newFeaturesOn: true });
  assert.ok(existsSync(join(profileDir(copy.id), 'chat-buttons.json')));
  setActive('test');
  await reloadButtons();
  assert.deepEqual(peopleState().buttons, []);
  assert.deepEqual(notes(), ['a']);
});

test('no more than the most buttons', async () => {
  for (let i = 0; i < PEOPLE_LIMITS.buttons; i++) await upsertButton({ label: `b${i}`, action: 'note', text: 'x' });
  await assert.rejects(upsertButton({ label: 'more', action: 'note', text: 'x' }), /most buttons/);
});

test('a saved sequence runs in order for one account and counts once', async () => {
  const b = await upsertButton({ label: 'Pair', action: 'note', text: 'First {user} {count}',
    more: [{ action: 'note', text: 'Second {user} {count}' }] });
  await reloadButtons();
  await pressButton({ ...OWL, id: b.id });
  assert.deepEqual(notes(), ['Second NightOwl 1', 'First NightOwl 1']);
  assert.equal(peopleState().buttons[0].uses, 1);
  assert.deepEqual(notes('456'), []);
});

test('a later unavailable action prevents earlier notes', async () => {
  const first = { label: 'Check', action: 'note', text: 'Only on success' };
  const b = await upsertButton({ ...first, more: [{ action: 'say', text: 'Hi' }] });
  await assert.rejects(pressButton({ ...OWL, platform: 'youtube', id: b.id }), /YouTube/);
  await upsertButton({ ...first, id: b.id, more: [{ action: 'command', commandId: 'gone' }] });
  await assert.rejects(pressButton({ ...OWL, id: b.id }), /enabled Twitch command/);
  assert.deepEqual(peopleState().people, []);
});

test('a failed step reports earlier actions and skips the rest', async () => {
  const b = await upsertButton({ label: 'Warn', action: 'note', text: 'First',
    more: [{ action: 'say', text: 'Hi' }, { action: 'note', text: 'Last' }] });
  await assert.rejects(pressButton({ ...OWL, id: b.id }), /Stopped at action 2.*First.*Connect a Twitch account/);
  assert.deepEqual(notes(), ['First']);
  assert.equal(peopleState().buttons[0].uses, 0);
});

test('validates every step and only permits a final timeout', () => {
  const note = { label: 'Warn', action: 'note', text: 'Reminder' };
  assert.throws(() => cleanButton({ ...note, action: 'command' }), /Pick a command/);
  assert.throws(() => cleanButton({ ...note, more: [{ action: 'unknown' }] }), /what the button does/);
  assert.throws(() => cleanButton({ ...note, more: Array(PEOPLE_LIMITS.steps).fill(note) }), /up to/);
  assert.throws(() => cleanButton({ ...note, action: 'timeout', seconds: 60, more: [note] }), /timeout last/);
  assert.equal(cleanButton({ ...note, more: [{ action: 'timeout', seconds: 60 }] }).more[0].seconds, 60);
});

test('only enabled Twitch replies can run and disabling one stops the entire button', async () => {
  const cmd = await upsertCommand({ trigger: '!welcome', response: 'Welcome {target}' });
  const other = await upsertCommand({ trigger: '!video', response: 'Hi', platforms: ['youtube'] });
  assert.ok(peopleState().commands.some((c) => c.id === cmd.id));
  assert.ok(!peopleState().commands.some((c) => c.id === other.id));
  const b = await upsertButton({ label: 'Hello', action: 'note', text: 'Greeted',
    more: [{ action: 'command', commandId: cmd.id }] });
  await upsertCommand({ ...cmd, enabled: false });
  await assert.rejects(pressButton({ ...OWL, id: b.id }), /enabled Twitch command/);
  assert.deepEqual(notes(), []);
});

test('a command uses the edited reply and a final timeout targets the same viewer with undo', async () => {
  const cmd = await upsertCommand({ trigger: '!rules', response: 'Old' });
  const b = await upsertButton({ label: 'Warn', action: 'command', commandId: cmd.id,
    more: [{ action: 'timeout', seconds: 60, text: 'Spoilers' }] });
  await upsertCommand({ ...cmd, response: '{user} {target} {count}' });
  const calls: unknown[] = [];
  const done = await pressButton({ ...OWL, id: b.id }, {
    broadcaster: () => 'test_channel',
    sendTwitchChat: async (text) => { calls.push(text); },
    moderate: async (input) => { calls.push(input); return { result: 'Timed out' }; },
  });
  assert.deepEqual(calls, ['NightOwl NightOwl 1', { ...OWL, action: 'timeout', seconds: 60, reason: 'Spoilers' }]);
  assert.equal(done.undo, true);
});

test('a channel change or disabling People stops the remaining actions', async () => {
  const b = await upsertButton({ label: 'Warn', action: 'say', text: 'Hi',
    more: [{ action: 'timeout', seconds: 60 }] });
  const press = (sendTwitchChat: () => Promise<void>) => pressButton({ ...OWL, id: b.id }, {
    broadcaster: () => channel, sendTwitchChat, moderate: async () => assert.fail('Unexpected timeout'),
  });
  await assert.rejects(press(async () => { channel = 'another'; }), /channel changed/);
  await assert.rejects(press(() => setFeature('people', false)), /People was switched off/);
});

test('YouTube actions follow only the selected YouTube channel', async () => {
  const b = await upsertButton({ label: 'Pair', action: 'note', text: 'First {channel}',
    more: [{ action: 'note', text: 'Second {channel}' }] });
  const target = { ...OWL, platform: 'youtube', id: b.id };
  const first = pressButton(target);
  channel = 'other_twitch';
  await first;
  const second = pressButton(target);
  youtube = 'other_video';
  await assert.rejects(second, /channel changed/);
  assert.deepEqual(notes(), ['First video', 'Second video', 'First video']);
});

test('rapid presses count different viewers in order and ignore a duplicate press', async () => {
  const b = await upsertButton({ label: 'Hi', action: 'note', text: 'Hello {user} {count}' });
  const first = pressButton({ ...OWL, id: b.id });
  const second = pressButton({ ...OWL, id: b.id, userId: '456', user: 'Lark' });
  await assert.rejects(pressButton({ ...OWL, id: b.id }), /still running/);
  await Promise.all([first, second]);
  assert.deepEqual(notes(), ['Hello NightOwl 1']);
  assert.deepEqual(notes('456'), ['Hello Lark 2']);
  assert.equal(peopleState().buttons[0].uses, 2);
});

test('invalid actions identify their position in the editor', () => {
  assert.throws(() => cleanButton({ label: 'Warn', action: 'note', text: 'Warning',
    more: [{ action: 'command' }] }), /Action 2: Pick a command/);
});

test('a timeout sequence requires the same broadcaster before posting and before moderating', async () => {
  const b = await upsertButton({ label: 'Warn', action: 'say', text: 'Please stop',
    more: [{ action: 'timeout', seconds: 60 }] });
  let login = 'other';
  let posts = 0;
  const press = () => pressButton({ ...OWL, id: b.id }, {
    broadcaster: () => login,
    sendTwitchChat: async () => { posts++; login = 'other'; },
    moderate: async () => assert.fail('Wrong broadcaster'),
  });
  await assert.rejects(press(), /signed-in Twitch channel/);
  assert.equal(posts, 0);
  login = 'Test_Channel';
  await assert.rejects(press(), /Stopped at action 2.*signed-in Twitch channel/);
  assert.equal(posts, 1);
});
