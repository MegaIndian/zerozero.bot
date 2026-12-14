// Commands and timed messages batch their usage counts. Keep writes bound to
// the loaded list, even after the registry has moved to the next profile.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';

export function profileList(name: 'commands' | 'timers', items: () => unknown[]) {
  let dir = profileDataDir();
  let timer: NodeJS.Timeout | undefined;
  let writes = Promise.resolve();
  let failed = false;

  function save() {
    clearTimeout(timer);
    timer = undefined;
    const folder = dir;
    const json = JSON.stringify({ version: 1, [name]: items() }, null, 2);
    const write = writes.then(async () => {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, name + '.json'), json, 'utf8');
    });
    writes = write.then(() => { failed = false; }, (e) => {
      failed = true;
      console.error('Could not save ' + name, e.message);
    });
    return write;
  }

  function saveSoon() {
    timer ??= setTimeout(() => { void save(); }, 3000);
  }

  // Retry a failed background write before letting a switch detach its list.
  async function flush() {
    await writes;
    if (timer || failed) await save();
  }

  async function load() {
    const next = profileDataDir();
    await flush();
    const raw = await readFile(join(next, name + '.json'), 'utf8').catch(() => '[]');
    dir = next;
    return JSON.parse(raw);
  }

  return { load, save, saveSoon, flush };
}
