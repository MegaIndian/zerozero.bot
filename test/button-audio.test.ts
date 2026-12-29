import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { PEOPLE_LIMITS, buttonAudio, deleteButton, peopleState, reloadButtons, upsertButton } from '../src/people.ts';
import { createProfile, setActive } from '../src/profiles.ts';

setActive('test');
await reloadButtons();
const button = { action: 'spotlight', label: 'Show', sound: 'custom', seconds: 0 };
const upload = (data: Buffer, id?: string) =>
  upsertButton({ ...button, id, audioType: 'audio/wav' }, Readable.from([data]));
const bytes = (id: string) => readFileSync(buttonAudio(id)!.path);

test('original sound survives reload, edits and profile copy without exposing its path', async () => {
  const original = Buffer.alloc(6 * 1024 * 1024, 17);
  const saved = await upload(original);
  const id = saved.soundId!;
  assert.equal('path' in peopleState().buttons[0], false);
  await upsertButton({ ...button, id: saved.id, label: 'New label' });
  await reloadButtons();
  assert.equal(buttonAudio(id)?.type, 'audio/wav');
  assert.deepEqual(bytes(id), original);
  const copy = createProfile({ label: 'Copy', copyFrom: 'test', newFeaturesOn: true });
  setActive('stream');
  await reloadButtons();
  assert.equal(buttonAudio(id), undefined);
  setActive(copy.id);
  await reloadButtons();
  assert.deepEqual(bytes(id), original);
  const replacement = await upload(Buffer.from('replacement'), saved.id);
  assert.notEqual(replacement.soundId, id);
  assert.equal(buttonAudio(id), undefined);
  await deleteButton(saved.id);
  assert.equal(buttonAudio(replacement.soundId!), undefined);
  setActive('test');
  await reloadButtons();
  assert.deepEqual(bytes(id), original);
});

test('missing, empty and interrupted uploads cannot replace a working sound', async () => {
  await assert.rejects(upsertButton({ ...button, soundId: 'forged' }), /sound/);
  const saved = await upload(Buffer.from('original'));
  await assert.rejects(upload(Buffer.alloc(0), saved.id), /sound/);
  const broken = Readable.from((async function* () { yield Buffer.from('part'); throw new Error('interrupted'); })());
  await assert.rejects(upsertButton({ ...button, id: saved.id }, broken), /interrupted/);
  await reloadButtons();
  assert.equal(bytes(saved.soundId!).toString(), 'original');
});

test('custom sounds enforce the byte limit on declared and streamed sizes, even in a later action', async () => {
  const plan = { label: 'Note and show', action: 'note', text: 'Private', more: [{ ...button, audioType: 'audio/wav' }] };
  const saved = await upsertButton(plan, Readable.from([Buffer.from('original')]));
  const id = saved.more[0].soundId!;
  const path = buttonAudio(id)!.path;
  const before = readdirSync(dirname(path));
  const edit = { ...plan, id: saved.id };
  const max = PEOPLE_LIMITS.soundBytes;
  const oversized = Object.assign(Readable.from([Buffer.from('small')]), { headers: { 'content-length': String(max + 1) } });
  await assert.rejects(upsertButton(edit, oversized), /MiB/);
  const block = Buffer.alloc(1024 * 1024);
  const chunks = Array(max / block.length).fill(block);
  await assert.rejects(upsertButton(edit, Readable.from([...chunks, Buffer.from('x')])), /MiB/);
  await reloadButtons();
  assert.equal(bytes(id).toString(), 'original');
  assert.deepEqual(readdirSync(dirname(path)), before);
  const full = await upsertButton(edit, Readable.from(chunks));
  assert.equal(statSync(buttonAudio(full.more[0].soundId!)!.path).size, max);
  assert.equal(buttonAudio(id), undefined);
  await deleteButton(saved.id);
});

test('OBS plays a custom effect once, stops it on replacement and restores silently', () => {
  let receive: (e: object) => void;
  const calls: string[] = [];
  const card = { style: { setProperty() {} }, querySelector: () => ({}), offsetHeight: 1 };
  runInNewContext(readFileSync('public/stage.js', 'utf8'), {
    URLSearchParams, location: { search: '?only=message' }, clearTimeout, innerHeight: 1080,
    document: { createElement: () => ({}), getElementById: (id: string) => id === 'grid' ? { append() {} } : card },
    EventSource: class { set onmessage(fn: typeof receive) { receive = fn; } },
    Audio: class {
      constructor(url: string) { calls.push(url); }
      async play() { calls.push('play'); }
      pause() { calls.push('pause'); }
    },
  });
  const send = (event: object) => receive({ data: JSON.stringify({ type: 'spotlight', message: { text: 'Hi' }, ...event }) });
  send({ sound: 'custom', soundId: 'first' });
  send({ sound: 'custom', soundId: 'second' });
  send({ message: null });
  send({});
  assert.deepEqual(calls, ['/api/people/sound?id=first', 'play', 'pause', '/api/people/sound?id=second', 'play', 'pause']);
});
