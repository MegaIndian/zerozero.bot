// History: what a past stream shows, how long things are kept, and that deleting takes only what was asked.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseDir } from '../src/profiles.ts';
import { historyCsv, historyMonth, historyRange } from '../src/history.ts';
import { cutoffFor, currentRetention, loadRetention, locked, previewPrune, prune, removeRange, setRetention } from '../src/retention.ts';
import { recordSample } from '../src/viewer-history.ts';

const path = (folder: string, file: string) => join(baseDir(), folder, file);
const put = (folder: string, file: string, rows: unknown[]) => {
  mkdirSync(join(baseDir(), folder), { recursive: true });
  writeFileSync(path(folder, file), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
};
const lines = (folder: string, file: string) =>
  existsSync(path(folder, file)) ? readFileSync(path(folder, file), 'utf8').split('\n').filter(Boolean).length : 0;

const MIN = 60_000;
const A = new Date(2026, 5, 10, 15, 0).getTime(); // one stream
const B = new Date(2026, 5, 12, 15, 0).getTime(); // another, two days later
const dayFile = (t: number) => `${new Date(t).toISOString().slice(0, 10)}.jsonl`;

beforeEach(async () => {
  for (const f of ['viewer-history', 'chat-history', 'activity', 'stream-info']) rmSync(join(baseDir(), f), { recursive: true, force: true });
  await setRetention('forever');
  const samples = [];
  for (const s of [A, B]) for (let i = 0; i < 20; i++) samples.push([s + i * 30_000, 10 + i, 5]);
  put('viewer-history', '2026-06.jsonl', samples);
  for (const s of [A, B]) {
    put('chat-history', dayFile(s), [
      { t: s + MIN, p: 'twitch', u: 'NightOwl', m: 'hello' },
      { t: s + 2 * MIN, p: 'youtube', u: 'Marcus', m: '=1+1' },
    ]);
    put('activity', dayFile(s), [{ type: 'activity', id: `f${s}`, time: s + MIN, platform: 'twitch', kind: 'follow', user: 'NightOwl' }]);
  }
  put('stream-info', '2026-06.jsonl', [{ t: A + 1000, p: 'twitch', title: 'Boss rush', category: 'Elden Ring' }]);
});

test('a month lists its streams with viewers, chat, follows and title', async () => {
  const m = await historyMonth(2026, 6);
  assert.equal(m.streams.length, 2);
  const first = m.streams[1]; // newest first
  assert.equal(first.messages, 2);
  assert.equal(first.viewers.total?.peak, 34);
  assert.equal(first.activity.follows, 1);
  assert.equal(first.titles[0].title, 'Boss rush');
  assert.equal(m.streams[0].titles.length, 0);
  await assert.rejects(historyMonth(2026, 13), /Pick a month/);
});

test('one stream shows its own chat only, and the spreadsheet cannot run formulas', async () => {
  const r = await historyRange(A, A + 10 * MIN);
  assert.deepEqual(r.chat.list.map((c) => c.m), ['hello', '=1+1']);
  assert.ok((await historyCsv('chat', A, A + 10 * MIN)).includes("'=1+1"));
});

test('deleting one stream counts first, then takes that stream and nothing else', async () => {
  const before = await removeRange(A, A + 10 * MIN, true);
  assert.equal(before.lines, 20 + 2 + 1 + 1);
  assert.equal(lines('viewer-history', '2026-06.jsonl'), 40);
  assert.equal((await removeRange(A, A + 10 * MIN)).lines, before.lines);
  assert.equal(lines('viewer-history', '2026-06.jsonl'), 20);
  assert.equal(lines('chat-history', dayFile(A)), 0);
  assert.equal(lines('chat-history', dayFile(B)), 2);
  assert.equal(lines('activity', dayFile(B)), 1);
  await assert.rejects(removeRange(A, B + 10 * MIN), /one stream or one day/);
  await assert.rejects(removeRange(NaN, B), /start and end/);
});

test('keeps everything by default; a shorter choice deletes what the preview said', async () => {
  assert.equal(await prune(), 0);
  const p = await previewPrune('1y'); // the test data is from June 2026
  const { removed } = await setRetention('1y');
  assert.equal(removed, p.lines);
  assert.equal(currentRetention(), '1y');
  await assert.rejects(setRetention('2d' as any), /Pick 1 day/);
  writeFileSync(join(baseDir(), 'history-settings.json'), '{"keep":"nonsense"}');
  assert.equal(await loadRetention(), '1y');
});

test('old lines go, newer lines in the same file stay', async () => {
  await setRetention('forever');
  put('viewer-history', '2026-06.jsonl', [[Date.UTC(2026, 5, 1), 1, 1], [Date.UTC(2026, 5, 29), 1, 1]]);
  writeFileSync(join(baseDir(), 'history-settings.json'), '{"keep":"1w"}');
  await loadRetention();
  await prune(Date.UTC(2026, 5, 30));
  assert.equal(lines('viewer-history', '2026-06.jsonl'), 1);
});

test('a month back from the 31st is the last day of the shorter month', () => {
  const now = new Date(2026, 2, 31, 12).getTime();
  assert.equal(cutoffFor('1m', now), new Date(2026, 1, 28, 12).getTime());
  assert.equal(cutoffFor('1y', new Date(2028, 1, 29, 12).getTime()), new Date(2027, 1, 28, 12).getTime());
  assert.equal(cutoffFor('forever', now), null);
});

test('a line saved while a stream is being deleted is not lost', async () => {
  const jobs: Promise<unknown>[] = [removeRange(A, A + 10 * MIN)];
  for (let i = 0; i < 200; i++) jobs.push(recordSample(B + 20 * MIN + i, 1, 1));
  await Promise.all(jobs);
  assert.equal(lines('viewer-history', '2026-06.jsonl'), 20 + 200);
});

test('a job that fails does not block the next one', async () => {
  await assert.rejects(locked(async () => { throw new Error('disk full'); }));
  assert.equal(await locked(async () => 1), 1);
});
