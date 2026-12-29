import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { twitchDeckState, twitchDeskRequest } from './twitch-desk.ts';

type Control = { id: string; label: string; value?: string };
type Binding = { review: string; clip: string; session: string; items: Map<string, string> };

// Permission IDs and per-message buttons are independent random handles. Even
// templates cannot silently authorize a later account, channel or desk session.
export function createTwitchDeck(snapshot = twitchDeckState, request = twitchDeskRequest, delay = () => wait(5000)) {
  let binding: Binding | undefined;
  function current(profile: string) {
    const state = snapshot(profile);
    if (!state) return;
    if (binding?.session !== state.session) {
      binding = { review: 'twitch:review:' + randomUUID(), clip: 'twitch:clip:' + randomUUID(),
        session: state.session, items: new Map() };
    }
    const live = new Set(state.held.map(m => m.id));
    for (const id of binding.items.keys()) if (!live.has(id)) binding.items.delete(id);
    return { state, keys: binding };
  }
  function controls(profile: string): Control[] {
    const desk = current(profile);
    if (!desk) return [];
    const { state, keys } = desk;
    const controls: Control[] = [];
    if (state.review) controls.push({ id: keys.review, label: 'Review held Twitch messages', value: '#' + state.channel });
    if (state.clips) controls.push({ id: keys.clip, label: 'Create Twitch clip', value: '#' + state.channel });
    return controls;
  }
  function buttons(ids: string[], profile: string): Control[] {
    const desk = current(profile);
    if (!desk) return [];
    const { state, keys } = desk;
    const result: Control[] = [];
    if (state.review && ids.includes(keys.review)) {
      for (const message of state.held) {
        const key = keys.items.get(message.id) ?? randomUUID();
        keys.items.set(message.id, key);
        const value = message.user + ' · ' + message.text;
        result.push({ id: 'twitch:allow:' + key, label: 'Allow in Twitch chat', value },
          { id: 'twitch:deny:' + key, label: 'Deny Twitch message', value });
      }
    }
    if (state.clips && ids.includes(keys.clip)) result.push({ id: keys.clip, label: 'Create Twitch clip', value: '#' + state.channel });
    return result;
  }
  async function press(buttonId: string, profile: string) {
    const desk = current(profile);
    if (!desk) throw new Error('Twitch desk unavailable.');
    const { state, keys } = desk;
    const base = { profile, session: state.session };
    if (state.clips && buttonId === keys.clip) {
      await request({ ...base, action: 'clip', confirmChannel: state.channel }, profile);
      for (let n = 0; n < 12; n++) {
        await delay();
        const status = await request({ ...base, action: 'clipStatus' }, profile);
        if (!('state' in status) || status.state !== 'pending') {
          if ('state' in status && status.state === 'created') return;
          break;
        }
      }
      throw new Error('Twitch did not confirm the clip.');
    }
    if (state.review) {
      for (const [id, key] of keys.items) {
        const decision = buttonId === 'twitch:allow:' + key ? 'ALLOW' : buttonId === 'twitch:deny:' + key ? 'DENY' : '';
        if (!decision) continue;
        await request({ ...base, action: 'decide', id, decision }, profile);
        return;
      }
    }
    throw new Error('This Twitch button is unavailable. Refresh the deck.');
  }
  return { controls, buttons, press };
}

const adapter = createTwitchDeck();
export const twitchDeckControls = adapter.controls;
export const twitchDeckButtons = adapter.buttons;
export const twitchDeckPress = adapter.press;
