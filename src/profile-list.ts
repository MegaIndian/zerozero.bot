// Commands and timed messages batch their usage counts. Keep writes bound to
// the loaded list, even after the registry has moved to the next profile.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';

export function profileList(name: 'commands' | 'timers', items: () => unknown[]) {
  let dir = profileDataDir();
  let timer: NodeJS.Timeout | undefined;
  let writes = Promise.resolve();

  function save() {
    clearTimeout(timer);
    timer = undefined;
    const folder = dir;
    const json = JSON.stringify({ version: 1, [name]: items() }, null, 2);
    const write = writes.then(async () => {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, name + '.json'), json, 'utf8');
    });
    writes = write.catch((e) => console.error('Could not save ' + name, e.message));
    return write;
  }

  function saveSoon() {
    timer ??= setTimeout(() => { void save(); }, 3000);
  }

  async function load() {
    const next = profileDataDir();
    if (timer) void save();
    await writes;
    const raw = await readFile(join(next, name + '.json'), 'utf8').catch(() => '[]');
    // A chat line may have arrived while reading the incoming profile.
    if (timer) void save();
    dir = next;
    return JSON.parse(raw);
  }

  return { load, save, saveSoon };
}
