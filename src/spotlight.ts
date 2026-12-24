// Only the streamer can select a message. Never trust text supplied by a button press.
import { screen } from './banned-words.ts';
import { addStageState, stageBroadcast } from './onstream.ts';
import { featureOn } from './settings.ts';
import type { ChatMessage, ModerationEvent } from './types.ts';

const recent = new Map<string, ChatMessage>();
let selected: ChatMessage | undefined;
let expires = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
export const spotlightOn = () => featureOn('people') && featureOn('spotlight') && featureOn('onstream');

export function spotlightState() {
  const msg = selected;
  return {
    type: 'spotlight',
    message: msg ? {
      user: msg.user, platform: msg.platform, expires,
      text: msg.parts.map(p => p.type === 'text' ? p.text : p.alt).join(''),
    } : null,
  };
}
// Reconnecting OBS restores the card silently.
addStageState(spotlightState);

export function clearSpotlight() {
  clearTimeout(timer);
  if (!selected) return;
  selected = undefined;
  stageBroadcast(spotlightState());
}

export function resetSpotlight() {
  recent.clear();
  clearSpotlight();
}

export function trackSpotlight(ev: ChatMessage | ModerationEvent) {
  if (ev.type === 'chat') {
    if (!ev.hidden && ev.id && ev.userId) recent.set(ev.platform + ':' + ev.id, ev);
    if (recent.size > 500) recent.delete(recent.keys().next().value!);
    return;
  }
  if (ev.action === 'unban') return;
  const removed = (m: ChatMessage) => m.platform === ev.platform && (ev.action === 'clear' ||
    m.id === ev.messageId || (ev.action !== 'delete' && !!ev.userId && m.userId === ev.userId));
  for (const [key, msg] of recent) if (removed(msg)) recent.delete(key);
  if (selected && removed(selected)) clearSpotlight();
}

export function showSpotlight(platform: string, userId: string, id: string, seconds: number, sound: string, soundId?: string) {
  if (!spotlightOn()) throw new Error('Show messages is switched off. Check Profile → Features.');
  const original = recent.get(platform + ':' + id);
  const msg = original && screen(original).message;
  if (!msg || msg.hidden || msg.userId !== userId) throw new Error('Pick a recent message that hasn’t been hidden or removed.');
  clearTimeout(timer);
  selected = msg;
  expires = seconds ? Date.now() + seconds * 1000 : 0;
  // A single JS timer overflows after about 25 days.
  function checkExpiry() {
    const remaining = expires - Date.now();
    if (remaining <= 0) clearSpotlight();
    else timer = setTimeout(checkExpiry, Math.min(remaining, 0x7fffffff)).unref();
  }
  if (seconds) checkExpiry();
  stageBroadcast({ ...spotlightState(), sound, soundId });
}
