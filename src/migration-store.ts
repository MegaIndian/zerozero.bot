import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pending = 'migration.pending.json';
const recovery = 'Import recovery could not finish. Check the profile folder and restart the bot.';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export function readSaved(path: string): string | null {
  try { return readFileSync(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function replace(path: string, text: string) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, text, { flag: 'wx', flush: true });
    renameSync(tmp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      try { unlinkSync(tmp); } catch { /* A failed write may not have created a file. */ }
    }
    throw error;
  }
}

type Change = { name: 'commands.json' | 'automations.json'; before: string | null; after: string; apply(): void };
const blocked = new Set<string>();

export function checkRecovery(dir: string) {
  if (blocked.has(dir)) throw new Error(recovery);
}

// A pending record means the batch never committed. Only undo our own replacements.
// Check both files before restoring either. Recovery itself can be interrupted and retried.
export function recoverImport(dir: string, profile: string) {
  const path = join(dir, pending);
  try {
    const raw = readSaved(path);
    if (raw === null) return;
    const record = JSON.parse(raw);
    if (record.version !== 1 || record.profile !== profile || !Array.isArray(record.files) ||
        record.files.length !== 2 || record.checksum !== hash(JSON.stringify(record.files))) throw new Error();
    const restore = [];
    for (const [i, file] of record.files.entries()) {
      if (file.name !== ['commands.json', 'automations.json'][i] ||
          (file.before !== null && typeof file.before !== 'string')) throw new Error();
      const target = join(dir, file.name);
      const current = readSaved(target);
      if (current === file.before) continue;
      if (current === null || hash(current) !== file.digest) throw new Error();
      restore.push({ target, before: file.before });
    }
    for (const { target, before } of restore) {
      if (before === null) unlinkSync(target);
      else replace(target, before);
    }
    unlinkSync(path);
    blocked.delete(dir);
  } catch {
    blocked.add(dir);
    throw new Error(recovery);
  }
}

// No awaits between live validation, disk commit and publishing in-memory lists.
// One file needs only an atomic rename. For two, removing the record commits both.
export function commitImport(dir: string, profile: string, changes: Change[]) {
  checkRecovery(dir);
  const marker = join(dir, pending);
  try {
    if (readSaved(marker) !== null || changes.some(change => readSaved(join(dir, change.name)) !== change.before))
      throw new Error();
  } catch {
    throw new Error('Profile files changed or could not be read. Check the folder, restart the bot and preview again.');
  }
  const mixed = changes.length === 2;
  try {
    mkdirSync(dir, { recursive: true });
    if (mixed) {
      const files = changes.map(({ name, before, after }) => ({ name, before, digest: hash(after) }));
      replace(marker, JSON.stringify({ version: 1, profile, files, checksum: hash(JSON.stringify(files)) }));
    }
    for (const change of changes) replace(join(dir, change.name), change.after);
    if (mixed) unlinkSync(marker);
  } catch {
    if (mixed) recoverImport(dir, profile);
    throw new Error('Nothing imported. Check free space and write access to your profile folder, then try again.');
  }
  for (const change of changes) change.apply();
}
