// History: what a past stream shows, how long things are kept, and that deleting takes only what was asked.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('month and range agree for reordered, duplicate, out-of-order and interrupted chat lines', async () => {
  const file = path('chat-history', dayFile(A));
  const row = (t: number) => ({ u: 'Example', m: 'hi', p: 'twitch', t });
  put('chat-history', dayFile(A), [row(A + 10 * MIN), row(A), row(A), row(A - 1)]);
  appendFileSync(file, '{"t":' + A + ',');
  const month = await historyMonth(2026, 6);
  assert.equal(month.days.find(d => d.date === '2026-06-10')?.messages, 4);
  assert.equal(month.streams[1].messages, 3);
  assert.equal((await historyRange(A, A + 10 * MIN)).chat.messages, 3);
});

test('repeat month visits track append, retention rewrite and removal', async () => {
  const count = async () => (await historyMonth(2026, 6)).streams.at(-1)?.messages;
  assert.deepEqual(await Promise.all([count(), count()]), [2, 2]);
  appendFileSync(path('chat-history', dayFile(A)), JSON.stringify({ t: A + 3 * MIN }) + '\n');
  assert.equal(await count(), 3);
  await removeRange(A + MIN, A + 2 * MIN);
  assert.equal(await count(), 1);
  await removeRange(A + 3 * MIN, A + 4 * MIN);
  assert.equal(await count(), 0);
});

test('a stream crossing local midnight belongs to both months with separate daily totals', async () => {
  const midnight = new Date(2026, 6, 1).getTime();
  for (const t of [midnight - 30_000, midnight]) {
    const key = dayFile(t);
    const file = path('viewer-history', key.slice(0, 7) + '.jsonl');
    appendFileSync(file, JSON.stringify([t, 5, null]) + '\n');
    appendFileSync(path('chat-history', key), JSON.stringify({ t }) + '\n');
  }
  const june = await historyMonth(2026, 6);
  const july = await historyMonth(2026, 7);
  assert.equal(june.streams[0].messages, 2);
  assert.equal(july.streams[0].messages, 2);
  assert.equal(june.days.at(-1)?.messages, 1);
  assert.equal(july.days[0].messages, 1);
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

test('a stream past midnight is whole from either day, and from either month', async () => {
  const start = new Date(2026, 5, 30, 23, 0).getTime();
  const end = start + 120 * MIN;
  const rows: unknown[] = [];
  for (let t = start; t < end; t += 30_000) rows.push([t, 7, null]);
  const byMonth = (m: string) => rows.filter((r: any) => new Date(r[0]).toISOString().startsWith(m));
  put('viewer-history', '2026-06.jsonl', byMonth('2026-06'));
  put('viewer-history', '2026-07.jsonl', byMonth('2026-07'));
  const midnight = new Date(2026, 6, 1).getTime();
  for (const [from, to] of [[midnight - 24 * 60 * MIN, midnight - 1], [midnight, midnight + 24 * 60 * MIN - 1]]) {
    assert.deepEqual((await historyRange(from, to)).streams, [{ start, end }]);
  }
  for (const month of [6, 7]) {
    const s = (await historyMonth(2026, month)).streams;
    assert.deepEqual([s.length, s[0].start, s[0].end], [1, start, end]);
  }
});

// Windows and the root user ignore the folder's read-only mark.
const canLock = process.platform !== 'win32' && process.getuid?.() !== 0;
test('deleting says so when a file would not go, and leaves no copy behind', { skip: !canLock }, async () => {
  const dir = join(baseDir(), 'chat-history');
  chmodSync(dir, 0o555); // as when another program holds the file
  try {
    await assert.rejects(removeRange(A, A + 10 * MIN), /Not everything was deleted/);
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.equal(lines('chat-history', dayFile(A)), 2);
  assert.equal(lines('activity', dayFile(A)), 0); // the rest went
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('the spreadsheet is safe where Excel splits on semicolons too', async () => {
  put('chat-history', dayFile(A), [{ t: A + MIN, p: 'twitch', u: 'NightOwl', m: 'a;=1+1;' }, { t: A + MIN, p: 'twitch', u: 'NightOwl', m: 'a;"=1+1"' }, { t: A + MIN, p: 'twitch', u: 'NightOwl', m: 'hi ;-)' }]);
  const sheet = await historyCsv('chat', A, A + 10 * MIN);
  assert.ok(sheet.includes(`"a;'=1+1;"`) && sheet.includes(`"a;'""=1+1"""`) && sheet.includes('"hi ;-)"'), sheet);
  await assert.rejects(historyCsv('chat', 1, 8640000000000000), /a year or less/);
});
