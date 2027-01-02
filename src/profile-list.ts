// Commands and timed messages batch their usage counts. Keep writes bound to
// the loaded list, even after the registry has moved to the next profile.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkRecovery } from './migration-store.ts';
import { profileDataDir } from './settings.ts';

export function profileList(name: 'commands' | 'timers', items: () => unknown[]) {
  let dir = profileDataDir();
  let timer: NodeJS.Timeout | undefined;
  let writes = Promise.resolve();
  let failed = false;
  let pending = 0;
  let saved: string | null = null;

  function save() {
    clearTimeout(timer);
    timer = undefined;
    const folder = dir;
    const json = JSON.stringify({ version: 1, [name]: items() }, null, 2);
    pending++;
    const write = writes.then(async () => {
      if (name === 'commands') checkRecovery(folder);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, name + '.json'), json, 'utf8');
      saved = json;
    }).finally(() => { pending--; });
    writes = write.then(() => { failed = false; }, (e) => {
      failed = true;
      console.error('Could not save ' + name, e.message);
    });
    return write;
  }

  function saveSoon() {
    timer ??= setTimeout(() => { void save().catch(() => {}); }, 3000);
  }

  // Retry a failed background write before letting a switch detach its list.
  async function flush() {
    await writes;
    if (timer || failed) await save();
  }

  async function load() {
    const next = profileDataDir();
    await flush();
    dir = next;
    saved = await readFile(join(next, name + '.json'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT' && name === 'commands') throw error;
      return null;
    });
    return saved === null ? { version: 1, [name]: [] } : JSON.parse(saved);
  }

  function prepareImport(next: unknown[], publish: () => void) {
    if (name !== 'commands' || dir !== profileDataDir() || pending || failed)
      throw new Error('Commands are still saving. Try again in a moment.');
    const after = JSON.stringify({ version: 1, commands: next }, null, 2);
    return { name: 'commands.json' as const, before: saved, after, apply() {
      clearTimeout(timer);
      timer = undefined;
      saved = after;
      publish();
    } };
  }

  return { load, save, saveSoon, flush, prepareImport };
}
