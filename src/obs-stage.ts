// "MIC MUTED" on stage: while the audio source you pick is muted in OBS, the stage page
// (stage.html) shows a big red MIC MUTED box, so you notice before chat tells you.
// Off by default; the switch and the source are saved per profile (obs-stage.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDataDir } from './settings.ts';
import { obsState, onObsChange } from './obs.ts';
import { addStageState, stageBroadcast } from './onstream.ts';

export interface MicBox {
  on: boolean;
  /** The audio source it watches, by its name in OBS. */
  input: string;
}

let mic: MicBox = { on: false, input: '' };
let allowed: () => boolean = () => true;
let lastSent = '';
const file = () => join(profileDataDir(), 'obs-stage.json');

export const micBox = (): MicBox => ({ ...mic });

/** What stage.html shows: { type: 'mic', show, input }. */
function stageEvent() {
  const s = obsState();
  const show = allowed() && mic.on && s.status === 'connected' && Boolean(s.audio.find((a) => a.name === mic.input)?.muted);
  return { type: 'mic', show, input: mic.input };
}

/** Tells stage pages when the box should appear or go. */
export function updateMicBox() {
  const ev = stageEvent();
  const key = JSON.stringify(ev);
  if (key === lastSent) return;
  lastSent = key;
  stageBroadcast(ev);
}

export async function setMicBox(raw: any): Promise<MicBox> {
  const input = String(raw?.input ?? mic.input).trim().slice(0, 200);
  const on = typeof raw?.on === 'boolean' ? raw.on : mic.on;
  if (on && !input) throw new Error('Pick the audio source to watch (your mic).');
  mic = { on, input };
  await mkdir(profileDataDir(), { recursive: true });
  await writeFile(file(), JSON.stringify(mic, null, 2), 'utf8');
  updateMicBox();
  return micBox();
}

/** Loads the profile in use's choice (after a profile switch). */
export async function reloadMicBox() {
  try {
    const raw = JSON.parse(await readFile(file(), 'utf8'));
    mic = { on: raw?.on === true, input: String(raw?.input ?? '') };
  } catch {
    mic = { on: false, input: '' };
  }
  updateMicBox();
}

export async function initMicBox(featureAllowed: () => boolean) {
  allowed = featureAllowed;
  addStageState(stageEvent);
  onObsChange(updateMicBox);
  await reloadMicBox();
}
